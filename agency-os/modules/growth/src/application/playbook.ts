import {
  checkGuardrails,
  CONTENT_AUDIENCES,
  CONTENT_CHANNELS,
  CONTENT_FORMATS,
  CONTENT_GOALS,
  HOOK_TYPES,
} from '@agency-os/content';
import {
  AppError,
  err,
  expectOk,
  ok,
  type Clock,
  type IdGenerator,
  type JsonObject,
  type Result,
  type TenantId,
  type UserId,
} from '@agency-os/kernel';
import { ATTRIBUTION_DAYS } from '../domain/attribution.js';
import {
  decideLesson,
  evaluateLesson,
  LESSON_RULE,
  proposeLesson,
  recheckLesson,
  recheckWindow,
  requestRetirement,
  validateLessonInput,
  type Lesson,
  type LessonId,
  type LessonInput,
  type LessonStatus,
  type ScopeVocabulary,
} from '../domain/lesson.js';
import {
  applySettings,
  DEFAULT_SETTINGS,
  type GrowthSettings,
  type SettingsInput,
} from '../domain/settings.js';
import { bangkokDate, daysBetween } from '../domain/time.js';
import type { Actor, BrandId } from '../domain/trend-signal.js';
import { loadPerformance } from './performance.js';
import type {
  BrandFacts,
  BrandRef,
  ContentFacts,
  GrowthTransaction,
  GrowthUnitOfWork,
  OwnedData,
} from './ports.js';

export const MAX_LESSON_PAGE = 200;
/** Approved lessons one tenant's weekly re-check takes at most. */
export const MAX_RECHECK_LESSONS = 1_000;

const RECHECKER: Actor = { type: 'system', id: 'growth-lesson-recheck' };

/** The Content Engine's closed lists, which a lesson's scope uses. */
export const SCOPE_VOCABULARY: ScopeVocabulary = {
  formats: CONTENT_FORMATS,
  channels: CONTENT_CHANNELS,
  hookTypes: HOOK_TYPES,
  audiences: CONTENT_AUDIENCES,
  goals: CONTENT_GOALS,
};

