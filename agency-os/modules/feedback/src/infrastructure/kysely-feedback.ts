import {
  createApprovalsService,
  createScopedApprovalsUnitOfWork,
  type ApprovalId,
  type ApprovalScope,
} from '@agency-os/approvals';
import { appendAuditEvent } from '@agency-os/audit';
import {
  withAccessScope,
  type Database,
  type FeedbackGapDocuments,
  type FeedbackGapTopics,
  type FeedbackQuestions,
  type ScopedTransaction,
} from '@agency-os/db';
import {
  expectOk,
  type Clock,
  type IdGenerator,
  type TenantId,
  type UserId,
} from '@agency-os/kernel';
import { enqueueOutboxEvent } from '@agency-os/outbox';
import { sql, type Selectable } from 'kysely';
import type {
  DocumentStore,
  FeedbackScope,
  FeedbackTransaction,
  FeedbackUnitOfWork,
  KnowledgeBase,
  QuestionStore,
  ReviewGate,
  TopicStore,
} from '../application/ports.js';
import {
  GAP_DOCUMENT_KINDS,
  GAP_DOCUMENT_REVIEW_KIND,
  GAP_DOCUMENT_STATUSES,
  type GapDocument,
  type GapDocumentId,
} from '../domain/gap-document.js';
import {
  QUESTION_CHANNELS,
  type Actor,
  type ActorType,
  type BrandId,
  type GapTopicId,
  type Question,
  type QuestionId,
} from '../domain/question.js';
import { TOPIC_STATUSES, type GapTopic } from '../domain/topic.js';

const ACTOR_TYPES: readonly ActorType[] = ['user', 'agent', 'system'];

/** The database constrains these values with CHECKs; a mismatch is a bug, so it throws. */
function narrow<T extends string>(allowed: readonly T[], value: unknown, what: string): T {
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
    throw new Error(`Unexpected ${what} value from database`);
  }
  return value as T;
}

const actor = (type: string, id: string): Actor => ({
  type: narrow(ACTOR_TYPES, type, 'actor type'),
  id,
});

const QUESTION_COLUMNS = [
  'id',
  'tenant_id',
  'brand_id',
  'channel',
  'text',
  'context',
  'redacted_items',
  'occurred_at',
  'topic_id',
  'recorded_by_type',
  'recorded_by_id',
  'created_at',
] as const;

type QuestionRow = Pick<Selectable<FeedbackQuestions>, (typeof QUESTION_COLUMNS)[number]>;

export function toQuestion(row: QuestionRow): Question {
  return {
    id: row.id as QuestionId,
    tenantId: row.tenant_id as TenantId,
    brandId: row.brand_id as BrandId,
    channel: narrow(QUESTION_CHANNELS, row.channel, 'channel'),
    text: row.text,
    context: row.context,
    // bigint arrives as a string; the CHECK keeps it within 0–1,000.
    redactedItems: Number(row.redacted_items),
    occurredAt: row.occurred_at,
    topicId: row.topic_id as GapTopicId | null,
    recordedBy: actor(row.recorded_by_type, row.recorded_by_id),
    createdAt: row.created_at,
  };
}

function questionStore(trx: ScopedTransaction, tenantId: TenantId): QuestionStore {
  const scoped = (brandId: BrandId) =>
    trx
      .selectFrom('feedback.questions')
      .select(QUESTION_COLUMNS)
      .where('tenant_id', '=', tenantId)
      .where('brand_id', '=', brandId);

  return {
    async insert(question) {
      await trx
        .insertInto('feedback.questions')
        .values({
          id: question.id,
          tenant_id: question.tenantId,
          brand_id: question.brandId,
          channel: question.channel,
          text: question.text,
          context: question.context,
          redacted_items: question.redactedItems,
          occurred_at: question.occurredAt,
          topic_id: question.topicId,
          recorded_by_type: question.recordedBy.type,
          recorded_by_id: question.recordedBy.id,
          created_at: question.createdAt,
          updated_at: question.createdAt,
        })
        .execute();
    },

    async askedBetween(brandId, from, to, limit) {
      const rows = await scoped(brandId)
        .where('occurred_at', '>=', from)
        .where('occurred_at', '<', to)
        .orderBy('occurred_at')
        .orderBy('id')
        .limit(limit)
        .execute();
      return rows.map(toQuestion);
    },

    async findMany(brandId, ids, options) {
      if (ids.length === 0) return [];
      let select = scoped(brandId).where('id', 'in', ids).orderBy('occurred_at').orderBy('id');
      if (options?.forUpdate === true) select = select.forUpdate();
      return (await select.execute()).map(toQuestion);
    },

    async assign(brandId, ids, topicId) {
      const result = await trx
        .updateTable('feedback.questions')
        .set({ topic_id: topicId })
        .where('tenant_id', '=', tenantId)
        .where('brand_id', '=', brandId)
        .where('id', 'in', ids)
        .executeTakeFirst();
      return Number(result.numUpdatedRows);
    },

    async ofTopic(brandId, topicId, limit) {
      const rows = await scoped(brandId)
        .where('topic_id', '=', topicId)
        .orderBy('occurred_at', 'desc')
        .orderBy('id', 'desc')
        .limit(limit)
        .execute();
      return rows.map(toQuestion);
    },

    async countByTopic(brandId, topicIds) {
      if (topicIds.length === 0) return new Map();
      const rows = await trx
        .selectFrom('feedback.questions')
        .select(['topic_id', sql<number>`count(*)::int`.as('count')])
        .where('tenant_id', '=', tenantId)
        .where('brand_id', '=', brandId)
        .where('topic_id', 'in', topicIds)
        .groupBy('topic_id')
        .execute();
      /* v8 ignore next -- the WHERE keeps topic_id set; the column type is nullable. */
      return new Map(rows.map((row) => [row.topic_id ?? '', row.count]));
    },
  };
}

