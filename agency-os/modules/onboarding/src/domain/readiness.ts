import {
  resolvePlaybook,
  type BrandModelFacts,
  type BusinessModel,
  type ClaimPack,
} from './playbooks.js';
import {
  ENGINE_LABELS,
  requirementsFor,
  type AutoFact,
  type DocumentKindFact,
  type Engine,
  type Level,
  type Owner,
  type ProviderFact,
  type Requirement,
  type RequirementSource,
} from './registry.js';

/**
 * - `missing`: nobody has it yet
 * - `requested`: asked for (usually of the client), not received
 * - `provided`: received or connected, not yet checked
 * - `verified`: checked by a person, or proven by the system (the documents are stored, a sync
 *   read data, a person approved the profile)
 * - `not_applicable`: this brand does not need it (e.g. no home sessions, so no service area)
 */
export const STATUSES = ['missing', 'requested', 'provided', 'verified', 'not_applicable'] as const;
export type RequirementStatus = (typeof STATUSES)[number];

/** Statuses that no longer hold an engine back. */
const SATISFIED: ReadonlySet<RequirementStatus> = new Set([
  'provided',
  'verified',
  'not_applicable',
]);

export function isSatisfied(status: RequirementStatus): boolean {
  return SATISFIED.has(status);
}

/**
 * The readiness score (ADR 0031 §3), an integer 0–100:
 *
 *   score = floor( Σ weight(level) × credit(status) / Σ weight(level) )
 *
 * over every requirement that applies (`not_applicable` is left out of both sums), with
 *   weight:  blocker 5, important 3, nice_to_have 1
 *   credit:  verified 100, provided 80, requested 0, missing 0
 *
 * Only `verified` everywhere reaches 100: floor never rounds a gap up, and provided data counts
 * for less until someone checks it. Asking for data earns nothing; having it does. With nothing
 * applicable the brand needs nothing, so the score is 100. Integer arithmetic throughout.
 */
export const LEVEL_WEIGHTS: Readonly<Record<Level, number>> = {
  blocker: 5,
  important: 3,
  nice_to_have: 1,
};

export const STATUS_CREDIT: Readonly<Record<Exclude<RequirementStatus, 'not_applicable'>, number>> =
  {
    missing: 0,
    requested: 0,
    provided: 80,
    verified: 100,
  };

export interface Scorable {
  readonly level: Level;
  readonly status: RequirementStatus;
}

export function readinessScore(items: readonly Scorable[]): number {
  let weighted = 0;
  let weights = 0;
  for (const item of items) {
    if (item.status === 'not_applicable') continue;
    const weight = LEVEL_WEIGHTS[item.level];
    weighted += weight * STATUS_CREDIT[item.status];
    weights += weight;
  }
  return weights === 0 ? 100 : Math.floor(weighted / weights);
}

/**
 * What the system knows about a brand, gathered from other modules through ports: what Brand
 * Brain holds and how the brand sells (its business model and claim packs, ADR 0049).
 */
export interface BrandFacts extends BrandModelFacts {
  /** Documents per kind that are stored and not failed (pending or embedded). */
  readonly documents: Readonly<Partial<Record<DocumentKindFact, number>>>;
  readonly approvedProfileVersion: number | null;
}

export interface ConnectionFact {
  readonly provider: ProviderFact;
  readonly status: 'active' | 'paused' | 'needs_attention' | 'revoked';
  /** Last day with synced data (YYYY-MM-DD), or null before the first successful sync. */
  readonly syncedThrough: string | null;
}

/** Where the brand's research program stands (ADR 0047); null stage before it exists. */
export interface ResearchFact {
  readonly stage: 'collecting' | 'submitted' | 'approved' | null;
  readonly approvedDossierVersion: number | null;
}

/**
 * The brand's Google Business Profile listings as the Local Search engine recorded them
 * (ADR 0050): how many there are, and how many the agency manages and Google has verified.
 */
export interface LocalSearchFact {
  readonly locations: number;
  readonly managerAccess: number;
  readonly verified: number;
}

export interface AutoFacts extends BrandFacts {
  readonly connections: readonly ConnectionFact[];
  readonly research: ResearchFact;
  readonly localSearch: LocalSearchFact;
}

