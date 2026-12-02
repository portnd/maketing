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
import {
  checkDecisionComment,
  checkDocumentAction,
  createGapDocument,
  editGapDocument,
  transitionGapDocument,
  type DocumentCommand,
  type GapDocument,
  type GapDocumentInput,
  type GapDocumentStatus,
} from '../domain/gap-document.js';
import {
  bangkokDate,
  bangkokWeek,
  groupQuestions,
  MAX_GROUPED_QUESTIONS,
  type BangkokWeek,
  type QuestionGroup,
} from '../domain/grouping.js';
import {
  prepareQuestion,
  type Actor,
  type GapTopicId,
  type Question,
  type QuestionId,
  type QuestionInput,
} from '../domain/question.js';
import {
  checkAssignable,
  createGapTopic,
  editGapTopic,
  moveGapTopic,
  type GapTopic,
  type TopicEvent,
  type TopicFieldsInput,
  type TopicStatus,
} from '../domain/topic.js';
import type {
  BrandRef,
  BrandSource,
  DocumentRef,
  FeedbackScope,
  FeedbackTransaction,
  FeedbackUnitOfWork,
  ListQuery,
  TopicRef,
} from './ports.js';

export const MAX_LIST_LIMIT = 100;
/** Questions assigned to a topic in one call (a few weekly groups merged). */
export const MAX_ASSIGN_QUESTIONS = 200;
/** Questions a topic's page shows, most recent first. */
export const MAX_TOPIC_QUESTIONS_SHOWN = 100;