export interface PlaybookDependencies {
  readonly uow: GrowthUnitOfWork;
  readonly brands: BrandFacts;
  readonly content: ContentFacts;
  readonly owned: OwnedData;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

export interface RecheckOutcome {
  readonly checked: number;
  readonly confirmed: number;
  readonly stale: number;
}

const notFound = (what: string) => new AppError('NOT_FOUND', `${what} not found`);
const target = (lesson: Lesson) => ({ type: 'lesson', id: lesson.id });
const ids = (lesson: Lesson): JsonObject => ({ lessonId: lesson.id, brandId: lesson.brandId });

/** What the approvals queue shows: ids, labels and numbers (the statement is our own words). */
function summaryOf(lesson: Lesson, action: 'adopt' | 'retire'): JsonObject {
  return {
    ...ids(lesson),
    action,
    statement: lesson.statement,
    area: lesson.area,
    metric: lesson.metric,
    direction: lesson.direction,
    status: lesson.status,
    ...(lesson.staleReason !== null && { staleReason: lesson.staleReason }),
  };
}

export interface Playbook {
  getSettings(ref: BrandRef): Promise<Result<GrowthSettings, AppError>>;
  updateSettings(
    ref: BrandRef,
    input: SettingsInput,
    actor: Actor,
  ): Promise<Result<GrowthSettings, AppError>>;
  listLessons(
    ref: BrandRef,
    query: { readonly status?: LessonStatus | undefined; readonly limit: number },
  ): Promise<Result<readonly Lesson[], AppError>>;
  proposeLesson(ref: BrandRef, input: LessonInput, actor: Actor): Promise<Result<Lesson, AppError>>;
  decideLesson(
    ref: BrandRef,
    lessonId: LessonId,
    decision: 'approve' | 'reject',
    userId: UserId,
    note?: string,
  ): Promise<Result<Lesson, AppError>>;
  proposeRetirement(
    ref: BrandRef,
    lessonId: LessonId,
    actor: Actor,
  ): Promise<Result<Lesson, AppError>>;
  recheckTenant(tenantId: TenantId): Promise<RecheckOutcome>;
}

export function createPlaybook(deps: PlaybookDependencies): Playbook {
  const scope = (tenantId: TenantId, userId?: UserId) => ({
    tenantId,
    ...(userId !== undefined && { userId }),
  });

  async function settingsOf(tx: GrowthTransaction, brandId: BrandId): Promise<GrowthSettings> {
    return (await tx.settings.find(brandId)) ?? DEFAULT_SETTINGS;
  }

  async function openRetirement(
    tx: GrowthTransaction,
    lesson: Lesson,
    actor: Actor,
    now: Date,
  ): Promise<Result<Lesson, AppError>> {
    const approvalId = deps.ids.next<'ApprovalId'>();
    const pending = requestRetirement(lesson, approvalId, now);
    if (!pending.ok) return pending;
    expectOk(
      await tx.gate.open({
        approvalId,
        lesson: pending.value,
        action: 'retire',
        requestedBy: actor,
        summary: summaryOf(pending.value, 'retire'),
      }),
    );
    return ok(pending.value);
  }

  return {
    async getSettings(ref: BrandRef): Promise<Result<GrowthSettings, AppError>> {
      const [exists, settings] = await Promise.all([
        deps.brands.brandExists(ref),
        deps.uow.run(scope(ref.tenantId), (tx) => settingsOf(tx, ref.brandId)),
      ]);
      return exists ? ok(settings) : err(notFound('Brand'));
    },

    async updateSettings(
      ref: BrandRef,
      input: SettingsInput,
      actor: Actor,
    ): Promise<Result<GrowthSettings, AppError>> {
      if (!(await deps.brands.brandExists(ref))) return err(notFound('Brand'));
      return deps.uow.run(scope(ref.tenantId), async (tx) => {
        const current = await settingsOf(tx, ref.brandId);
        const next = applySettings(current, input);
        if (!next.ok) return next;
        await tx.settings.save(ref.brandId, next.value, actor);
        expectOk(
          await tx.effects.audit({
            occurredAt: deps.clock.now(),
            actor,
            action: 'growth.settings_updated',
            target: { type: 'brand', id: ref.brandId },
            metadata: {
              brandId: ref.brandId,
              halfLifeWeeks: next.value.halfLifeWeeks,
              staleAfterWeeks: next.value.staleAfterWeeks,
              landingPages: Object.entries(next.value.landingPages)
                .filter(([, url]) => url !== null)
                .map(([goal]) => goal),
            },
          }),
        );
        return ok(next.value);
      });
    },

    async listLessons(
      ref: BrandRef,
      query: { readonly status?: LessonStatus | undefined; readonly limit: number },
    ): Promise<Result<readonly Lesson[], AppError>> {
      if (!Number.isInteger(query.limit) || query.limit < 1 || query.limit > MAX_LESSON_PAGE) {
        return err(
          new AppError('VALIDATION_FAILED', 'Invalid page size', { details: { field: 'limit' } }),
        );
      }
      const [exists, lessons] = await Promise.all([
        deps.brands.brandExists(ref),
        deps.uow.run(scope(ref.tenantId), (tx) => tx.lessons.list(ref.brandId, query)),
      ]);
      return exists ? ok(lessons) : err(notFound('Brand'));
    },

    /**
     * Proposes a lesson for the playbook. The server checks it first with the same rule the
     * weekly re-check uses, over the cited window: a lesson the data does not support is refused
     * (behaviour over words, never causation without evidence). Brand identity is refused too,
     * as are statements that use the profile's prohibited claims or avoided terms.
     */
    async proposeLesson(
      ref: BrandRef,
      input: LessonInput,
      actor: Actor,
    ): Promise<Result<Lesson, AppError>> {
      const now = deps.clock.now();
      const today = bangkokDate(now);
      const valid = validateLessonInput(input, SCOPE_VOCABULARY, today);
      if (!valid.ok) return valid;
      if (!(await deps.brands.brandExists(ref))) return err(notFound('Brand'));
      const profile = await deps.brands.approvedProfile(ref);
      if (profile === null) {
        return err(
          new AppError('CONFLICT', 'The brand has no approved profile yet', {
            details: { reason: 'no_approved_profile' },
          }),
        );
      }
      const check = checkGuardrails(
        { title: valid.value.statement, body: '', hashtags: [], mediaNotes: null },
        {
          profileVersion: profile.version,
          prohibitedClaims: profile.prohibitedClaims,
          avoidTerms: profile.avoidTerms,
          requiredDisclaimers: [],
        },
        now,
      );
      if (check.findings.length > 0) {
        return err(
          new AppError('CONFLICT', "The lesson uses words the brand's guardrails forbid", {
            details: {
              reason: 'lesson_conflicts_with_guardrails',
              terms: [...new Set(check.findings.map((finding) => finding.term))],
            },
          }),
        );
      }
      const settings = await deps.uow.run(scope(ref.tenantId), (tx) => settingsOf(tx, ref.brandId));
      const window = { from: valid.value.evidenceFrom, to: valid.value.evidenceTo };
      const performance = await loadPerformance(
        deps,
        ref,
        today,
        daysBetween(window.from, today) + 1,
      );
      const known = new Set(performance.items.map((item) => item.id));
      if (valid.value.evidence.itemIds.some((id) => !known.has(id))) {
        return err(
          new AppError(
            'VALIDATION_FAILED',
            'Invalid lesson: evidence names items not published since the window began',
            {
              details: { field: 'evidence.itemIds' },
            },
          ),
        );
      }
      const evaluation = evaluateLesson(valid.value, window, performance, settings.halfLifeWeeks);
      const approvalId = deps.ids.next<'ApprovalId'>();
      const proposed = proposeLesson(valid.value, {
        id: deps.ids.next<'LessonId'>(),
        tenantId: ref.tenantId,
        brandId: ref.brandId,
        approvalId,
        evaluation,
        createdBy: actor,
        now,
      });
      if (!proposed.ok) return proposed;
      const lesson = proposed.value;
      return deps.uow.run(scope(ref.tenantId), async (tx) => {
        // Opened before the lesson points at it (foreign key); a failure rolls everything back.
        expectOk(
          await tx.gate.open({
            approvalId,
            lesson,
            action: 'adopt',
            requestedBy: actor,
            summary: summaryOf(lesson, 'adopt'),
          }),
        );
        await tx.lessons.insert(lesson);
        expectOk(
          await tx.effects.audit({
            occurredAt: now,
            actor,
            action: 'growth.lesson_proposed',
            target: target(lesson),
            metadata: { ...ids(lesson), approvalId, area: lesson.area, metric: lesson.metric },
          }),
        );
        expectOk(
          await tx.effects.publish({
            aggregateType: 'lesson',
            aggregateId: lesson.id,
            eventType: 'growth.lesson_proposed',
            payload: { ...ids(lesson), approvalId },
            occurredAt: now,
          }),
        );
        return ok(lesson);
      });
    },

    /** A person decides the lesson's open request (adopt or retire) with its approval. */
    decideLesson: (
      ref: BrandRef,
      lessonId: LessonId,
      decision: 'approve' | 'reject',
      userId: UserId,
      note?: string,
    ): Promise<Result<Lesson, AppError>> =>
      deps.uow.run(scope(ref.tenantId, userId), async (tx) => {
        const lesson = await tx.lessons.find(ref.brandId, lessonId, true);
        if (lesson === undefined) return err(notFound('Lesson'));
        const now = deps.clock.now();
        const decided = decideLesson(lesson, decision, userId, now);
        if (!decided.ok) return decided;
        /* v8 ignore next 3 -- a pending action always has its request (domain rule and CHECK) */
        if (lesson.openApprovalId === null) {
          throw new Error(`Lesson ${lesson.id} has a pending action without an approval`);
        }
        const gated = await tx.gate.decide({
          approvalId: lesson.openApprovalId,
          decision,
          by: userId,
          note,
        });
        if (!gated.ok) return gated;
        const stored = await tx.lessons.update(decided.value);
        const action =
          lesson.pendingAction === 'adopt'
            ? decision === 'approve'
              ? 'growth.lesson_approved'
              : 'growth.lesson_rejected'
            : decision === 'approve'
              ? 'growth.lesson_retired'
              : 'growth.lesson_reconfirmed';
        const actor: Actor = { type: 'user', id: userId };
        const metadata = {
          ...ids(stored),
          approvalId: lesson.openApprovalId,
          from: lesson.status,
          to: stored.status,
        };
        expectOk(
          await tx.effects.audit({
            occurredAt: now,
            actor,
            action,
            target: target(stored),
            metadata,
          }),
        );
        expectOk(
          await tx.effects.publish({
            aggregateType: 'lesson',
            aggregateId: stored.id,
            eventType: action,
            payload: metadata,
            occurredAt: now,
          }),
        );
        return ok(stored);
      }),

    /** Puts an approved or stale lesson up for retirement; a person with approval rights decides. */
    proposeRetirement: (
      ref: BrandRef,
      lessonId: LessonId,
      actor: Actor,
    ): Promise<Result<Lesson, AppError>> =>
      deps.uow.run(scope(ref.tenantId), async (tx) => {
        const lesson = await tx.lessons.find(ref.brandId, lessonId, true);
        if (lesson === undefined) return err(notFound('Lesson'));
        const now = deps.clock.now();
        const pending = await openRetirement(tx, lesson, actor, now);
        if (!pending.ok) return pending;
        const stored = await tx.lessons.update(pending.value);
        expectOk(
          await tx.effects.audit({
            occurredAt: now,
            actor,
            action: 'growth.lesson_retirement_proposed',
            target: target(stored),
            metadata: { ...ids(stored), approvalId: stored.openApprovalId },
          }),
        );
        return ok(stored);
      }),

    /**
     * The weekly re-check for one tenant (ADR 0040 §5): every approved lesson is evaluated again
     * over the last 8 weeks with its own rule and scope. A lesson whose effect is gone, or that has
     * had too little evidence for the brand's stale period, turns stale (still listed, labelled)
     * and a retirement request opens for a person to decide.
     */
    async recheckTenant(tenantId: TenantId): Promise<RecheckOutcome> {
      const now = deps.clock.now();
      const today = bangkokDate(now);
      const window = recheckWindow(today);
      const lessons = await deps.uow.run(scope(tenantId), (tx) =>
        tx.lessons.approvedForRecheck(MAX_RECHECK_LESSONS),
      );
      const brands = [...new Set(lessons.map((lesson) => lesson.brandId))];
      let confirmed = 0;
      let stale = 0;
      for (const brandId of brands) {
        const ref = { tenantId, brandId };
        const performance = await loadPerformance(
          deps,
          ref,
          today,
          LESSON_RULE.recheckWeeks * 7 + ATTRIBUTION_DAYS,
        );
        await deps.uow.run(scope(tenantId), async (tx) => {
          const settings = await settingsOf(tx, brandId);
          for (const listed of lessons.filter((lesson) => lesson.brandId === brandId)) {
            const lesson = await tx.lessons.find(brandId, listed.id, true);
            if (lesson === undefined) continue;
            const evaluation = evaluateLesson(lesson, window, performance, settings.halfLifeWeeks);
            const checked = recheckLesson(lesson, evaluation, now, settings.staleAfterWeeks);
            if (checked === undefined) continue;
            if (checked.status !== 'stale') {
              await tx.lessons.update(checked);
              if (evaluation.outcome === 'holds') confirmed += 1;
              continue;
            }
            const pending = await openRetirement(tx, checked, RECHECKER, now);
            /* v8 ignore next -- a stale lesson with nothing pending can always be put up */
            if (!pending.ok) throw pending.error;
            const stored = await tx.lessons.update(pending.value);
            stale += 1;
            const metadata = {
              ...ids(stored),
              reason: stored.staleReason,
              approvalId: stored.openApprovalId,
              outcome: evaluation.outcome,
            };
            expectOk(
              await tx.effects.audit({
                occurredAt: now,
                actor: RECHECKER,
                action: 'growth.lesson_stale',
                target: target(stored),
                metadata,
              }),
            );
            expectOk(
              await tx.effects.publish({
                aggregateType: 'lesson',
                aggregateId: stored.id,
                eventType: 'growth.lesson_stale',
                payload: metadata,
                occurredAt: now,
              }),
            );
          }
        });
      }
      return { checked: lessons.length, confirmed, stale };
    },
  };
}
