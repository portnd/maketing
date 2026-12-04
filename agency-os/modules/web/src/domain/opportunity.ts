import { findHealthTerms, type PersonaStatus } from '@agency-os/insight/contract';
import { err, ok, type AppError, type Result, type TenantId } from '@agency-os/kernel';
import type { BriefAudience } from './brief.js';
import {
  AUDIENCES,
  boundedLine,
  cleanLine,
  firstNonZero,
  INTENTS,
  invalid,
  phraseKey,
  pickOne,
  uuidList,
  type Actor,
  type Audience,
  type Intent,
  type ResearchProgramId,
  type OpportunityId,
} from './common.js';
import type { KeywordView } from './keyword.js';

export const OPPORTUNITY_FORMATS = [
  'article',
  'service_page',
  'faq',
  'landing_page',
  'video',
  'social_post',
] as const;
export type OpportunityFormat = (typeof OPPORTUNITY_FORMATS)[number];

export const OPPORTUNITY_STATUSES = ['active', 'excluded'] as const;
export type OpportunityStatus = (typeof OPPORTUNITY_STATUSES)[number];

/**
 * Why a topic is on the "do not use" list (§8.15.4): it names a health condition (set by the
 * guard), it needs a forbidden claim to work, or it is off-brand. Each may keep a safe angle.
 */
export const EXCLUSION_REASONS = ['health_condition', 'forbidden_claim', 'off_brand'] as const;
export type ExclusionReason = (typeof EXCLUSION_REASONS)[number];
/** What the chat may choose; the health guard sets `health_condition` itself. */
export const CHOSEN_EXCLUSIONS = ['forbidden_claim', 'off_brand'] as const;

export const MAX_OPPORTUNITY_TITLE_CHARS = 200;
export const MAX_ANGLE_CHARS = 300;
export const MAX_OPPORTUNITY_KEYWORDS = 20;
export const MAX_OPPORTUNITY_PERSONAS = 5;
export const MAX_OPPORTUNITY_EVIDENCE = 20;
/** Opportunities one research program holds at most. */
export const MAX_OPPORTUNITIES = 300;