/** What a person recorded about a manual requirement. */
export interface RecordedStatus {
  readonly key: string;
  readonly status: RequirementStatus;
  readonly owner: Owner;
  readonly note: string | null;
  readonly evidenceUrl: string | null;
  readonly updatedAt: Date;
}

export interface Derived {
  readonly status: RequirementStatus;
  /** Thai, short: what the system found. */
  readonly note: string | null;
}

/** Ranks a connection's evidence: the best connection of a provider decides the status. */
function connectionStatus(connection: ConnectionFact): Derived & { readonly rank: number } {
  switch (connection.status) {
    case 'active':
      return connection.syncedThrough === null
        ? { status: 'provided', note: 'เชื่อมแล้ว รอดึงข้อมูลครั้งแรก', rank: 3 }
        : {
            status: 'verified',
            note: `เชื่อมแล้ว มีข้อมูลถึง ${connection.syncedThrough}`,
            rank: 4,
          };
    case 'paused':
      return { status: 'provided', note: 'เชื่อมแล้ว แต่หยุดดึงข้อมูลไว้', rank: 2 };
    case 'needs_attention':
      return { status: 'missing', note: 'สิทธิ์เข้าถึงมีปัญหา ต้องให้ลูกค้าแก้', rank: 1 };
    case 'revoked':
      return { status: 'missing', note: 'ลูกค้าถอนสิทธิ์แล้ว', rank: 0 };
  }
}

/** The status of an automatic requirement, from the facts alone. */
export function deriveStatus(fact: AutoFact, facts: AutoFacts): Derived {
  switch (fact.kind) {
    case 'documents': {
      const count = facts.documents[fact.documentKind] ?? 0;
      // The system holds the material itself, which is the proof that it was provided.
      return count > 0
        ? { status: 'verified', note: `พบเอกสาร ${String(count)} ฉบับ` }
        : { status: 'missing', note: null };
    }
    case 'approved_profile':
      return facts.approvedProfileVersion === null
        ? { status: 'missing', note: null }
        : {
            status: 'verified',
            note: `อนุมัติแล้ว (เวอร์ชัน ${String(facts.approvedProfileVersion)})`,
          };
    case 'connection': {
      let best: (Derived & { readonly rank: number }) | undefined;
      for (const connection of facts.connections) {
        if (connection.provider !== fact.provider) continue;
        const candidate = connectionStatus(connection);
        if (best === undefined || candidate.rank > best.rank) best = candidate;
      }
      return best === undefined
        ? { status: 'missing', note: null }
        : { status: best.status, note: best.note };
    }
    case 'research_approved':
      return researchStatus(facts.research);
    case 'gbp_manager_access':
      return listingStatus(facts.localSearch, facts.localSearch.managerAccess, {
        yes: 'เอเจนซี่เป็น manager แล้ว',
        none: 'เอเจนซี่ยังไม่ได้เป็น manager',
      });
    case 'gbp_location_verified':
      return listingStatus(facts.localSearch, facts.localSearch.verified, {
        yes: 'Google ยืนยันแล้ว',
        none: 'Google ยังไม่ยืนยัน',
      });
  }
}

/**
 * A listing fact is proven when at least one recorded listing has it. A person records it from
 * what Google Business Profile shows (manual mode until API access, C5), so the system holds the
 * record itself: verified, like stored documents.
 */
function listingStatus(
  listings: LocalSearchFact,
  matching: number,
  words: { readonly yes: string; readonly none: string },
): Derived {
  if (listings.locations === 0) return { status: 'missing', note: null };
  const total = String(listings.locations);
  return matching === 0
    ? { status: 'missing', note: `บันทึกโปรไฟล์ไว้ ${total} แห่ง ${words.none}` }
    : { status: 'verified', note: `${words.yes} ${String(matching)} จาก ${total} แห่ง` };
}

/** Approved research is proven by its dossier version; a submitted one waits for a decision. */
function researchStatus(research: ResearchFact): Derived {
  if (research.stage === 'approved' && research.approvedDossierVersion !== null) {
    return {
      status: 'verified',
      note: `อนุมัติแล้ว (Research Dossier เวอร์ชัน ${String(research.approvedDossierVersion)})`,
    };
  }
  if (research.stage === 'submitted') {
    return { status: 'requested', note: 'ส่ง Research Dossier ขออนุมัติแล้ว รอการตัดสิน' };
  }
  return {
    status: 'missing',
    note: research.stage === 'collecting' ? 'กำลังเก็บข้อมูลวิจัย' : null,
  };
}

