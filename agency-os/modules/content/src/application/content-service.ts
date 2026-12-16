import {
  AppError,
  err,
  expectOk,
  ok,
  type Clock,
  type IdGenerator,
  type JsonObject,
  type Result,
  type UserId,
} from '@agency-os/kernel';
import { calendarWindow, type CalendarPeriod, type CalendarWindow } from '../domain/calendar.js';
import { resolvePlaybook } from '@agency-os/onboarding/contract';
import {
  checkAction,
  checkEditable,
  checkGoalFits,
  createContentItem,
  editContentItem,
  recordGuardrailCheck,
  transition,
  type Actor,
  type ContentCommand,
  type ContentFieldsInput,
  type ContentItem,
  type ContentItemId,
} from '../domain/content-item.js';
import { checkItemMedia } from '../domain/media.js';
import { checkGuardrails, type GuardrailCheck } from '../domain/guardrails.js';
import {
  summaryWindow,
  validateMetrics,
  type ContentMetrics,
  type MetricsSummaryRow,
} from '../domain/metrics.js';
import type {
  BrandRef,
  BrandSource,
  PersonaCheck,
  PersonaUse,
  TrendSignalCheck,
  ContentTransaction,
  ContentUnitOfWork,
  ItemListQuery,
  ItemRef,
  RecordedMetrics,
} from './ports.js';

export const MAX_LIST_LIMIT = 100;
/** Items one calendar window shows at most (a month of daily posts on every channel). */
export const MAX_CALENDAR_ITEMS = 500;