export interface Opportunity {
  readonly id: OpportunityId;
  readonly tenantId: TenantId;
  readonly programId: ResearchProgramId;
  readonly title: string;
  readonly cluster: string;
  readonly intent: Intent;
  readonly audience: Audience;
  readonly format: OpportunityFormat | null;
  readonly angle: string | null;
  readonly status: OpportunityStatus;
  readonly exclusionReason: ExclusionReason | null;
  readonly alternativeAngle: string | null;
  readonly keywordIds: readonly string[];
  readonly personaIds: readonly string[];
  readonly evidenceIds: readonly string[];
  readonly contentItemId: string | null;
  readonly sentAt: Date | null;
  readonly recordedBy: Actor;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** An opportunity as the chat records it: untrusted. */
export interface OpportunityInput {
  readonly title: string;
  readonly cluster: string;
  readonly intent: string;
  readonly audience: string;
  readonly format?: string | null | undefined;
  readonly angle?: string | null | undefined;
  readonly keywordIds: readonly string[];
  readonly personaIds?: readonly string[] | undefined;
  readonly evidenceIds: readonly string[];
  readonly exclude?:
    | { readonly reason: string; readonly alternativeAngle?: string | null | undefined }
    | null
    | undefined;
}

const entity = 'content opportunity';

function optionalLine(
  value: string | null | undefined,
  field: string,
  max: number,
): Result<string | null, AppError> {
  if (value === undefined || value === null || cleanLine(value) === '') return ok(null);
  const line = boundedLine(value, max);
  return line === undefined
    ? err(invalid(entity, field, `at most ${String(max)} characters`))
    : ok(line);
}

function ids(
  values: readonly string[],
  field: string,
  min: number,
  max: number,
): Result<string[], AppError> {
  const list = uuidList(values);
  if (list === undefined) return err(invalid(entity, field, 'UUIDs'));
  if (list.length < min || list.length > max) {
    return err(invalid(entity, field, `${String(min)}–${String(max)} ids`));
  }
  return ok(list);
}

/**
 * Checks an opportunity: a title, cluster, intent and audience, 1–20 keywords of the universe,
 * up to 5 personas and 1–20 insight evidence rows it cites. A title or angle naming a health
 * condition goes on the excluded list (`health_condition`); the chat may also exclude a topic
 * that needs a forbidden claim or is off-brand, with a safe alternative angle.
 */
export function prepareOpportunity(
  input: OpportunityInput,
  context: {
    readonly id: OpportunityId;
    readonly tenantId: TenantId;
    readonly programId: ResearchProgramId;
    readonly recordedBy: Actor;
    readonly now: Date;
  },
): Result<Opportunity, AppError> {
  const title = boundedLine(input.title, MAX_OPPORTUNITY_TITLE_CHARS);
  if (title === undefined) {
    return err(invalid(entity, 'title', `1–${String(MAX_OPPORTUNITY_TITLE_CHARS)} characters`));
  }
  const cluster = boundedLine(input.cluster, 80);
  if (cluster === undefined) return err(invalid(entity, 'cluster', '1–80 characters'));
  const intent = pickOne(INTENTS, input.intent);
  if (intent === undefined) return err(invalid(entity, 'intent', 'unknown intent'));
  const audience = pickOne(AUDIENCES, input.audience);
  if (audience === undefined) return err(invalid(entity, 'audience', 'b2c or b2b'));
  let format: OpportunityFormat | null = null;
  if (input.format !== undefined && input.format !== null) {
    const picked = pickOne(OPPORTUNITY_FORMATS, input.format);
    if (picked === undefined) return err(invalid(entity, 'format', 'unknown format'));
    format = picked;
  }
  const angle = optionalLine(input.angle, 'angle', MAX_ANGLE_CHARS);
  if (!angle.ok) return angle;
  const keywordIds = ids(input.keywordIds, 'keywordIds', 1, MAX_OPPORTUNITY_KEYWORDS);
  if (!keywordIds.ok) return keywordIds;
  const personaIds = ids(input.personaIds ?? [], 'personaIds', 0, MAX_OPPORTUNITY_PERSONAS);
  if (!personaIds.ok) return personaIds;
  const evidenceIds = ids(input.evidenceIds, 'evidenceIds', 1, MAX_OPPORTUNITY_EVIDENCE);
  if (!evidenceIds.ok) return evidenceIds;
  let chosen: ExclusionReason | null = null;
  if (input.exclude !== undefined && input.exclude !== null) {
    const reason = pickOne(CHOSEN_EXCLUSIONS, input.exclude.reason);
    if (reason === undefined) {
      return err(invalid(entity, 'exclude', 'forbidden_claim or off_brand'));
    }
    chosen = reason;
  }
  const alternativeAngle = optionalLine(
    input.exclude?.alternativeAngle,
    'alternativeAngle',
    MAX_ANGLE_CHARS,
  );
  if (!alternativeAngle.ok) return alternativeAngle;
  const health = findHealthTerms({ title, ...(angle.value !== null && { angle: angle.value }) });
  const exclusionReason: ExclusionReason | null =
    health.terms.length > 0 ? 'health_condition' : chosen;
  return ok({
    id: context.id,
    tenantId: context.tenantId,
    programId: context.programId,
    title,
    cluster: phraseKey(cluster),
    intent,
    audience,
    format,
    angle: angle.value,
    status: exclusionReason === null ? 'active' : 'excluded',
    exclusionReason,
    alternativeAngle: exclusionReason === null ? null : alternativeAngle.value,
    keywordIds: keywordIds.value,
    personaIds: personaIds.value,
    evidenceIds: evidenceIds.value,
    contentItemId: null,
    sentAt: null,
    recordedBy: context.recordedBy,
    createdAt: context.now,
    updatedAt: context.now,
  });
}

/** A linked persona as insight reports it. */
export interface PersonaFact {
  readonly id: string;
  readonly audience: Audience;
  readonly status: PersonaStatus;
}

export interface ScoreInputs {
  /** The opportunity's own keywords, with their rankings. */
  readonly keywords: readonly KeywordView[];
  /** Cluster (or topic) keys some competitor covers (from the gap rows). */
  readonly competitorKeys: ReadonlySet<string>;
  /** The newest research scope's audiences, or null before a scope exists. */
  readonly audiences: readonly BriefAudience[] | null;
  /** The opportunity's own personas. */
  readonly personas: readonly PersonaFact[];
}

export interface ScoreBreakdown {
  /** 0–3 from the keywords' demand signal. */
  readonly demand: number;
  /** 0–3: how far the brand is from page one, plus one when a competitor covers it. */
  readonly gap: number;
  /** 0–3: how directly the intent leads to the audience's D14 conversion. */
  readonly intentFit: number;
  /** 0–3: the best linked persona of the same audience by its status. */
  readonly personaFit: number;
  /** demand × gap × intentFit × personaFit, 0–81; 0 for an excluded topic. */
  readonly score: number;
  /** Σ of each keyword's volume midpoint, or its Search Console impressions without a volume. */
  readonly demandSignal: number;
  readonly bestPosition: number | null;
  readonly competitorsCover: boolean;
}

/**
 * The documented formula (ADR 0044 §4): each factor 0–3, multiplied, so a zero anywhere (no
 * demand, already first, navigational intent, an untargeted audience, no persona) drops the topic.
 * - demand: signal 0 → 0, < 50 → 1, < 500 → 2, else 3 (a month of searches, roughly);
 * - gap: best position ≤ 3 → 0, ≤ 10 → 1, beyond or none → 2; + 1 when a competitor covers the
 *   cluster, at most 3;
 * - intent fit: transactional or local → 3, commercial → 2, informational → 1, navigational → 0;
 *   0 when the research scope does not target the audience;
 * - persona fit: a confirmed persona of the audience → 3, stale → 2, pending or draft → 1, else 0.
 */
export const DEMAND_STEPS = [50, 500] as const;
export const INTENT_FIT: Readonly<Record<Intent, number>> = {
  transactional: 3,
  local: 3,
  commercial: 2,
  informational: 1,
  navigational: 0,
};
const PERSONA_FIT: Readonly<Partial<Record<PersonaStatus, number>>> = {
  confirmed: 3,
  stale: 2,
  pending_confirmation: 1,
  draft: 1,
};

export function scoreOpportunity(opportunity: Opportunity, inputs: ScoreInputs): ScoreBreakdown {
  const demandSignal = inputs.keywords.reduce(
    (sum, keyword) =>
      sum +
      (keyword.volume === null
        ? (keyword.ranking?.impressions ?? 0)
        : Math.round((keyword.volume.min + keyword.volume.max) / 2)),
    0,
  );
  const demand =
    demandSignal === 0
      ? 0
      : demandSignal < DEMAND_STEPS[0]
        ? 1
        : demandSignal < DEMAND_STEPS[1]
          ? 2
          : 3;
  const positions = inputs.keywords.flatMap((keyword) =>
    keyword.ranking === null ? [] : [keyword.ranking.position],
  );
  const bestPosition = positions.length === 0 ? null : Math.min(...positions);
  const rankGap = bestPosition === null ? 2 : bestPosition <= 3 ? 0 : bestPosition <= 10 ? 1 : 2;
  const competitorsCover = inputs.competitorKeys.has(opportunity.cluster);
  const gap = Math.min(3, rankGap + (competitorsCover ? 1 : 0));
  const targeted =
    inputs.audiences?.some((audience) => audience.audience === opportunity.audience) ?? false;
  const intentFit = targeted ? INTENT_FIT[opportunity.intent] : 0;
  const personaFit = Math.max(
    0,
    ...inputs.personas
      .filter((persona) => persona.audience === opportunity.audience)
      .map((persona) => PERSONA_FIT[persona.status] ?? 0),
  );
  const score = opportunity.status === 'excluded' ? 0 : demand * gap * intentFit * personaFit;
  return {
    demand,
    gap,
    intentFit,
    personaFit,
    score,
    demandSignal,
    bestPosition,
    competitorsCover,
  };
}

export interface RankedOpportunity extends Opportunity {
  readonly scoring: ScoreBreakdown;
}

/** Active topics by score, then demand, then title; excluded topics last. */
export function rankOpportunities(rows: readonly RankedOpportunity[]): RankedOpportunity[] {
  return [...rows].sort((a, b) =>
    firstNonZero(
      Number(a.status === 'excluded') - Number(b.status === 'excluded'),
      b.scoring.score - a.scoring.score,
      b.scoring.demand - a.scoring.demand,
      a.title.localeCompare(b.title),
    ),
  );
}
