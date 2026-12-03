import { err, ok, type AppError, type Result, type TenantId, type UserId } from '@agency-os/kernel';
import {
  addDays,
  AUDIENCES,
  charLength,
  cleanLine,
  conflict,
  invalid,
  pickOne,
  type Actor,
  type Audience,
  type BrandId,
  type FindingId,
  type PersonaId,
} from './common.js';
import { checkHealthSegmentation } from './health-guard.js';

/** The approval kind of persona confirmation; only the insight module decides it (ADR 0035). */
export const PERSONA_APPROVAL_KIND = 'insight.persona';

export const PERSONA_STATUSES = [
  'draft',
  'pending_confirmation',
  'confirmed',
  'rejected',
  'stale',
  'retired',
] as const;
export type PersonaStatus = (typeof PERSONA_STATUSES)[number];

/** D14's lead goals: what a persona converts by. */
export const LEAD_GOALS = ['line_add', 'booking_request', 'b2b_quote'] as const;
export type LeadGoal = (typeof LEAD_GOALS)[number];

/** B2C converts by adding the LINE OA or requesting a booking; B2B by requesting a quote. */
export const GOALS_BY_AUDIENCE: Readonly<Record<Audience, readonly LeadGoal[]>> = {
  b2c: ['line_add', 'booking_request'],
  b2b: ['b2b_quote'],
};

export const MAX_PERSONA_NAME_CHARS = 80;
export const MAX_PERSONA_DESCRIPTION_CHARS = 1_000;
export const MAX_PERSONA_CTA_CHARS = 200;
export const MAX_PERSONA_FINDINGS = 30;

/**
 * Freshness (ADR 0041 §5, ADR 0035 §4): a confirmed persona whose newest evidence is older than
 * 8 weeks turns stale at the weekly re-check (Mondays 10:30 Bangkok), the same period as stale
 * playbook lessons. A persona is submitted for confirmation only with evidence fresher than that.
 */
export const PERSONA_FRESHNESS = {
  staleAfterWeeks: 8,
  recheckCron: '30 10 * * 1',
  recheckTimeZone: 'Asia/Bangkok',
} as const;