export interface RequirementReadiness {
  readonly key: string;
  readonly engine: Engine;
  readonly label: string;
  readonly howToObtain: string;
  readonly level: Level;
  readonly source: RequirementSource;
  readonly status: RequirementStatus;
  readonly owner: Owner;
  readonly note: string | null;
  readonly evidenceUrl: string | null;
  /** When a person last recorded it; null for automatic requirements and unrecorded ones. */
  readonly updatedAt: Date | null;
}

export interface EngineReadiness {
  readonly engine: Engine;
  readonly label: string;
  /** Every blocker of the engine is provided, verified or not applicable. */
  readonly ready: boolean;
  readonly score: number;
  /** Keys of the blockers still holding it back, in registry order. */
  readonly openBlockers: readonly string[];
}

export interface ReadinessReport {
  /** The brand's business model, or null before one is set (the legacy playbook applies). */
  readonly businessModel: BusinessModel | null;
  /** The claim packs in force, legacy `health_wellness` included. */
  readonly claimPacks: readonly ClaimPack[];
  /** The playbook's recommended engine order; `engines` follows it (ADR 0049). */
  readonly engineOrder: readonly Engine[];
  readonly score: number;
  readonly engines: readonly EngineReadiness[];
  readonly requirements: readonly RequirementReadiness[];
}

/** One requirement's readiness: derived for automatic ones, as recorded (or missing) otherwise. */
export function requirementReadiness(
  requirement: Requirement,
  recorded: RecordedStatus | undefined,
  facts: AutoFacts,
): RequirementReadiness {
  const base = {
    key: requirement.key,
    engine: requirement.engine,
    label: requirement.label,
    howToObtain: requirement.howToObtain,
    level: requirement.level,
    source: requirement.source,
  };
  if (requirement.source === 'auto') {
    const derived = deriveStatus(requirement.fact, facts);
    return {
      ...base,
      status: derived.status,
      owner: requirement.defaultOwner,
      note: derived.note,
      evidenceUrl: null,
      updatedAt: null,
    };
  }
  return {
    ...base,
    status: recorded?.status ?? 'missing',
    owner: recorded?.owner ?? requirement.defaultOwner,
    note: recorded?.note ?? null,
    evidenceUrl: recorded?.evidenceUrl ?? null,
    updatedAt: recorded?.updatedAt ?? null,
  };
}

/** The readiness of one engine from its requirements. */
export function engineReadiness(
  engine: Engine,
  requirements: readonly RequirementReadiness[],
): EngineReadiness {
  const own = requirements.filter((requirement) => requirement.engine === engine);
  const openBlockers = own
    .filter((requirement) => requirement.level === 'blocker' && !isSatisfied(requirement.status))
    .map((requirement) => requirement.key);
  return {
    engine,
    label: ENGINE_LABELS[engine],
    ready: openBlockers.length === 0,
    score: readinessScore(own),
    openBlockers,
  };
}

/**
 * The Data Readiness report (§8.13 step 4): the registry compared with what people recorded and
 * what the system holds, for the brand's business-model playbook (ADR 0049): only requirements
 * that apply to its model count, and engines come in the playbook's recommended order (engines
 * with no applicable requirement are left out). Recorded rows for keys that are not manual
 * requirements (a requirement since removed or made automatic) are ignored. Still a report: it
 * gates nothing.
 */
export function assessReadiness(
  registry: readonly Requirement[],
  recorded: readonly RecordedStatus[],
  facts: AutoFacts,
): ReadinessReport {
  const playbook = resolvePlaybook(facts);
  const byKey = new Map(recorded.map((row) => [row.key, row]));
  const requirements = requirementsFor(playbook, registry).map((requirement) =>
    requirementReadiness(requirement, byKey.get(requirement.key), facts),
  );
  const engineOrder = playbook.engineOrder.filter((engine) =>
    requirements.some((requirement) => requirement.engine === engine),
  );
  return {
    businessModel: facts.businessModel,
    claimPacks: playbook.claimPacks,
    engineOrder,
    score: readinessScore(requirements),
    engines: engineOrder.map((engine) => engineReadiness(engine, requirements)),
    requirements,
  };
}