export interface ContentServiceDependencies {
  readonly uow: ContentUnitOfWork;
  readonly brands: BrandSource;
  /** Checks trend signal ids against modules/growth; without it any well-formed id is kept. */
  readonly trendSignals?: TrendSignalCheck;
  /** Checks persona ids against modules/insight; without it no item may name a persona. */
  readonly personas?: PersonaCheck;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

export interface ContentItemDetails {
  readonly item: ContentItem;
  readonly metrics: RecordedMetrics | null;
}

export interface ItemPage {
  readonly items: readonly ContentItem[];
  /** Present when another page may follow: pass it back as `before`. */
  readonly nextBefore?: ContentItemId;
}

export interface CalendarView {
  readonly window: CalendarWindow;
  readonly items: readonly ContentItem[];
}

type Acting = ItemRef & { readonly actor: Actor };
type Deciding = ItemRef & { readonly userId: UserId };

export interface ContentService {
  createItem(
    command: BrandRef & {
      readonly input: ContentFieldsInput;
      readonly status: 'idea' | 'draft';
      readonly actor: Actor;
    },
  ): Promise<Result<ContentItem, AppError>>;
  getItem(ref: ItemRef): Promise<Result<ContentItemDetails, AppError>>;
  listItems(query: BrandRef & ItemListQuery): Promise<Result<ItemPage, AppError>>;
  updateItem(
    command: Acting & { readonly input: ContentFieldsInput },
  ): Promise<Result<ContentItem, AppError>>;
  /** Checks the words against the approved profile and stores the result on the item. */
  checkGuardrails(command: Acting): Promise<Result<GuardrailCheck, AppError>>;
  startDraft(command: Acting): Promise<Result<ContentItem, AppError>>;
  /** Checks the guardrails, opens the review approval and moves the item to in_review. */
  submit(command: Acting): Promise<Result<ContentItem, AppError>>;
  approve(
    command: Deciding & { readonly comment?: string | undefined },
  ): Promise<Result<ContentItem, AppError>>;
  requestChanges(
    command: Deciding & { readonly comment: string },
  ): Promise<Result<ContentItem, AppError>>;
  schedule(command: Acting & { readonly plannedAt: Date }): Promise<Result<ContentItem, AppError>>;
  unschedule(command: Acting): Promise<Result<ContentItem, AppError>>;
  /** Marks an item published by hand, with its live URL (no automatic posting in v1). */
  publish(
    command: Acting & { readonly liveUrl: string; readonly publishedAt?: Date | undefined },
  ): Promise<Result<ContentItem, AppError>>;
  archive(command: Acting): Promise<Result<ContentItem, AppError>>;
  revise(command: Acting): Promise<Result<ContentItem, AppError>>;
  calendar(
    query: BrandRef & { readonly period: CalendarPeriod; readonly date: string },
  ): Promise<Result<CalendarView, AppError>>;
  recordMetrics(
    command: Acting & { readonly metrics: ContentMetrics },
  ): Promise<Result<RecordedMetrics, AppError>>;
  metricsSummary(
    query: BrandRef & { readonly from: string; readonly to: string },
  ): Promise<Result<readonly MetricsSummaryRow[], AppError>>;
}

const notFound = (what: string) => new AppError('NOT_FOUND', `${what} not found`);
const target = (item: ContentItem) => ({ type: 'content_item', id: item.id });

/** Audit and outbox metadata name the item, never its words (they may quote customers). */
const ids = (item: ContentItem): JsonObject => ({ itemId: item.id, brandId: item.brandId });

const CHANGED_FIELDS = [
  'format',
  'channel',
  'audience',
  'language',
  'title',
  'body',
  'hashtags',
  'mediaNotes',
  'mediaLinks',
  'plannedAt',
  'goal',
  'hook',
  'hookType',
  'trendSignalIds',
  'variantGroup',
  'variantLabel',
  'personaId',
] as const;

function changedFields(before: ContentItem, after: ContentItem): string[] {
  return CHANGED_FIELDS.filter(
    (field) => JSON.stringify(before[field]) !== JSON.stringify(after[field]),
  );
}

const AUDIT_ACTION: Readonly<Record<ContentCommand['action'], string>> = {
  start_draft: 'content.draft_started',
  submit: 'content.submitted',
  approve: 'content.approved',
  request_changes: 'content.changes_requested',
  schedule: 'content.scheduled',
  unschedule: 'content.unscheduled',
  publish: 'content.published',
  archive: 'content.archived',
  revise: 'content.revised',
};

/** Only these transitions leave the module as events (ids only, ADR 0037). */
const OUTBOX_EVENTS: ReadonlySet<ContentCommand['action']> = new Set([
  'submit',
  'approve',
  'publish',
]);

function checkSummary(check: GuardrailCheck): JsonObject {
  return {
    profileVersion: check.profileVersion,
    findings: check.findings.length,
    missingDisclaimers: check.missingDisclaimers.length,
    truncated: check.truncated,
  };
}

export function createContentService(deps: ContentServiceDependencies): ContentService {
  const scopeOf = (ref: BrandRef, userId?: UserId) => ({
    tenantId: ref.tenantId,
    ...(userId !== undefined && { userId }),
  });

  /** Writes the moved item with its audit record (and outbox event) in the caller's transaction. */
  async function persistMove(
    tx: ContentTransaction,
    before: ContentItem,
    moved: ContentItem,
    command: ContentCommand,
    actor: Actor,
    now: Date,
  ): Promise<ContentItem> {
    const stored = await tx.items.update(moved);
    const metadata: JsonObject = {
      ...ids(moved),
      from: before.status,
      to: moved.status,
      ...(moved.review !== null &&
        (command.action === 'submit' ||
          command.action === 'approve' ||
          command.action === 'request_changes') && { approvalId: moved.review.approvalId }),
      ...(command.action === 'submit' && checkSummary(command.check)),
      ...(command.action === 'schedule' && { plannedAt: command.plannedAt.toISOString() }),
    };
    expectOk(
      await tx.effects.audit({
        occurredAt: now,
        actor,
        action: AUDIT_ACTION[command.action],
        target: target(moved),
        metadata,
      }),
    );
    if (OUTBOX_EVENTS.has(command.action)) {
      expectOk(
        await tx.effects.publish({
          aggregateType: 'content_item',
          aggregateId: moved.id,
          eventType: AUDIT_ACTION[command.action],
          payload: {
            ...ids(moved),
            ...(command.action !== 'publish' &&
              moved.review !== null && { approvalId: moved.review.approvalId }),
          },
          occurredAt: now,
        }),
      );
    }
    return stored;
  }

  /** A transition with no side effect outside the item (no approval). */
  function move(command: Acting, build: (now: Date) => ContentCommand) {
    return deps.uow.run(scopeOf(command), async (tx): Promise<Result<ContentItem, AppError>> => {
      const item = await tx.items.findForUpdate(command.brandId, command.itemId);
      if (!item) return err(notFound('Content item'));
      const now = deps.clock.now();
      const action = build(now);
      const moved = transition(item, action, now);
      if (!moved.ok) return moved;
      return ok(await persistMove(tx, item, moved.value, action, command.actor, now));
    });
  }

  /** Approve or request changes: the item and its approval are decided together. */
  function decide(
    command: Deciding,
    action: Extract<ContentCommand, { action: 'approve' | 'request_changes' }>,
  ) {
    const actor: Actor = { type: 'user', id: command.userId };
    return deps.uow.run(
      scopeOf(command, command.userId),
      async (tx): Promise<Result<ContentItem, AppError>> => {
        const item = await tx.items.findForUpdate(command.brandId, command.itemId);
        if (!item) return err(notFound('Content item'));
        const now = deps.clock.now();
        const moved = transition(item, action, now);
        if (!moved.ok) return moved;
        /* v8 ignore next 3 -- in_review always has a review (domain rule and CHECK). */
        if (item.review === null) {
          throw new Error(`Content item ${item.id} is in review without an approval`);
        }
        const decided = await tx.reviews.decide({
          approvalId: item.review.approvalId,
          decision: action.action === 'approve' ? 'approve' : 'reject',
          by: command.userId,
          note: moved.value.decision?.comment ?? undefined,
        });
        if (!decided.ok) return decided;
        await tx.rounds.decide(
          item.review.approvalId,
          action.action === 'approve' ? 'approved' : 'changes_requested',
          now,
        );
        return ok(await persistMove(tx, item, moved.value, action, actor, now));
      },
    );
  }

  async function brandMissing(ref: BrandRef): Promise<boolean> {
    return !(await deps.brands.brandExists(ref));
  }

  /** VALIDATION_FAILED when the input names trend signals the brand does not have. */
  async function unknownTrends(
    ref: BrandRef,
    ids: readonly string[] | undefined,
  ): Promise<Result<void, AppError>> {
    if (deps.trendSignals === undefined || ids === undefined || ids.length === 0) {
      return ok(undefined);
    }
    const unknown = await deps.trendSignals.unknownSignals(
      ref,
      ids.map((id) => id.trim().toLowerCase()),
    );
    return unknown.length === 0
      ? ok(undefined)
      : err(
          new AppError('VALIDATION_FAILED', 'Invalid content item: unknown trend signal', {
            details: { field: 'trendSignalIds' },
          }),
        );
  }

  /** What insight says about the persona an input names; undefined when it names none. */
  async function personaUseOf(
    ref: BrandRef,
    personaId: string | null | undefined,
  ): Promise<PersonaUse | undefined> {
    if (personaId === undefined || personaId === null) return undefined;
    if (deps.personas === undefined) return { usable: false, reason: 'not_found' };
    return deps.personas.personaUse(ref, personaId.trim().toLowerCase());
  }

  /**
   * Refuses naming a persona that is not confirmed (CONFLICT `persona_not_confirmed`), unknown
   * (VALIDATION_FAILED) or for the other audience (CONFLICT `persona_audience_mismatch`). An item
   * that already names the persona keeps it, even after the persona turns stale or is retired,
   * as long as its audience stays the same.
   */
  async function personaProblem(
    ref: BrandRef,
    item: ContentItem,
    before: ContentItem | undefined,
  ): Promise<AppError | undefined> {
    if (item.personaId === null) return undefined;
    if (before?.personaId === item.personaId && before.audience === item.audience) return undefined;
    const use = await personaUseOf(ref, item.personaId);
    /* v8 ignore next -- the item names a persona, so there is an answer */
    if (use === undefined) return undefined;
    if (!use.usable) {
      return use.reason === 'not_found'
        ? new AppError('VALIDATION_FAILED', 'Invalid content item: unknown persona', {
            details: { field: 'personaId' },
          })
        : new AppError('CONFLICT', 'Only a confirmed persona can be chosen for content', {
            details: { reason: 'persona_not_confirmed', field: 'personaId' },
          });
    }
    return use.audience === item.audience
      ? undefined
      : new AppError('CONFLICT', "The persona is for the other audience than the item's", {
          details: { reason: 'persona_audience_mismatch', field: 'personaId' },
        });
  }

  return {
    async createItem(command) {
      const now = deps.clock.now();
      const created = createContentItem(command.input, {
        id: deps.ids.next<'ContentItemId'>(),
        tenantId: command.tenantId,
        brandId: command.brandId,
        createdBy: command.actor,
        now,
        status: command.status,
      });
      if (!created.ok) return created;
      const model = await deps.brands.businessModel(command);
      if (model === null) return err(notFound('Brand'));
      const item = created.value;
      const goalIssue = checkGoalFits(item.goal, resolvePlaybook(model).contentGoals);
      if (goalIssue !== undefined) return err(goalIssue);
      const trends = await unknownTrends(command, item.trendSignalIds);
      if (!trends.ok) return trends;
      const personaIssue = await personaProblem(command, item, undefined);
      if (personaIssue !== undefined) return err(personaIssue);
      return deps.uow.run(scopeOf(command), async (tx) => {
        await tx.items.insert(item);
        expectOk(
          await tx.effects.audit({
            occurredAt: now,
            actor: command.actor,
            action: 'content.item_created',
            target: target(item),
            metadata: { ...ids(item), status: item.status, format: item.format },
          }),
        );
        return ok(item);
      });
    },

    getItem: (ref) =>
      deps.uow.run(scopeOf(ref), async (tx) => {
        const item = await tx.items.find(ref.brandId, ref.itemId);
        if (!item) return err(notFound('Content item'));
        const metrics = await tx.metrics.find(ref.brandId, ref.itemId);
        return ok({ item, metrics: metrics ?? null });
      }),

    async listItems(query) {
      if (!Number.isInteger(query.limit) || query.limit < 1 || query.limit > MAX_LIST_LIMIT) {
        return err(
          new AppError('VALIDATION_FAILED', 'Invalid page size', { details: { field: 'limit' } }),
        );
      }
      const [missing, items] = await Promise.all([
        brandMissing(query),
        deps.uow.run(scopeOf(query), (tx) => tx.items.list(query.brandId, query)),
      ]);
      if (missing) return err(notFound('Brand'));
      const last = items.at(-1);
      return ok(
        items.length === query.limit && last !== undefined
          ? { items, nextBefore: last.id }
          : { items },
      );
    },

    async updateItem(command) {
      const trends = await unknownTrends(command, command.input.trendSignalIds);
      if (!trends.ok) return trends;
      // Read before the transaction: no cross-module call while rows are locked.
      const model = await deps.brands.businessModel(command);
      // Without the brand there is no item of it either.
      if (model === null) return err(notFound('Content item'));
      const goals = resolvePlaybook(model).contentGoals;
      return deps.uow.run(scopeOf(command), async (tx): Promise<Result<ContentItem, AppError>> => {
        const item = await tx.items.findForUpdate(command.brandId, command.itemId);
        if (!item) return err(notFound('Content item'));
        const now = deps.clock.now();
        const edited = editContentItem(item, command.input, now);
        if (!edited.ok) return edited;
        const goalIssue = checkGoalFits(edited.value.goal, goals, item.goal);
        if (goalIssue !== undefined) return err(goalIssue);
        const personaIssue = await personaProblem(command, edited.value, item);
        if (personaIssue !== undefined) return err(personaIssue);
        const changed = changedFields(item, edited.value);
        if (changed.length === 0) return ok(item);
        const stored = await tx.items.update(edited.value);
        expectOk(
          await tx.effects.audit({
            occurredAt: now,
            actor: command.actor,
            action: 'content.item_updated',
            target: target(item),
            metadata: { ...ids(item), fields: changed },
          }),
        );
        return ok(stored);
      });
    },

    async checkGuardrails(command) {
      const rules = await deps.brands.approvedGuardrails(command);
      return deps.uow.run(
        scopeOf(command),
        async (tx): Promise<Result<GuardrailCheck, AppError>> => {
          const item = await tx.items.findForUpdate(command.brandId, command.itemId);
          if (!item) return err(notFound('Content item'));
          const editable = checkEditable(item.status, 'check');
          if (!editable.ok) return editable;
          if (rules === null) return err(noApprovedProfile());
          const now = deps.clock.now();
          const check = checkGuardrails(item, rules, now);
          const recorded = recordGuardrailCheck(item, check, now);
          if (!recorded.ok) return recorded;
          await tx.items.update(recorded.value);
          expectOk(
            await tx.effects.audit({
              occurredAt: now,
              actor: command.actor,
              action: 'content.guardrails_checked',
              target: target(item),
              metadata: { ...ids(item), ...checkSummary(check) },
            }),
          );
          return ok(check);
        },
      );
    },

    startDraft: (command) => move(command, () => ({ action: 'start_draft' })),

    async submit(command) {
      const rules = await deps.brands.approvedGuardrails(command);
      return deps.uow.run(scopeOf(command), async (tx): Promise<Result<ContentItem, AppError>> => {
        const item = await tx.items.findForUpdate(command.brandId, command.itemId);
        if (!item) return err(notFound('Content item'));
        const allowed = checkAction(item.status, 'submit');
        if (!allowed.ok) return allowed;
        if (rules === null) return err(noApprovedProfile());
        // The format may have changed since the files were chosen; the approval covers both.
        const media = checkItemMedia(item, await tx.media.ofItem(item.brandId, item.id));
        if (!media.ok) return media;
        const now = deps.clock.now();
        const check = checkGuardrails(item, rules, now);
        const approvalId = deps.ids.next<'ApprovalId'>();
        const action: ContentCommand = { action: 'submit', check, approvalId, by: command.actor };
        const moved = transition(item, action, now);
        if (!moved.ok) return moved;
        // Opened before the item points at it (foreign key); a failure here is a bug and rolls
        // the whole transaction back.
        expectOk(
          await tx.reviews.open({
            approvalId,
            item: moved.value,
            requestedBy: command.actor,
            summary: {
              ...ids(item),
              title: item.title,
              format: item.format,
              channel: item.channel,
              ...checkSummary(check),
            },
          }),
        );
        await tx.rounds.insert({
          approvalId,
          itemId: item.id,
          brandId: item.brandId,
          round: (await tx.rounds.count(item.id)) + 1,
          submittedAt: now,
          findings: check.findings.length,
          missingDisclaimers: check.missingDisclaimers.length,
          outcome: null,
          decidedAt: null,
        });
        return ok(await persistMove(tx, item, moved.value, action, command.actor, now));
      });
    },

    approve: (command) =>
      decide(command, { action: 'approve', by: command.userId, comment: command.comment }),

    requestChanges: (command) =>
      decide(command, { action: 'request_changes', by: command.userId, comment: command.comment }),

    schedule: (command) =>
      move(command, () => ({ action: 'schedule', plannedAt: command.plannedAt })),

    unschedule: (command) => move(command, () => ({ action: 'unschedule' })),

    publish: (command) =>
      move(command, (now) => ({
        action: 'publish',
        liveUrl: command.liveUrl,
        publishedAt: command.publishedAt ?? now,
      })),

    archive: (command) => move(command, () => ({ action: 'archive' })),

    revise: (command) => move(command, () => ({ action: 'revise' })),

    async calendar(query) {
      const window = calendarWindow(query.period, query.date);
      if (!window.ok) return window;
      const [missing, items] = await Promise.all([
        brandMissing(query),
        deps.uow.run(scopeOf(query), (tx) =>
          tx.items.plannedBetween(query.brandId, window.value, MAX_CALENDAR_ITEMS),
        ),
      ]);
      if (missing) return err(notFound('Brand'));
      return ok({ window: window.value, items });
    },

    async recordMetrics(command) {
      const metrics = validateMetrics(command.metrics);
      if (!metrics.ok) return metrics;
      return deps.uow.run(
        scopeOf(command),
        async (tx): Promise<Result<RecordedMetrics, AppError>> => {
          const item = await tx.items.findForUpdate(command.brandId, command.itemId);
          if (!item) return err(notFound('Content item'));
          if (item.publishedAt === null) {
            return err(
              new AppError('CONFLICT', 'Results are recorded for published items only', {
                details: { status: item.status },
              }),
            );
          }
          const recorded = await tx.metrics.record(
            command.brandId,
            command.itemId,
            metrics.value,
            command.actor,
          );
          expectOk(
            await tx.effects.audit({
              occurredAt: deps.clock.now(),
              actor: command.actor,
              action: 'content.metrics_recorded',
              target: target(item),
              metadata: { ...ids(item), ...metrics.value },
            }),
          );
          return ok(recorded);
        },
      );
    },

    async metricsSummary(query) {
      const window = summaryWindow(query.from, query.to);
      if (!window.ok) return window;
      const [missing, rows] = await Promise.all([
        brandMissing(query),
        deps.uow.run(scopeOf(query), (tx) => tx.metrics.summary(query.brandId, window.value)),
      ]);
      if (missing) return err(notFound('Brand'));
      return ok(rows);
    },
  };
}

function noApprovedProfile(): AppError {
  return new AppError('CONFLICT', 'The brand has no approved profile to check content against', {
    details: { reason: 'no_approved_profile' },
  });
}
