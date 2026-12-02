import {
  AppError,
  err,
  ok,
  type Id,
  type Result,
  type TenantId,
  type UserId,
} from '@agency-os/kernel';
import type { ItemPerformance } from './attribution.js';
import { recencyWeight } from './decay.js';
import type { RoundFacts } from './scorecard.js';
import { addDays, ageInDays, bangkokDate, bangkokMidnight, DAY_MS, parseDate } from './time.js';
import { cleanLine, type Actor, type BrandId } from './trend-signal.js';

export type LessonId = Id<'LessonId'>;

/** The approval kind of playbook lessons; only this module decides it (ADR 0040). */
export const LESSON_APPROVAL_KIND = 'growth.lesson';

/**
 * What a lesson may adjust: content tactics only. Brand identity (voice, positioning, prohibited
 * claims) is never a lesson: evidence that points there becomes a new Brand Profile draft that a
 * person approves (ACTION_PLAN §8.12).
 */
export const LESSON_AREAS = [
  'hook',
  'format',
  'channel',
  'timing',
  'cta',
  'topic',
  'structure',
  'visual',
] as const;
export type LessonArea = (typeof LESSON_AREAS)[number];
/** Asked for by a proposer, refused with a pointer to the Brand Profile flow. */
export const IDENTITY_AREA = 'brand_identity';

/** The behaviour a lesson claims to move (ACTION_PLAN §8.12: behaviour over words). */
export const LESSON_METRICS = ['leads_per_item', 'first_pass_rate'] as const;
export type LessonMetric = (typeof LESSON_METRICS)[number];
export const LESSON_DIRECTIONS = ['higher', 'lower'] as const;
export type LessonDirection = (typeof LESSON_DIRECTIONS)[number];

export const LESSON_STATUSES = ['proposed', 'approved', 'rejected', 'stale', 'retired'] as const;
export type LessonStatus = (typeof LESSON_STATUSES)[number];
export const STALE_REASONS = ['effect_gone', 'no_recent_evidence'] as const;
export type StaleReason = (typeof STALE_REASONS)[number];
export type PendingAction = 'adopt' | 'retire';

export const MAX_STATEMENT_CHARS = 500;
export const MAX_EVIDENCE_ITEMS = 20;
export const MAX_METRIC_DELTAS = 10;
export const MAX_DELTA_LABEL_CHARS = 100;
export const MAX_REVIEWER_COMMENTS = 10_000;
/** Longest evidence window a proposal may cite. */
export const MAX_EVIDENCE_DAYS = 182;

/**
 * The rule that checks a lesson, at proposal and every week after (ADR 0040 §5): over a window,
 * the items in the lesson's scope against the brand's other items, each item weighted by recency
 * (the brand's half-life, measured to the window's end). It holds when both sides have at least 3
 * items and the scope's weighted mean is at least 20% better in the claimed direction.
 */
export const LESSON_RULE = {
  minItemsInScope: 3,
  minItemsOutOfScope: 3,
  minRelativeDifference: 0.2,
  /** Weeks the weekly re-check looks back over. */
  recheckWeeks: 8,
} as const;

export interface LessonScope {
  readonly format: string | null;
  readonly channel: string | null;
  readonly hookType: string | null;
  readonly audience: string | null;
  readonly goal: string | null;
}

export interface MetricDelta {
  readonly label: string;
  readonly from: number;
  readonly to: number;
}

export interface LessonEvidence {
  readonly itemIds: readonly string[];
  readonly metricDeltas: readonly MetricDelta[];
  /** How many reviewer comments pointed the same way (counted, never quoted). */
  readonly reviewerComments: number;
}

export interface Evaluation {
  readonly outcome: 'holds' | 'does_not_hold' | 'insufficient';
  readonly from: string;
  readonly to: string;
  readonly scopeItems: number;
  readonly otherItems: number;
  readonly scopeValue: number | null;
  readonly otherValue: number | null;
}

