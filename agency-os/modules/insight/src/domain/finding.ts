import { err, ok, type AppError, type Result, type TenantId } from '@agency-os/kernel';
import {
  AUDIENCES,
  charLength,
  cleanLine,
  invalid,
  pickOne,
  type Actor,
  type Audience,
  type BrandId,
  type EvidenceId,
  type FindingId,
} from './common.js';
import { checkHealthSegmentation } from './health-guard.js';

/** What a finding says about the audience (ACTION_PLAN §8.5.3). */
export const FINDING_KINDS = [
  'pain_point',
  'desire',
  'objection',
  'language',
  'channel',
  'trigger',
] as const;
export type FindingKind = (typeof FINDING_KINDS)[number];

export const MAX_FINDING_STATEMENT_CHARS = 300;
export const MAX_FINDING_EVIDENCE = 20;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * When a finding (or a persona, over all its findings) counts as supported rather than a
 * hypothesis (§8.15.4): at least 3 evidence rows from at least 2 kinds of source. Computed when
 * read, never stored, so adding evidence changes it at once.
 */
export const FINDING_RULE = { minEvidence: 3, minSourceTypes: 2 } as const;

export const STRENGTH_LABELS = ['supported', 'weak'] as const;
export type StrengthLabel = (typeof STRENGTH_LABELS)[number];

export interface Strength {
  readonly evidence: number;
  readonly sourceTypes: number;
  /** The newest observation behind it, or null when there is none. */
  readonly newestObservedOn: string | null;
  readonly label: StrengthLabel;
}

export interface Finding {
  readonly id: FindingId;
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
  readonly kind: FindingKind;
  readonly audience: Audience | null;
  readonly statement: string;
  readonly evidenceIds: readonly EvidenceId[];
  readonly createdBy: Actor;
  readonly createdAt: Date;
}

/** A finding as the chat or a person proposes it: untrusted. */
export interface FindingInput {
  readonly kind: string;
  readonly audience?: string | undefined;
  readonly statement: string;
  readonly evidenceIds: readonly string[];
}

export interface FindingContext {
  readonly id: FindingId;
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
  readonly createdBy: Actor;
  readonly now: Date;
  /** True when the brand has the health_wellness claim pack (ADR 0049). */
  readonly healthGuard: boolean;
}

const entity = 'finding';

/** Evidence ids: lower-cased, de-duplicated, in order; undefined when one is not a UUID. */
export function evidenceIdsOf(values: readonly string[]): EvidenceId[] | undefined {
  const lowered = values.map((value) => value.trim().toLowerCase());
  if (lowered.some((value) => UUID.exec(value) === null)) return undefined;
  return [...new Set(lowered)] as EvidenceId[];
}

/**
 * A validated finding: a closed kind, an optional audience, one statement that (with the
 * health_wellness claim pack) does not segment by health condition (CONFLICT
 * `health_condition_segmentation`), and 1–20 evidence ids. Whether the
 * evidence exists for the brand is the application's check.
 */
export function prepareFinding(
  input: FindingInput,
  context: FindingContext,
): Result<Finding, AppError> {
  const kind = pickOne(FINDING_KINDS, input.kind);
  if (kind === undefined) return err(invalid(entity, 'kind', 'unknown kind'));
  let audience: Audience | null = null;
  if (input.audience !== undefined) {
    const picked = pickOne(AUDIENCES, input.audience);
    if (picked === undefined) return err(invalid(entity, 'audience', 'b2c or b2b'));
    audience = picked;
  }
  const statement = cleanLine(input.statement);
  if (statement === '' || charLength(statement) > MAX_FINDING_STATEMENT_CHARS) {
    return err(invalid(entity, 'statement', `1–${String(MAX_FINDING_STATEMENT_CHARS)} characters`));
  }
  const evidenceIds = evidenceIdsOf(input.evidenceIds);
  if (
    evidenceIds === undefined ||
    evidenceIds.length === 0 ||
    evidenceIds.length > MAX_FINDING_EVIDENCE
  ) {
    return err(invalid(entity, 'evidenceIds', `1–${String(MAX_FINDING_EVIDENCE)} evidence ids`));
  }
  const health = context.healthGuard ? checkHealthSegmentation({ statement }) : undefined;
  if (health !== undefined) return err(health);
  return ok({
    id: context.id,
    tenantId: context.tenantId,
    brandId: context.brandId,
    kind,
    audience,
    statement,
    evidenceIds,
    createdBy: context.createdBy,
    createdAt: context.now,
  });
}

/** Strength over a set of evidence (each row counted once, by id). */
export function strengthOf(
  evidence: readonly {
    readonly id: string;
    readonly sourceType: string;
    readonly observedOn: string;
  }[],
): Strength {
  const unique = new Map(evidence.map((row) => [row.id, row]));
  const rows = [...unique.values()];
  const sourceTypes = new Set(rows.map((row) => row.sourceType)).size;
  const newest = rows.reduce<string | null>(
    (latest, row) => (latest === null || row.observedOn > latest ? row.observedOn : latest),
    null,
  );
  const supported =
    rows.length >= FINDING_RULE.minEvidence && sourceTypes >= FINDING_RULE.minSourceTypes;
  return {
    evidence: rows.length,
    sourceTypes,
    newestObservedOn: newest,
    label: supported ? 'supported' : 'weak',
  };
}