export interface Persona {
  readonly id: PersonaId;
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
  readonly name: string;
  readonly audience: Audience;
  readonly description: string;
  readonly leadGoal: LeadGoal;
  readonly cta: string;
  readonly findingIds: readonly FindingId[];
  readonly status: PersonaStatus;
  readonly openApprovalId: string | null;
  readonly lastConfirmedAt: Date | null;
  readonly decidedBy: UserId | null;
  readonly decidedAt: Date | null;
  readonly staleSince: Date | null;
  readonly retiredAt: Date | null;
  readonly createdBy: Actor;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** A persona as the chat or a person proposes it: untrusted. */
export interface PersonaInput {
  readonly name: string;
  readonly audience: string;
  readonly description: string;
  readonly leadGoal: string;
  readonly cta: string;
  readonly findingIds: readonly string[];
}

export interface PersonaContext {
  readonly id: PersonaId;
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
  readonly createdBy: Actor;
  readonly now: Date;
}

const entity = 'persona';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function line(value: string, field: string, max: number): Result<string, AppError> {
  const cleaned = cleanLine(value);
  if (cleaned === '' || charLength(cleaned) > max) {
    return err(invalid(entity, field, `1–${String(max)} characters`));
  }
  return ok(cleaned);
}

/** A description may keep its line breaks; each line is cleaned, blank lines collapsed. */
function paragraph(value: string, field: string, max: number): Result<string, AppError> {
  const cleaned = value
    .normalize('NFC')
    .split(/\r?\n/u)
    .map(cleanLine)
    .filter((part) => part !== '')
    .join('\n');
  if (cleaned === '' || charLength(cleaned) > max) {
    return err(invalid(entity, field, `1–${String(max)} characters`));
  }
  return ok(cleaned);
}

/**
 * A validated draft persona: name, B2C or B2B, description, a lead goal that fits the audience
 * (D14), a CTA and 1–30 finding ids. Name, description and CTA never segment by health condition
 * (CONFLICT `health_condition_segmentation`). Whether the findings exist and fit is checked by
 * {@link checkFindingsFit} with what the store holds.
 */
export function preparePersona(
  input: PersonaInput,
  context: PersonaContext,
): Result<Persona, AppError> {
  const name = line(input.name, 'name', MAX_PERSONA_NAME_CHARS);
  if (!name.ok) return name;
  const audience = pickOne(AUDIENCES, input.audience);
  if (audience === undefined) return err(invalid(entity, 'audience', 'b2c or b2b'));
  const description = paragraph(input.description, 'description', MAX_PERSONA_DESCRIPTION_CHARS);
  if (!description.ok) return description;
  const leadGoal = pickOne(LEAD_GOALS, input.leadGoal);
  if (leadGoal === undefined) return err(invalid(entity, 'leadGoal', 'unknown lead goal'));
  if (!GOALS_BY_AUDIENCE[audience].includes(leadGoal)) {
    return err(
      invalid(
        entity,
        'leadGoal',
        `${audience} personas convert by ${GOALS_BY_AUDIENCE[audience].join(' or ')}`,
      ),
    );
  }
  const cta = line(input.cta, 'cta', MAX_PERSONA_CTA_CHARS);
  if (!cta.ok) return cta;
  const lowered = input.findingIds.map((value) => value.trim().toLowerCase());
  const findingIds = [...new Set(lowered)];
  if (
    lowered.some((value) => UUID.exec(value) === null) ||
    findingIds.length === 0 ||
    findingIds.length > MAX_PERSONA_FINDINGS
  ) {
    return err(invalid(entity, 'findingIds', `1–${String(MAX_PERSONA_FINDINGS)} finding ids`));
  }
  const health = checkHealthSegmentation({
    name: name.value,
    description: description.value,
    cta: cta.value,
  });
  if (health !== undefined) return err(health);
  return ok({
    id: context.id,
    tenantId: context.tenantId,
    brandId: context.brandId,
    name: name.value,
    audience,
    description: description.value,
    leadGoal,
    cta: cta.value,
    findingIds: findingIds as FindingId[],
    status: 'draft',
    openApprovalId: null,
    lastConfirmedAt: null,
    decidedBy: null,
    decidedAt: null,
    staleSince: null,
    retiredAt: null,
    createdBy: context.createdBy,
    createdAt: context.now,
    updatedAt: context.now,
  });
}

/**
 * Every finding id names a finding of the brand whose audience is the persona's or open (null).
 * Returns the error for the first that does not.
 */
export function checkFindingsFit(
  persona: Pick<Persona, 'audience' | 'findingIds'>,
  findings: readonly { readonly id: string; readonly audience: Audience | null }[],
): AppError | undefined {
  const known = new Map(findings.map((finding) => [finding.id, finding]));
  const missing = persona.findingIds.filter((id) => !known.has(id));
  if (missing.length > 0) {
    return invalid(entity, 'findingIds', 'names findings the brand does not have');
  }
  const mismatched = persona.findingIds.filter((id) => {
    const audience = known.get(id)?.audience ?? null;
    return audience !== null && audience !== persona.audience;
  });
  if (mismatched.length > 0) {
    return conflict('A persona is built from findings about its own audience', {
      reason: 'finding_audience_mismatch',
      findingIds: mismatched,
    });
  }
  return undefined;
}

/** The last day evidence counts as fresh for a persona checked on `today`. */
export function freshnessCutoff(today: string): string {
  return addDays(today, -PERSONA_FRESHNESS.staleAfterWeeks * 7);
}

/** True when the newest evidence behind a persona is older than the freshness period. */
export function isEvidenceStale(newestObservedOn: string | null, today: string): boolean {
  return newestObservedOn === null || newestObservedOn < freshnessCutoff(today);
}

const transition = (persona: Persona, action: string) =>
  conflict(`A ${persona.status} persona cannot be ${action}`, {
    reason: 'invalid_persona_transition',
    status: persona.status,
    action,
  });

/**
 * Puts a draft (or a stale persona, for re-confirmation) up for a person to confirm. Refused
 * (`needs_fresh_evidence`) unless the newest evidence behind it is within the freshness period, so
 * nothing is confirmed only to turn stale at the next re-check.
 */
export function submitPersona(
  persona: Persona,
  approvalId: string,
  newestObservedOn: string | null,
  today: string,
  now: Date,
): Result<Persona, AppError> {
  if (persona.status !== 'draft' && persona.status !== 'stale') {
    return err(transition(persona, 'submitted'));
  }
  if (isEvidenceStale(newestObservedOn, today)) {
    return err(
      conflict('A persona is confirmed only on fresh evidence', {
        reason: 'needs_fresh_evidence',
        newestObservedOn,
        freshFrom: freshnessCutoff(today),
      }),
    );
  }
  return ok({
    ...persona,
    status: 'pending_confirmation',
    openApprovalId: approvalId,
    staleSince: null,
    updatedAt: now,
  });
}

/** A person confirms or rejects what is pending. */
export function decidePersona(
  persona: Persona,
  decision: 'approve' | 'reject',
  by: UserId,
  now: Date,
): Result<Persona, AppError> {
  if (persona.status !== 'pending_confirmation') {
    return err(transition(persona, decision === 'approve' ? 'confirmed' : 'rejected'));
  }
  const decided = {
    ...persona,
    openApprovalId: null,
    decidedBy: by,
    decidedAt: now,
    updatedAt: now,
  };
  if (decision === 'reject') {
    // A stale persona whose re-confirmation is rejected stays out of use: it is retired.
    return ok(
      persona.lastConfirmedAt === null
        ? { ...decided, status: 'rejected', staleSince: null }
        : { ...decided, status: 'retired', staleSince: null, retiredAt: now },
    );
  }
  return ok({ ...decided, status: 'confirmed', lastConfirmedAt: now, staleSince: null });
}

/** The weekly re-check: a confirmed persona on old evidence turns stale; undefined otherwise. */
export function recheckPersona(
  persona: Persona,
  newestObservedOn: string | null,
  today: string,
  now: Date,
): Persona | undefined {
  if (persona.status !== 'confirmed' || !isEvidenceStale(newestObservedOn, today)) return undefined;
  return { ...persona, status: 'stale', staleSince: now, updatedAt: now };
}

/** Takes a persona out of use for good. Anything pending is decided first. */
export function retirePersona(persona: Persona, now: Date): Result<Persona, AppError> {
  if (persona.status === 'pending_confirmation' || persona.status === 'retired') {
    return err(transition(persona, 'retired'));
  }
  return ok({ ...persona, status: 'retired', staleSince: null, retiredAt: now, updatedAt: now });
}

/** Only a confirmed persona may be newly chosen for content (founder rule: confirmed first). */
export function isUsable(persona: Pick<Persona, 'status'>): boolean {
  return persona.status === 'confirmed';
}