export interface FeedbackServiceDependencies {
  readonly uow: FeedbackUnitOfWork;
  readonly brands: BrandSource;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

export interface WeeklyGroups {
  readonly week: BangkokWeek;
  /** Questions grouped (at most {@link MAX_GROUPED_QUESTIONS}). */
  readonly total: number;
  /** True when the week held more questions than were grouped. */
  readonly truncated: boolean;
  readonly groups: readonly QuestionGroup<GapTopicId>[];
  /** The topics the groups' questions are assigned to. */
  readonly topics: readonly GapTopic[];
}

export interface TopicSummary {
  readonly topic: GapTopic;
  readonly questionCount: number;
}

export interface TopicDetails extends TopicSummary {
  /** Most recently asked first, at most {@link MAX_TOPIC_QUESTIONS_SHOWN}. */
  readonly questions: readonly Question[];
  /** Newest first. */
  readonly documents: readonly GapDocument[];
}

export interface DocumentDetails {
  readonly document: GapDocument;
  readonly topic: GapTopic;
  /** The cited questions, earliest asked first. */
  readonly sources: readonly Question[];
}

export interface Page<T> {
  readonly items: readonly T[];
  /** Present when another page may follow: pass it back as `before`. */
  readonly nextBefore?: string;
}

type Acting<R> = R & { readonly actor: Actor };
type Deciding = DocumentRef & { readonly userId: UserId };

export interface FeedbackService {
  recordQuestion(
    command: Acting<BrandRef> & { readonly input: QuestionInput },
  ): Promise<Result<Question, AppError>>;
  /** The Monday-to-Sunday Bangkok week containing `week` (YYYY-MM-DD; default this week). */
  weeklyGroups(
    query: BrandRef & { readonly week?: string | undefined },
  ): Promise<Result<WeeklyGroups, AppError>>;
  listTopics(
    query: BrandRef & ListQuery<TopicStatus>,
  ): Promise<Result<Page<TopicSummary>, AppError>>;
  /** Names a topic and, optionally, assigns questions (a weekly group) to it at once. */
  createTopic(
    command: Acting<BrandRef> & {
      readonly input: { readonly name: string; readonly notes?: string | null | undefined };
      readonly questionIds?: readonly string[] | undefined;
    },
  ): Promise<Result<TopicSummary, AppError>>;
  getTopic(ref: TopicRef): Promise<Result<TopicDetails, AppError>>;
  updateTopic(
    command: Acting<TopicRef> & { readonly input: TopicFieldsInput },
  ): Promise<Result<TopicSummary, AppError>>;
  /** Moves questions (from any topic or none) to this one: how groups are merged. */
  assignQuestions(
    command: Acting<TopicRef> & { readonly questionIds: readonly string[] },
  ): Promise<Result<TopicSummary & { readonly assigned: number }, AppError>>;
  dismissTopic(command: Acting<TopicRef>): Promise<Result<TopicSummary, AppError>>;
  reopenTopic(command: Acting<TopicRef>): Promise<Result<TopicSummary, AppError>>;
  listDocuments(
    query: BrandRef & ListQuery<GapDocumentStatus>,
  ): Promise<Result<Page<GapDocument>, AppError>>;
  /** Drafts a document for an open topic, citing questions assigned to it. */
  createDocument(
    command: Acting<BrandRef> & {
      readonly topicId: GapTopicId;
      readonly input: GapDocumentInput;
    },
  ): Promise<Result<GapDocument, AppError>>;
  getDocument(ref: DocumentRef): Promise<Result<DocumentDetails, AppError>>;
  updateDocument(
    command: Acting<DocumentRef> & { readonly input: GapDocumentInput },
  ): Promise<Result<GapDocument, AppError>>;
  /** Opens the `feedback.gap_document` approval and moves the draft and its topic to review. */
  submitDocument(command: Acting<DocumentRef>): Promise<Result<GapDocument, AppError>>;
  /** Decides the approval, adds the document to Brand Brain and resolves the topic, atomically. */
  approveDocument(
    command: Deciding & { readonly comment?: string | undefined },
  ): Promise<Result<GapDocument, AppError>>;
  requestChanges(
    command: Deciding & { readonly comment: string },
  ): Promise<Result<GapDocument, AppError>>;
  discardDocument(command: Acting<DocumentRef>): Promise<Result<GapDocument, AppError>>;
}

const notFound = (what: string) => new AppError('NOT_FOUND', `${what} not found`);

/** Thrown inside a unit of work to roll it back; turned back into the refusal outside it. */
class Refusal extends Error {
  readonly error: AppError;
  constructor(error: AppError) {
    super(error.message);
    this.error = error;
  }
}

function invalidLimit(limit: number): AppError | undefined {
  return Number.isInteger(limit) && limit >= 1 && limit <= MAX_LIST_LIMIT
    ? undefined
    : new AppError('VALIDATION_FAILED', 'Invalid page size', { details: { field: 'limit' } });
}

function page<T>(items: readonly T[], limit: number, idOf: (item: T) => string): Page<T> {
  const last = items.at(-1);
  return items.length === limit && last !== undefined
    ? { items, nextBefore: idOf(last) }
    : { items };
}

const topicIds = (topic: GapTopic): JsonObject => ({ topicId: topic.id, brandId: topic.brandId });
const documentIds = (document: GapDocument): JsonObject => ({
  gapDocumentId: document.id,
  topicId: document.topicId,
  brandId: document.brandId,
});

const DOCUMENT_AUDIT: Readonly<Record<DocumentCommand['action'], string>> = {
  submit: 'feedback.gap_document_submitted',
  approve: 'feedback.gap_document_approved',
  request_changes: 'feedback.gap_document_changes_requested',
  discard: 'feedback.gap_document_discarded',
};

/** What each draft step does to its topic. */
const TOPIC_EVENT: Readonly<Record<'submit' | 'request_changes' | 'discard', TopicEvent>> = {
  submit: { event: 'draft_submitted' },
  request_changes: { event: 'draft_returned' },
  discard: { event: 'draft_discarded' },
};

/** The approval note: the decision's comment, when there is one. */
const noteOf = (comment: string | null): string | undefined => comment ?? undefined;

function uniqueIds(ids: readonly string[]): QuestionId[] {
  return [...new Set(ids)].sort() as QuestionId[];
}

export function createFeedbackService(deps: FeedbackServiceDependencies): FeedbackService {
  const scopeOf = (ref: BrandRef, userId?: UserId): FeedbackScope => ({
    tenantId: ref.tenantId,
    ...(userId !== undefined && { userId }),
  });

  /**
   * One unit of work whose refusals roll back: a step that fails after an earlier write (an
   * approval decided, a document added) leaves nothing behind.
   */
  async function atomically<T>(
    scope: FeedbackScope,
    work: (tx: FeedbackTransaction) => Promise<Result<T, AppError>>,
  ): Promise<Result<T, AppError>> {
    try {
      return await deps.uow.run(scope, async (tx) => {
        const result = await work(tx);
        if (!result.ok) throw new Refusal(result.error);
        return result;
      });
    } catch (error) {
      if (error instanceof Refusal) return err(error.error);
      throw error;
    }
  }

  async function brandMissing(ref: BrandRef): Promise<boolean> {
    return !(await deps.brands.brandExists(ref));
  }

  async function summary(tx: FeedbackTransaction, topic: GapTopic): Promise<TopicSummary> {
    const counts = await tx.questions.countByTopic(topic.brandId, [topic.id]);
    return { topic, questionCount: counts.get(topic.id) ?? 0 };
  }

  /** Every id must be one of the brand's questions; the rows come back locked. */
  async function questionsOf(
    tx: FeedbackTransaction,
    ref: BrandRef,
    ids: readonly QuestionId[],
  ): Promise<Result<Question[], AppError>> {
    const found = await tx.questions.findMany(ref.brandId, ids, { forUpdate: true });
    if (found.length !== ids.length) return err(notFound('Question'));
    return ok(found);
  }

  /** Cited questions must be assigned to the draft's topic: the draft answers that gap. */
  async function checkSources(
    tx: FeedbackTransaction,
    document: GapDocument,
  ): Promise<Result<void, AppError>> {
    const sources = await tx.questions.findMany(document.brandId, document.sourceQuestionIds);
    const outside = sources.filter((question) => question.topicId !== document.topicId);
    if (sources.length !== document.sourceQuestionIds.length || outside.length > 0) {
      return err(
        new AppError('VALIDATION_FAILED', 'Cited questions must belong to the gap topic', {
          details: { field: 'sourceQuestionIds', reason: 'not_in_topic' },
        }),
      );
    }
    return ok(undefined);
  }

  async function assignTo(
    tx: FeedbackTransaction,
    topic: GapTopic,
    ids: readonly string[],
    actor: Actor,
    now: Date,
  ): Promise<Result<number, AppError>> {
    const unique = uniqueIds(ids);
    if (unique.length < 1 || unique.length > MAX_ASSIGN_QUESTIONS) {
      return err(
        new AppError(
          'VALIDATION_FAILED',
          `Assign 1–${String(MAX_ASSIGN_QUESTIONS)} questions at a time`,
          { details: { field: 'questionIds' } },
        ),
      );
    }
    const assignable = checkAssignable(topic);
    if (!assignable.ok) return assignable;
    const found = await questionsOf(tx, topic, unique);
    if (!found.ok) return found;
    const moved = found.value.filter(
      (question) => question.topicId !== null && question.topicId !== topic.id,
    ).length;
    const assigned = await tx.questions.assign(topic.brandId, unique, topic.id);
    expectOk(
      await tx.effects.audit({
        occurredAt: now,
        actor,
        action: 'feedback.questions_assigned',
        target: { type: 'gap_topic', id: topic.id },
        metadata: { ...topicIds(topic), questions: unique.length, movedFromOtherTopics: moved },
      }),
    );
    return ok(assigned);
  }

  /** A person's call on a topic (dismiss or reopen), audited. */
  function moveTopic(command: Acting<TopicRef>, event: TopicEvent, action: string) {
    return atomically(scopeOf(command), async (tx): Promise<Result<TopicSummary, AppError>> => {
      const topic = await tx.topics.findForUpdate(command.brandId, command.topicId);
      if (!topic) return err(notFound('Gap topic'));
      const now = deps.clock.now();
      const moved = moveGapTopic(topic, event, now);
      if (!moved.ok) return moved;
      const stored = await tx.topics.update(moved.value);
      expectOk(
        await tx.effects.audit({
          occurredAt: now,
          actor: command.actor,
          action,
          target: { type: 'gap_topic', id: topic.id },
          metadata: { ...topicIds(topic), from: topic.status, to: stored.status },
        }),
      );
      return ok(await summary(tx, stored));
    });
  }

  /** Writes a draft step and its topic's step, with the audit record, in the caller's transaction. */
  async function persistStep(
    tx: FeedbackTransaction,
    before: { readonly document: GapDocument; readonly topic: GapTopic },
    after: { readonly document: GapDocument; readonly topic: GapTopic },
    action: DocumentCommand['action'],
    actor: Actor,
    now: Date,
  ): Promise<GapDocument> {
    const stored = await tx.documents.update(after.document);
    await tx.topics.update(after.topic);
    expectOk(
      await tx.effects.audit({
        occurredAt: now,
        actor,
        action: DOCUMENT_AUDIT[action],
        target: { type: 'gap_document', id: stored.id },
        metadata: {
          ...documentIds(stored),
          from: before.document.status,
          to: stored.status,
          topicFrom: before.topic.status,
          topicTo: after.topic.status,
          ...(stored.review !== null &&
            action !== 'discard' && {
              approvalId: stored.review.approvalId,
            }),
          ...(action === 'approve' &&
            stored.brandDocumentId !== null && { brandDocumentId: stored.brandDocumentId }),
        },
      }),
    );
    return stored;
  }

  /** The draft and its topic, both locked. */
  async function lockedDraft(
    tx: FeedbackTransaction,
    ref: DocumentRef,
  ): Promise<Result<{ readonly document: GapDocument; readonly topic: GapTopic }, AppError>> {
    const document = await tx.documents.findForUpdate(ref.brandId, ref.documentId);
    if (!document) return err(notFound('Gap document'));
    const topic = await tx.topics.findForUpdate(ref.brandId, document.topicId);
    /* v8 ignore next 3 -- the foreign key keeps every draft's topic. */
    if (!topic) {
      throw new Error(`Gap document ${document.id} has no topic`);
    }
    return ok({ document, topic });
  }

  /** A step that only the draft and its topic take part in (discard). */
  function simpleStep(command: Acting<DocumentRef>, action: 'discard') {
    return atomically(scopeOf(command), async (tx): Promise<Result<GapDocument, AppError>> => {
      const locked = await lockedDraft(tx, command);
      if (!locked.ok) return locked;
      const now = deps.clock.now();
      const document = transitionGapDocument(locked.value.document, { action }, now);
      if (!document.ok) return document;
      // A draft being written means its topic is drafting: a refusal here is a bug.
      const topic = expectOk(moveGapTopic(locked.value.topic, TOPIC_EVENT[action], now));
      return ok(
        await persistStep(
          tx,
          locked.value,
          { document: document.value, topic },
          action,
          command.actor,
          now,
        ),
      );
    });
  }

  return {
    async recordQuestion(command) {
      const now = deps.clock.now();
      const prepared = prepareQuestion(command.input, {
        id: deps.ids.next<'QuestionId'>(),
        tenantId: command.tenantId,
        brandId: command.brandId,
        recordedBy: command.actor,
        now,
      });
      if (!prepared.ok) return prepared;
      if (await brandMissing(command)) return err(notFound('Brand'));
      const question = prepared.value;
      return atomically(scopeOf(command), async (tx) => {
        await tx.questions.insert(question);
        // Ids and counts only: the words stay in the feedback schema.
        const metadata = {
          questionId: question.id,
          brandId: question.brandId,
          channel: question.channel,
          redactedItems: question.redactedItems,
        };
        expectOk(
          await tx.effects.audit({
            occurredAt: now,
            actor: command.actor,
            action: 'feedback.question_recorded',
            target: { type: 'unanswered_question', id: question.id },
            metadata,
          }),
        );
        expectOk(
          await tx.effects.publish({
            aggregateType: 'unanswered_question',
            aggregateId: question.id,
            eventType: 'feedback.question_recorded',
            payload: { questionId: question.id, brandId: question.brandId },
            occurredAt: now,
          }),
        );
        return ok(question);
      });
    },

    async weeklyGroups(query) {
      const week = bangkokWeek(query.week ?? bangkokDate(deps.clock.now()));
      if (!week.ok) return week;
      const [missing, data] = await Promise.all([
        brandMissing(query),
        deps.uow.run(scopeOf(query), async (tx) => {
          const asked = await tx.questions.askedBetween(
            query.brandId,
            week.value.from,
            week.value.to,
            MAX_GROUPED_QUESTIONS + 1,
          );
          const grouped = asked.slice(0, MAX_GROUPED_QUESTIONS);
          const groups = groupQuestions(grouped);
          const referenced = [...new Set(groups.flatMap((group) => group.topicIds))];
          const topics = await tx.topics.findMany(query.brandId, referenced);
          return { asked, grouped, groups, topics };
        }),
      ]);
      if (missing) return err(notFound('Brand'));
      return ok({
        week: week.value,
        total: data.grouped.length,
        truncated: data.asked.length > MAX_GROUPED_QUESTIONS,
        groups: data.groups,
        topics: data.topics,
      });
    },

    async listTopics(query) {
      const invalid = invalidLimit(query.limit);
      if (invalid) return err(invalid);
      const [missing, items] = await Promise.all([
        brandMissing(query),
        deps.uow.run(scopeOf(query), async (tx) => {
          const topics = await tx.topics.list(query.brandId, query);
          const counts = await tx.questions.countByTopic(
            query.brandId,
            topics.map((topic) => topic.id),
          );
          return topics.map((topic) => ({ topic, questionCount: counts.get(topic.id) ?? 0 }));
        }),
      ]);
      if (missing) return err(notFound('Brand'));
      return ok(page(items, query.limit, (item) => item.topic.id));
    },

    async createTopic(command) {
      const now = deps.clock.now();
      const created = createGapTopic(command.input, {
        id: deps.ids.next<'GapTopicId'>(),
        tenantId: command.tenantId,
        brandId: command.brandId,
        createdBy: command.actor,
        now,
      });
      if (!created.ok) return created;
      if (await brandMissing(command)) return err(notFound('Brand'));
      const topic = created.value;
      return atomically(scopeOf(command), async (tx): Promise<Result<TopicSummary, AppError>> => {
        if (!(await tx.topics.insert(topic))) return err(nameTaken());
        expectOk(
          await tx.effects.audit({
            occurredAt: now,
            actor: command.actor,
            action: 'feedback.topic_created',
            target: { type: 'gap_topic', id: topic.id },
            metadata: topicIds(topic),
          }),
        );
        if (command.questionIds !== undefined && command.questionIds.length > 0) {
          const assigned = await assignTo(tx, topic, command.questionIds, command.actor, now);
          if (!assigned.ok) return assigned;
        }
        return ok(await summary(tx, topic));
      });
    },

    getTopic: (ref) =>
      deps.uow.run(scopeOf(ref), async (tx): Promise<Result<TopicDetails, AppError>> => {
        const topic = await tx.topics.find(ref.brandId, ref.topicId);
        if (!topic) return err(notFound('Gap topic'));
        const [counted, questions, documents] = await Promise.all([
          summary(tx, topic),
          tx.questions.ofTopic(ref.brandId, ref.topicId, MAX_TOPIC_QUESTIONS_SHOWN),
          tx.documents.list(ref.brandId, { topicId: ref.topicId, limit: MAX_LIST_LIMIT }),
        ]);
        return ok({ ...counted, questions, documents });
      }),

    updateTopic: (command) =>
      atomically(scopeOf(command), async (tx): Promise<Result<TopicSummary, AppError>> => {
        const topic = await tx.topics.findForUpdate(command.brandId, command.topicId);
        if (!topic) return err(notFound('Gap topic'));
        const now = deps.clock.now();
        const edited = editGapTopic(topic, command.input, now);
        if (!edited.ok) return edited;
        if (edited.value.name.toLowerCase() !== topic.name.toLowerCase()) {
          const clash = await tx.topics.findByName(command.brandId, edited.value.name);
          if (clash) return err(nameTaken());
        }
        const fields = (['name', 'notes'] as const).filter(
          (field) => edited.value[field] !== topic[field],
        );
        if (fields.length === 0) return ok(await summary(tx, topic));
        const stored = await tx.topics.update(edited.value);
        expectOk(
          await tx.effects.audit({
            occurredAt: now,
            actor: command.actor,
            action: 'feedback.topic_updated',
            target: { type: 'gap_topic', id: topic.id },
            metadata: { ...topicIds(topic), fields },
          }),
        );
        return ok(await summary(tx, stored));
      }),

    assignQuestions: (command) =>
      atomically(
        scopeOf(command),
        async (tx): Promise<Result<TopicSummary & { readonly assigned: number }, AppError>> => {
          const topic = await tx.topics.findForUpdate(command.brandId, command.topicId);
          if (!topic) return err(notFound('Gap topic'));
          const assigned = await assignTo(
            tx,
            topic,
            command.questionIds,
            command.actor,
            deps.clock.now(),
          );
          if (!assigned.ok) return assigned;
          return ok({ ...(await summary(tx, topic)), assigned: assigned.value });
        },
      ),

    dismissTopic: (command) =>
      moveTopic(command, { event: 'dismissed' }, 'feedback.topic_dismissed'),

    reopenTopic: (command) => moveTopic(command, { event: 'reopened' }, 'feedback.topic_reopened'),

    async listDocuments(query) {
      const invalid = invalidLimit(query.limit);
      if (invalid) return err(invalid);
      const [missing, items] = await Promise.all([
        brandMissing(query),
        deps.uow.run(scopeOf(query), (tx) => tx.documents.list(query.brandId, query)),
      ]);
      if (missing) return err(notFound('Brand'));
      return ok(page(items, query.limit, (item) => item.id));
    },

    async createDocument(command) {
      const now = deps.clock.now();
      const created = createGapDocument(command.input, {
        id: deps.ids.next<'GapDocumentId'>(),
        tenantId: command.tenantId,
        brandId: command.brandId,
        topicId: command.topicId,
        createdBy: command.actor,
        now,
      });
      if (!created.ok) return created;
      const document = created.value;
      return atomically(scopeOf(command), async (tx): Promise<Result<GapDocument, AppError>> => {
        const topic = await tx.topics.findForUpdate(command.brandId, command.topicId);
        if (!topic) return err(notFound('Gap topic'));
        // Only an open topic takes a new draft: one draft is worked on per topic at a time.
        const drafting = moveGapTopic(topic, { event: 'draft_started' }, now);
        if (!drafting.ok) return drafting;
        const sources = await checkSources(tx, document);
        if (!sources.ok) return sources;
        await tx.documents.insert(document);
        await tx.topics.update(drafting.value);
        expectOk(
          await tx.effects.audit({
            occurredAt: now,
            actor: command.actor,
            action: 'feedback.gap_document_drafted',
            target: { type: 'gap_document', id: document.id },
            metadata: {
              ...documentIds(document),
              kind: document.kind,
              sources: document.sourceQuestionIds.length,
              topicFrom: topic.status,
              topicTo: drafting.value.status,
            },
          }),
        );
        return ok(document);
      });
    },

    getDocument: (ref) =>
      deps.uow.run(scopeOf(ref), async (tx): Promise<Result<DocumentDetails, AppError>> => {
        const document = await tx.documents.find(ref.brandId, ref.documentId);
        if (!document) return err(notFound('Gap document'));
        const [topic, sources] = await Promise.all([
          tx.topics.find(ref.brandId, document.topicId),
          tx.questions.findMany(ref.brandId, document.sourceQuestionIds),
        ]);
        /* v8 ignore next 3 -- the foreign key keeps every draft's topic. */
        if (!topic) {
          throw new Error(`Gap document ${document.id} has no topic`);
        }
        return ok({ document, topic, sources });
      }),

    updateDocument: (command) =>
      atomically(scopeOf(command), async (tx): Promise<Result<GapDocument, AppError>> => {
        const document = await tx.documents.findForUpdate(command.brandId, command.documentId);
        if (!document) return err(notFound('Gap document'));
        const now = deps.clock.now();
        const edited = editGapDocument(document, command.input, now);
        if (!edited.ok) return edited;
        const fields = (['title', 'kind', 'body', 'sourceQuestionIds'] as const).filter(
          (field) => JSON.stringify(edited.value[field]) !== JSON.stringify(document[field]),
        );
        if (fields.length === 0) return ok(document);
        if (fields.includes('sourceQuestionIds')) {
          const sources = await checkSources(tx, edited.value);
          if (!sources.ok) return sources;
        }
        const stored = await tx.documents.update(edited.value);
        expectOk(
          await tx.effects.audit({
            occurredAt: now,
            actor: command.actor,
            action: 'feedback.gap_document_updated',
            target: { type: 'gap_document', id: document.id },
            metadata: { ...documentIds(document), fields },
          }),
        );
        return ok(stored);
      }),

    submitDocument: (command) =>
      atomically(scopeOf(command), async (tx): Promise<Result<GapDocument, AppError>> => {
        const locked = await lockedDraft(tx, command);
        if (!locked.ok) return locked;
        const { document, topic } = locked.value;
        const allowed = checkDocumentAction(document, 'submit');
        if (!allowed.ok) return allowed;
        // Questions may have moved to another topic since the draft cited them.
        const sources = await checkSources(tx, document);
        if (!sources.ok) return sources;
        const now = deps.clock.now();
        const approvalId = deps.ids.next<'ApprovalId'>();
        const submitted = expectOk(
          transitionGapDocument(document, { action: 'submit', approvalId, by: command.actor }, now),
        );
        // A draft being written means its topic is drafting: a refusal here is a bug.
        const inReview = expectOk(moveGapTopic(topic, TOPIC_EVENT.submit, now));
        // Opened before the draft points at it (foreign key).
        await tx.reviews.open({
          approvalId,
          document: submitted,
          requestedBy: command.actor,
          summary: {
            ...documentIds(document),
            title: document.title,
            kind: document.kind,
            topic: topic.name,
            sources: document.sourceQuestionIds.length,
          },
        });
        const stored = await persistStep(
          tx,
          locked.value,
          { document: submitted, topic: inReview },
          'submit',
          command.actor,
          now,
        );
        expectOk(
          await tx.effects.publish({
            aggregateType: 'gap_document',
            aggregateId: stored.id,
            eventType: 'feedback.gap_document_submitted',
            payload: { ...documentIds(stored), approvalId },
            occurredAt: now,
          }),
        );
        return ok(stored);
      }),

    approveDocument: (command) => {
      const actor: Actor = { type: 'user', id: command.userId };
      return atomically(
        scopeOf(command, command.userId),
        async (tx): Promise<Result<GapDocument, AppError>> => {
          const comment = checkDecisionComment(command.comment, false);
          if (!comment.ok) return comment;
          const locked = await lockedDraft(tx, command);
          if (!locked.ok) return locked;
          const { document, topic } = locked.value;
          const allowed = checkDocumentAction(document, 'approve');
          if (!allowed.ok) return allowed;
          /* v8 ignore next 3 -- in_review always has a review (domain rule and CHECK). */
          if (document.review === null) {
            throw new Error(`Gap document ${document.id} is in review without an approval`);
          }
          const now = deps.clock.now();
          await tx.reviews.decide({
            approvalId: document.review.approvalId,
            decision: 'approve',
            by: command.userId,
            note: noteOf(comment.value),
          });
          // The approval lets it in: Brand Brain adds it with its own rules, audit and outbox
          // (the worker embeds it), in this transaction.
          const added = await tx.knowledge.addDocument({
            brandId: document.brandId,
            actor,
            kind: document.kind,
            title: document.title,
            text: document.body,
          });
          if (!added.ok) return added;
          // Status and comment were checked above, and a draft in review has its topic in review.
          const approved = expectOk(
            transitionGapDocument(
              document,
              {
                action: 'approve',
                by: command.userId,
                comment: noteOf(comment.value),
                brandDocumentId: added.value.documentId,
              },
              now,
            ),
          );
          const resolved = expectOk(
            moveGapTopic(topic, { event: 'resolved', documentId: added.value.documentId }, now),
          );
          const stored = await persistStep(
            tx,
            locked.value,
            { document: approved, topic: resolved },
            'approve',
            actor,
            now,
          );
          expectOk(
            await tx.effects.publish({
              aggregateType: 'gap_document',
              aggregateId: stored.id,
              eventType: 'feedback.gap_document_approved',
              payload: {
                ...documentIds(stored),
                approvalId: document.review.approvalId,
                brandDocumentId: added.value.documentId,
              },
              occurredAt: now,
            }),
          );
          return ok(stored);
        },
      );
    },

    requestChanges: (command) => {
      const actor: Actor = { type: 'user', id: command.userId };
      return atomically(
        scopeOf(command, command.userId),
        async (tx): Promise<Result<GapDocument, AppError>> => {
          const comment = checkDecisionComment(command.comment, true);
          if (!comment.ok) return comment;
          const locked = await lockedDraft(tx, command);
          if (!locked.ok) return locked;
          const { document, topic } = locked.value;
          const now = deps.clock.now();
          const returned = transitionGapDocument(
            document,
            { action: 'request_changes', by: command.userId, comment: command.comment },
            now,
          );
          if (!returned.ok) return returned;
          /* v8 ignore next 3 -- in_review always has a review (domain rule and CHECK). */
          if (document.review === null) {
            throw new Error(`Gap document ${document.id} is in review without an approval`);
          }
          const drafting = expectOk(moveGapTopic(topic, TOPIC_EVENT.request_changes, now));
          await tx.reviews.decide({
            approvalId: document.review.approvalId,
            decision: 'reject',
            by: command.userId,
            note: noteOf(comment.value),
          });
          return ok(
            await persistStep(
              tx,
              locked.value,
              { document: returned.value, topic: drafting },
              'request_changes',
              actor,
              now,
            ),
          );
        },
      );
    },

    discardDocument: (command) => simpleStep(command, 'discard'),
  };
}

function nameTaken(): AppError {
  return new AppError('CONFLICT', 'The brand already has a gap topic with this name', {
    details: { reason: 'name_taken' },
  });
}