export interface Lesson {
  readonly id: LessonId;
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
  readonly statement: string;
  readonly area: LessonArea;
  readonly metric: LessonMetric;
  readonly direction: LessonDirection;
  readonly scope: LessonScope;
  readonly evidence: LessonEvidence;
  readonly evidenceFrom: string;
  readonly evidenceTo: string;
  /** The rule's result over the evidence window when proposed. */
  readonly evaluation: Evaluation;
  readonly status: LessonStatus;
  readonly pendingAction: PendingAction | null;
  readonly openApprovalId: string | null;
  readonly lastConfirmedAt: Date | null;
  readonly lastCheckedAt: Date | null;
  readonly lastCheck: Evaluation | null;
  readonly staleReason: StaleReason | null;
  readonly staleSince: Date | null;
  readonly decidedBy: UserId | null;
  readonly decidedAt: Date | null;
  readonly createdBy: Actor;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** A proposal as the chat or a person sends it: untrusted. */
export interface LessonInput {
  readonly statement: string;
  readonly area: string;
  readonly metric: string;
  readonly direction: string;
  readonly scope: {
    readonly format?: string | undefined;
    readonly channel?: string | undefined;
    readonly hookType?: string | undefined;
    readonly audience?: string | undefined;
    readonly goal?: string | undefined;
  };
  readonly evidence: {
    readonly itemIds?: readonly string[] | undefined;
    readonly metricDeltas?: readonly MetricDelta[] | undefined;
    readonly reviewerComments?: number | undefined;
  };
  readonly evidenceFrom: string;
  readonly evidenceTo: string;
}

export type ValidLessonInput = Pick<
  Lesson,
  | 'statement'
  | 'area'
  | 'metric'
  | 'direction'
  | 'scope'
  | 'evidence'
  | 'evidenceFrom'
  | 'evidenceTo'
>;

/** Closed lists the scope may use (the Content Engine's own, passed in to keep this pure). */
export interface ScopeVocabulary {
  readonly formats: readonly string[];
  readonly channels: readonly string[];
  readonly hookTypes: readonly string[];
  readonly audiences: readonly string[];
  readonly goals: readonly string[];
}

function invalid(field: string, message: string): AppError {
  return new AppError('VALIDATION_FAILED', `Invalid lesson: ${message}`, { details: { field } });
}

function conflict(message: string, details: Record<string, unknown>): AppError {
  return new AppError('CONFLICT', message, { details });
}

const charLength = (value: string): number => Array.from(value).length;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function pickOne<T extends string>(values: readonly T[], value: string): T | undefined {
  return values.find((candidate) => candidate === value);
}

/**
 * Validates a proposal. `CONFLICT` (reason `brand_identity_needs_profile_version`) when it asks to
 * change brand identity: that goes through a new Brand Profile version instead.
 */
export function validateLessonInput(
  input: LessonInput,
  vocabulary: ScopeVocabulary,
  today: string,
): Result<ValidLessonInput, AppError> {
  if (input.area === IDENTITY_AREA) {
    return err(
      conflict('Brand identity is changed through a new Brand Profile version, not a lesson', {
        reason: 'brand_identity_needs_profile_version',
      }),
    );
  }
  const statement = cleanLine(input.statement);
  if (statement === '' || charLength(statement) > MAX_STATEMENT_CHARS) {
    return err(invalid('statement', `1–${String(MAX_STATEMENT_CHARS)} characters`));
  }
  const area = pickOne(LESSON_AREAS, input.area);
  if (area === undefined) return err(invalid('area', 'unknown area'));
  const metric = pickOne(LESSON_METRICS, input.metric);
  if (metric === undefined) return err(invalid('metric', 'unknown metric'));
  const direction = pickOne(LESSON_DIRECTIONS, input.direction);
  if (direction === undefined) return err(invalid('direction', 'higher or lower'));

  const scopeEntries = [
    ['format', input.scope.format, vocabulary.formats],
    ['channel', input.scope.channel, vocabulary.channels],
    ['hookType', input.scope.hookType, vocabulary.hookTypes],
    ['audience', input.scope.audience, vocabulary.audiences],
    ['goal', input.scope.goal, vocabulary.goals],
  ] as const;
  const scope: Record<keyof LessonScope, string | null> = {
    format: null,
    channel: null,
    hookType: null,
    audience: null,
    goal: null,
  };
  for (const [field, value, allowed] of scopeEntries) {
    if (value === undefined) continue;
    if (!allowed.includes(value)) return err(invalid(`scope.${field}`, `unknown ${field}`));
    scope[field] = value;
  }
  if (Object.values(scope).every((value) => value === null)) {
    return err(invalid('scope', 'name at least one format, channel, hook type, audience or goal'));
  }

  const itemIds = [...new Set((input.evidence.itemIds ?? []).map((id) => id.toLowerCase()))];
  if (itemIds.length > MAX_EVIDENCE_ITEMS || itemIds.some((id) => !UUID.test(id))) {
    return err(invalid('evidence.itemIds', `at most ${String(MAX_EVIDENCE_ITEMS)} item ids`));
  }
  const deltas = input.evidence.metricDeltas ?? [];
  if (
    deltas.length > MAX_METRIC_DELTAS ||
    deltas.some(
      (delta) =>
        cleanLine(delta.label) === '' ||
        charLength(cleanLine(delta.label)) > MAX_DELTA_LABEL_CHARS ||
        !Number.isFinite(delta.from) ||
        !Number.isFinite(delta.to),
    )
  ) {
    return err(
      invalid('evidence.metricDeltas', `at most ${String(MAX_METRIC_DELTAS)} labelled numbers`),
    );
  }
  const reviewerComments = input.evidence.reviewerComments ?? 0;
  if (
    !Number.isInteger(reviewerComments) ||
    reviewerComments < 0 ||
    reviewerComments > MAX_REVIEWER_COMMENTS
  ) {
    return err(invalid('evidence.reviewerComments', 'a count'));
  }

  const from = parseDate(input.evidenceFrom);
  const to = parseDate(input.evidenceTo);
  if (from === undefined) return err(invalid('evidenceFrom', 'a date'));
  if (to === undefined || to < from || to > today) {
    return err(invalid('evidenceTo', 'a date from evidenceFrom up to today'));
  }
  if ((Date.parse(to) - Date.parse(from)) / DAY_MS + 1 > MAX_EVIDENCE_DAYS) {
    return err(
      invalid('evidenceTo', `an evidence window of at most ${String(MAX_EVIDENCE_DAYS)} days`),
    );
  }
  return ok({
    statement,
    area,
    metric,
    direction,
    scope,
    evidence: {
      itemIds,
      metricDeltas: deltas.map((delta) => ({
        label: cleanLine(delta.label),
        from: delta.from,
        to: delta.to,
      })),
      reviewerComments,
    },
    evidenceFrom: from,
    evidenceTo: to,
  });
}

/** The brief fields a scope matches on. */
export interface ScopedFacts {
  readonly format: string;
  readonly channel: string;
  readonly hookType: string | null;
  readonly audience: string;
  readonly goal: string | null;
}

export function inScope(facts: ScopedFacts, scope: LessonScope): boolean {
  return (
    (scope.format === null || facts.format === scope.format) &&
    (scope.channel === null || facts.channel === scope.channel) &&
    (scope.hookType === null || facts.hookType === scope.hookType) &&
    (scope.audience === null || facts.audience === scope.audience) &&
    (scope.goal === null || facts.goal === scope.goal)
  );
}

export interface EvaluationData {
  readonly items: readonly ItemPerformance[];
  readonly rounds: readonly (RoundFacts & ScopedFacts)[];
}

/**
 * Applies {@link LESSON_RULE} over Bangkok days from–to: leads per item (items published in the
 * window, their 30-day leads) or first-pass rate (items whose first review was decided in it).
 */
export function evaluateLesson(
  claim: Pick<Lesson, 'metric' | 'direction' | 'scope'>,
  window: { readonly from: string; readonly to: string },
  data: EvaluationData,
  halfLifeWeeks: number,
): Evaluation {
  const end = bangkokMidnight(addDays(window.to, 1));
  const inWindow = (at: Date) => {
    const day = bangkokDate(at);
    return day >= window.from && day <= window.to;
  };
  const samples =
    claim.metric === 'leads_per_item'
      ? data.items
          .filter((item) => inWindow(item.publishedAt))
          .map((item) => ({ facts: item, value: item.leads, at: item.publishedAt }))
      : data.rounds
          .filter(
            (round) => round.round === 1 && round.decidedAt !== null && inWindow(round.decidedAt),
          )
          .map((round) => ({
            facts: round,
            value: round.outcome === 'approved' ? 1 : 0,
            at: round.decidedAt ?? end,
          }));
  const side = (wanted: boolean) => {
    const chosen = samples.filter((sample) => inScope(sample.facts, claim.scope) === wanted);
    const weights = chosen.map((sample) => recencyWeight(ageInDays(sample.at, end), halfLifeWeeks));
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    const value =
      total === 0
        ? null
        : chosen.reduce((sum, sample, index) => sum + sample.value * (weights[index] ?? 0), 0) /
          total;
    return { count: chosen.length, value: value === null ? null : Math.round(value * 1000) / 1000 };
  };
  const scope = side(true);
  const other = side(false);
  const base = {
    from: window.from,
    to: window.to,
    scopeItems: scope.count,
    otherItems: other.count,
    scopeValue: scope.value,
    otherValue: other.value,
  };
  if (
    scope.count < LESSON_RULE.minItemsInScope ||
    other.count < LESSON_RULE.minItemsOutOfScope ||
    scope.value === null ||
    other.value === null
  ) {
    return { ...base, outcome: 'insufficient' };
  }
  const holds =
    claim.direction === 'higher'
      ? scope.value > other.value &&
        scope.value >= other.value * (1 + LESSON_RULE.minRelativeDifference)
      : scope.value < other.value &&
        scope.value <= other.value * (1 - LESSON_RULE.minRelativeDifference);
  return { ...base, outcome: holds ? 'holds' : 'does_not_hold' };
}

/** The recent window the weekly re-check uses: the last {@link LESSON_RULE.recheckWeeks} weeks. */
export function recheckWindow(today: string): { readonly from: string; readonly to: string } {
  const to = addDays(today, -1);
  return { from: addDays(to, 1 - LESSON_RULE.recheckWeeks * 7), to };
}

export interface NewLessonContext {
  readonly id: LessonId;
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
  readonly approvalId: string;
  readonly evaluation: Evaluation;
  readonly createdBy: Actor;
  readonly now: Date;
}

/** A proposal that the rule supports, waiting for a person (pending `adopt`). */
export function proposeLesson(
  input: ValidLessonInput,
  context: NewLessonContext,
): Result<Lesson, AppError> {
  if (context.evaluation.outcome !== 'holds') {
    return err(
      conflict('The data in the evidence window does not support this lesson', {
        reason:
          context.evaluation.outcome === 'insufficient'
            ? 'insufficient_evidence'
            : 'evidence_does_not_support',
        scopeItems: context.evaluation.scopeItems,
        otherItems: context.evaluation.otherItems,
        scopeValue: context.evaluation.scopeValue,
        otherValue: context.evaluation.otherValue,
      }),
    );
  }
  return ok({
    ...input,
    id: context.id,
    tenantId: context.tenantId,
    brandId: context.brandId,
    evaluation: context.evaluation,
    status: 'proposed',
    pendingAction: 'adopt',
    openApprovalId: context.approvalId,
    lastConfirmedAt: null,
    lastCheckedAt: null,
    lastCheck: null,
    staleReason: null,
    staleSince: null,
    decidedBy: null,
    decidedAt: null,
    createdBy: context.createdBy,
    createdAt: context.now,
    updatedAt: context.now,
  });
}

function wrongState(lesson: Lesson, action: string): AppError {
  return conflict(`A ${lesson.status} lesson cannot ${action}`, {
    status: lesson.status,
    pendingAction: lesson.pendingAction,
    action,
  });
}

/**
 * A person decides the open request:
 * - adopt + approve → approved (confirmed now); adopt + reject → rejected;
 * - retire + approve → retired; retire + reject → approved again (re-confirmed, stale cleared).
 */
export function decideLesson(
  lesson: Lesson,
  decision: 'approve' | 'reject',
  by: UserId,
  now: Date,
): Result<Lesson, AppError> {
  if (lesson.pendingAction === null) return err(wrongState(lesson, 'be decided'));
  const closed = {
    ...lesson,
    pendingAction: null,
    openApprovalId: null,
    decidedBy: by,
    decidedAt: now,
    updatedAt: now,
  };
  if (lesson.pendingAction === 'adopt') {
    return ok(
      decision === 'approve'
        ? { ...closed, status: 'approved', lastConfirmedAt: now }
        : { ...closed, status: 'rejected' },
    );
  }
  return ok(
    decision === 'approve'
      ? { ...closed, status: 'retired' }
      : {
          ...closed,
          status: 'approved',
          lastConfirmedAt: now,
          staleReason: null,
          staleSince: null,
        },
  );
}

/** Opens a retirement request on an approved or stale lesson (pending `retire`). */
export function requestRetirement(
  lesson: Lesson,
  approvalId: string,
  now: Date,
): Result<Lesson, AppError> {
  if (
    lesson.pendingAction !== null ||
    (lesson.status !== 'approved' && lesson.status !== 'stale')
  ) {
    return err(wrongState(lesson, 'be put up for retirement'));
  }
  return ok({ ...lesson, pendingAction: 'retire', openApprovalId: approvalId, updatedAt: now });
}

/**
 * The weekly re-check of an approved lesson with nothing pending (ADR 0040 §5):
 * - holds → confirmed now;
 * - does not hold → stale (`effect_gone`);
 * - not enough recent data → stale (`no_recent_evidence`) once it was last confirmed at least
 *   `staleAfterWeeks` ago, otherwise unchanged.
 * Only the check time and result are recorded otherwise. Undefined when the lesson is not checked.
 */
export function recheckLesson(
  lesson: Lesson,
  evaluation: Evaluation,
  now: Date,
  staleAfterWeeks: number,
): Lesson | undefined {
  if (lesson.status !== 'approved' || lesson.pendingAction !== null) return undefined;
  const checked = { ...lesson, lastCheckedAt: now, lastCheck: evaluation, updatedAt: now };
  if (evaluation.outcome === 'holds') return { ...checked, lastConfirmedAt: now };
  const confirmed = lesson.lastConfirmedAt ?? lesson.createdAt;
  const tooOld = now.getTime() - confirmed.getTime() >= staleAfterWeeks * 7 * DAY_MS;
  if (evaluation.outcome === 'does_not_hold' || tooOld) {
    return {
      ...checked,
      status: 'stale',
      staleReason: evaluation.outcome === 'does_not_hold' ? 'effect_gone' : 'no_recent_evidence',
      staleSince: now,
    };
  }
  return checked;
}