const TOPIC_COLUMNS = [
  'id',
  'tenant_id',
  'brand_id',
  'name',
  'notes',
  'status',
  'resolved_document_id',
  'resolved_at',
  'created_by_type',
  'created_by_id',
  'created_at',
  'updated_at',
] as const;

export function toTopic(row: Selectable<FeedbackGapTopics>): GapTopic {
  return {
    id: row.id as GapTopicId,
    tenantId: row.tenant_id as TenantId,
    brandId: row.brand_id as BrandId,
    name: row.name,
    notes: row.notes,
    status: narrow(TOPIC_STATUSES, row.status, 'topic status'),
    resolvedDocumentId: row.resolved_document_id,
    resolvedAt: row.resolved_at,
    createdBy: actor(row.created_by_type, row.created_by_id),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function topicStore(trx: ScopedTransaction, tenantId: TenantId): TopicStore {
  const scoped = (brandId: BrandId) =>
    trx
      .selectFrom('feedback.gap_topics')
      .select(TOPIC_COLUMNS)
      .where('tenant_id', '=', tenantId)
      .where('brand_id', '=', brandId);

  return {
    async insert(topic) {
      // A second topic of the same name (the unique index, ignoring case) inserts nothing.
      const result = await trx
        .insertInto('feedback.gap_topics')
        .values({
          id: topic.id,
          tenant_id: topic.tenantId,
          brand_id: topic.brandId,
          name: topic.name,
          notes: topic.notes,
          status: topic.status,
          resolved_document_id: topic.resolvedDocumentId,
          resolved_at: topic.resolvedAt,
          created_by_type: topic.createdBy.type,
          created_by_id: topic.createdBy.id,
          created_at: topic.createdAt,
          updated_at: topic.updatedAt,
        })
        .onConflict((conflict) => conflict.doNothing())
        .executeTakeFirst();
      return result.numInsertedOrUpdatedRows === 1n;
    },

    async find(brandId, id) {
      const row = await scoped(brandId).where('id', '=', id).executeTakeFirst();
      return row === undefined ? undefined : toTopic(row);
    },

    async findForUpdate(brandId, id) {
      const row = await scoped(brandId).where('id', '=', id).forUpdate().executeTakeFirst();
      return row === undefined ? undefined : toTopic(row);
    },

    async findMany(brandId, ids) {
      if (ids.length === 0) return [];
      const rows = await scoped(brandId).where('id', 'in', ids).orderBy('id').execute();
      return rows.map(toTopic);
    },

    async findByName(brandId, name) {
      const row = await scoped(brandId)
        .where(sql<string>`lower(name)`, '=', name.toLowerCase())
        .executeTakeFirst();
      return row === undefined ? undefined : toTopic(row);
    },

    async update(topic) {
      const row = await trx
        .updateTable('feedback.gap_topics')
        .set({
          name: topic.name,
          notes: topic.notes,
          status: topic.status,
          resolved_document_id: topic.resolvedDocumentId,
          resolved_at: topic.resolvedAt,
        })
        .where('tenant_id', '=', tenantId)
        .where('id', '=', topic.id)
        .returning(TOPIC_COLUMNS)
        .executeTakeFirstOrThrow();
      return toTopic(row);
    },

    async list(brandId, query) {
      let select = scoped(brandId);
      if (query.status !== undefined) select = select.where('status', '=', query.status);
      if (query.before !== undefined) select = select.where('id', '<', query.before);
      const rows = await select.orderBy('id', 'desc').limit(query.limit).execute();
      return rows.map(toTopic);
    },
  };
}

const DOCUMENT_COLUMNS = [
  'id',
  'tenant_id',
  'brand_id',
  'topic_id',
  'title',
  'kind',
  'body',
  'status',
  'review_approval_id',
  'submitted_at',
  'submitted_by_type',
  'submitted_by_id',
  'decision',
  'decided_by',
  'decided_at',
  'decision_comment',
  'brand_document_id',
  'created_by_type',
  'created_by_id',
  'created_at',
  'updated_at',
] as const;

type DocumentRow = Selectable<FeedbackGapDocuments>;

export function toGapDocument(row: DocumentRow, sources: readonly string[]): GapDocument {
  const review =
    row.review_approval_id !== null &&
    row.submitted_at !== null &&
    row.submitted_by_type !== null &&
    row.submitted_by_id !== null
      ? {
          approvalId: row.review_approval_id,
          submittedAt: row.submitted_at,
          submittedBy: actor(row.submitted_by_type, row.submitted_by_id),
        }
      : null;
  const decision =
    row.decision !== null && row.decided_by !== null && row.decided_at !== null
      ? {
          outcome: narrow(['approved', 'changes_requested'] as const, row.decision, 'decision'),
          by: row.decided_by as UserId,
          at: row.decided_at,
          comment: row.decision_comment,
        }
      : null;
  return {
    id: row.id as GapDocumentId,
    tenantId: row.tenant_id as TenantId,
    brandId: row.brand_id as BrandId,
    topicId: row.topic_id as GapTopicId,
    title: row.title,
    kind: narrow(GAP_DOCUMENT_KINDS, row.kind, 'document kind'),
    body: row.body,
    sourceQuestionIds: [...sources].sort() as QuestionId[],
    status: narrow(GAP_DOCUMENT_STATUSES, row.status, 'document status'),
    review,
    decision,
    brandDocumentId: row.brand_document_id,
    createdBy: actor(row.created_by_type, row.created_by_id),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mutableDocumentColumns(document: GapDocument) {
  return {
    title: document.title,
    kind: document.kind,
    body: document.body,
    status: document.status,
    review_approval_id: document.review?.approvalId ?? null,
    submitted_at: document.review?.submittedAt ?? null,
    submitted_by_type: document.review?.submittedBy.type ?? null,
    submitted_by_id: document.review?.submittedBy.id ?? null,
    decision: document.decision?.outcome ?? null,
    decided_by: document.decision?.by ?? null,
    decided_at: document.decision?.at ?? null,
    decision_comment: document.decision?.comment ?? null,
    brand_document_id: document.brandDocumentId,
  };
}

function documentStore(trx: ScopedTransaction, tenantId: TenantId): DocumentStore {
  const scoped = (brandId: BrandId) =>
    trx
      .selectFrom('feedback.gap_documents')
      .select(DOCUMENT_COLUMNS)
      .where('tenant_id', '=', tenantId)
      .where('brand_id', '=', brandId);

  /** Cited questions of the drafts, in one query for the whole page (no N+1). */
  async function sourcesOf(ids: readonly string[]) {
    if (ids.length === 0) return [];
    return trx
      .selectFrom('feedback.gap_document_sources')
      .select(['document_id', 'question_id'])
      .where('tenant_id', '=', tenantId)
      .where('document_id', 'in', ids)
      .execute();
  }

  const citedBy = (sources: readonly { document_id: string; question_id: string }[], id: string) =>
    sources.filter((source) => source.document_id === id).map((source) => source.question_id);

  async function withSources(rows: readonly DocumentRow[]): Promise<GapDocument[]> {
    const sources = await sourcesOf(rows.map((row) => row.id));
    return rows.map((row) => toGapDocument(row, citedBy(sources, row.id)));
  }

  async function insertSources(document: GapDocument): Promise<void> {
    await trx
      .insertInto('feedback.gap_document_sources')
      .values(
        document.sourceQuestionIds.map((questionId) => ({
          tenant_id: tenantId,
          document_id: document.id,
          question_id: questionId,
        })),
      )
      .execute();
  }

  async function findOne(brandId: BrandId, id: GapDocumentId, forUpdate: boolean) {
    let select = scoped(brandId).where('id', '=', id);
    if (forUpdate) select = select.forUpdate();
    const row = await select.executeTakeFirst();
    return row === undefined ? undefined : (await withSources([row]))[0];
  }

  return {
    async insert(document) {
      await trx
        .insertInto('feedback.gap_documents')
        .values({
          id: document.id,
          tenant_id: document.tenantId,
          brand_id: document.brandId,
          topic_id: document.topicId,
          ...mutableDocumentColumns(document),
          created_by_type: document.createdBy.type,
          created_by_id: document.createdBy.id,
          created_at: document.createdAt,
          updated_at: document.updatedAt,
        })
        .execute();
      await insertSources(document);
    },

    find: (brandId, id) => findOne(brandId, id, false),

    findForUpdate: (brandId, id) => findOne(brandId, id, true),

    async update(document) {
      const row = await trx
        .updateTable('feedback.gap_documents')
        .set(mutableDocumentColumns(document))
        .where('tenant_id', '=', tenantId)
        .where('id', '=', document.id)
        .returning(DOCUMENT_COLUMNS)
        .executeTakeFirstOrThrow();
      const stored = citedBy(await sourcesOf([document.id]), document.id).sort();
      if (JSON.stringify(stored) !== JSON.stringify(document.sourceQuestionIds)) {
        await trx
          .deleteFrom('feedback.gap_document_sources')
          .where('tenant_id', '=', tenantId)
          .where('document_id', '=', document.id)
          .execute();
        await insertSources(document);
      }
      return toGapDocument(row, document.sourceQuestionIds);
    },

    async list(brandId, query) {
      let select = scoped(brandId);
      if (query.status !== undefined) select = select.where('status', '=', query.status);
      if (query.topicId !== undefined) select = select.where('topic_id', '=', query.topicId);
      if (query.before !== undefined) select = select.where('id', '<', query.before);
      return withSources(await select.orderBy('id', 'desc').limit(query.limit).execute());
    },
  };
}

/**
 * Gap document reviews as `feedback.gap_document` approvals, through the approvals service bound
 * to the draft's own transaction. The kind is decided only here (the generic decision route
 * refuses it), so the draft and its approval can never disagree.
 */
function reviewGate(
  trx: ScopedTransaction,
  scope: ApprovalScope,
  ids: IdGenerator,
  clock: Clock,
): ReviewGate {
  const approvals = createApprovalsService({
    uow: createScopedApprovalsUnitOfWork(trx, scope, ids),
    ids,
    clock,
    moduleDecidedKinds: [GAP_DOCUMENT_REVIEW_KIND],
  });
  return {
    async open(request) {
      expectOk(
        await approvals.request({
          id: request.approvalId as ApprovalId,
          tenantId: scope.tenantId,
          kind: GAP_DOCUMENT_REVIEW_KIND,
          subject: { type: 'gap_document', id: request.document.id },
          requestedBy: request.requestedBy,
          payload: request.summary,
        }),
      );
    },

    async decide(decision) {
      expectOk(
        await approvals.decide({
          tenantId: scope.tenantId,
          approvalId: decision.approvalId as ApprovalId,
          kind: GAP_DOCUMENT_REVIEW_KIND,
          decision: decision.decision,
          decidedBy: decision.by,
          ...(decision.note !== undefined && { note: decision.note }),
        }),
      );
    },
  };
}

/** Binds Brand Brain to the feedback transaction; supplied by the composition root. */
export type KnowledgeBinding = (trx: ScopedTransaction, scope: FeedbackScope) => KnowledgeBase;

/** One transaction per unit of work: draft, topic, approval, brand document, audit and outbox. */
export function createKyselyFeedbackUnitOfWork(deps: {
  readonly db: Database;
  readonly ids: IdGenerator;
  readonly clock: Clock;
  readonly knowledgeIn: KnowledgeBinding;
}): FeedbackUnitOfWork {
  return {
    run: (scope, work) =>
      withAccessScope(deps.db, scope, (trx) => {
        const tx: FeedbackTransaction = {
          questions: questionStore(trx, scope.tenantId),
          topics: topicStore(trx, scope.tenantId),
          documents: documentStore(trx, scope.tenantId),
          reviews: reviewGate(trx, scope, deps.ids, deps.clock),
          knowledge: deps.knowledgeIn(trx, scope),
          effects: {
            audit: (event) =>
              appendAuditEvent(trx, { ...event, tenantId: scope.tenantId }, deps.ids),
            publish: (event) =>
              enqueueOutboxEvent(trx, { ...event, tenantId: scope.tenantId }, deps.ids),
          },
        };
        return work(tx);
      }),
  };
}
