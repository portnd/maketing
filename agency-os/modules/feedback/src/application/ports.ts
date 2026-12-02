import type { AuditEventInput, RecordedAuditEvent } from '@agency-os/audit';
import type { AppError, JsonObject, Result, TenantId, UserId } from '@agency-os/kernel';
import type { OutboxEventId, OutboxEventInput } from '@agency-os/outbox';
import type {
  GapDocument,
  GapDocumentId,
  GapDocumentKind,
  GapDocumentStatus,
} from '../domain/gap-document.js';
import type { Actor, BrandId, GapTopicId, Question, QuestionId } from '../domain/question.js';
import type { GapTopic, TopicStatus } from '../domain/topic.js';

export interface BrandRef {
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
}

export interface TopicRef extends BrandRef {
  readonly topicId: GapTopicId;
}

export interface DocumentRef extends BrandRef {
  readonly documentId: GapDocumentId;
}

/** Keyset paging over time-ordered UUIDv7 ids, newest first. */
export interface ListQuery<S> {
  /** One status; without it every status. */
  readonly status?: S | undefined;
  readonly limit: number;
  /** Rows created before this one. */
  readonly before?: string | undefined;
}

/** Questions of the transaction's tenant (RLS); every method stays inside one brand. */
export interface QuestionStore {
  insert(question: Question): Promise<void>;
  /** Questions asked in [from, to), earliest first, at most `limit`. */
  askedBetween(brandId: BrandId, from: Date, to: Date, limit: number): Promise<Question[]>;
  /** The brand's questions among `ids`, locked for the rest of the transaction when asked. */
  findMany(
    brandId: BrandId,
    ids: readonly QuestionId[],
    options?: { readonly forUpdate: boolean },
  ): Promise<Question[]>;
  /** Points the questions at the topic; returns how many rows changed. */
  assign(brandId: BrandId, ids: readonly QuestionId[], topicId: GapTopicId): Promise<number>;
  /** A topic's questions, most recently asked first, at most `limit`. */
  ofTopic(brandId: BrandId, topicId: GapTopicId, limit: number): Promise<Question[]>;
  /** Questions per topic, for the topics given (one query, no N+1). */
  countByTopic(brandId: BrandId, topicIds: readonly GapTopicId[]): Promise<Map<string, number>>;
}

export interface TopicStore {
  /** False when the brand already has a topic of that name (ignoring case). */
  insert(topic: GapTopic): Promise<boolean>;
  find(brandId: BrandId, id: GapTopicId): Promise<GapTopic | undefined>;
  /** Locks the row for the rest of the transaction (SELECT … FOR UPDATE). */
  findForUpdate(brandId: BrandId, id: GapTopicId): Promise<GapTopic | undefined>;
  findMany(brandId: BrandId, ids: readonly GapTopicId[]): Promise<GapTopic[]>;
  /** The brand's topic of that name, ignoring case. */
  findByName(brandId: BrandId, name: string): Promise<GapTopic | undefined>;
  /** Returns the topic as stored (the database stamps `updated_at`). */
  update(topic: GapTopic): Promise<GapTopic>;
  list(brandId: BrandId, query: ListQuery<TopicStatus>): Promise<GapTopic[]>;
}

export interface DocumentStore {
  /** Inserts the draft and its cited questions. */
  insert(document: GapDocument): Promise<void>;
  find(brandId: BrandId, id: GapDocumentId): Promise<GapDocument | undefined>;
  findForUpdate(brandId: BrandId, id: GapDocumentId): Promise<GapDocument | undefined>;
  /** Writes the draft and replaces its cited questions when they changed. */
  update(document: GapDocument): Promise<GapDocument>;
  list(
    brandId: BrandId,
    query: ListQuery<GapDocumentStatus> & { readonly topicId?: GapTopicId | undefined },
  ): Promise<GapDocument[]>;
}

/**
 * The review gate (modules/approvals), inside the same transaction as the draft: a draft enters
 * review exactly when its approval request opens, and leaves it exactly when that is decided.
 * Only this module opens and decides these requests, so a refusal is a bug: it throws, and the
 * whole transaction rolls back.
 */
export interface ReviewGate {
  open(request: {
    readonly approvalId: string;
    readonly document: GapDocument;
    readonly requestedBy: Actor;
    /** What the approvals queue shows: ids, labels and counts only. */
    readonly summary: JsonObject;
  }): Promise<void>;
  decide(decision: {
    readonly approvalId: string;
    readonly decision: 'approve' | 'reject';
    readonly by: UserId;
    readonly note?: string | undefined;
  }): Promise<void>;
}

/**
 * Brand Brain inside the same transaction, through its public service (bound in the composition
 * root, never a write to its tables): an approved draft becomes a brand document atomically with
 * its approval, or not at all.
 */
export interface KnowledgeBase {
  addDocument(document: {
    readonly brandId: BrandId;
    readonly actor: Actor;
    readonly kind: GapDocumentKind;
    readonly title: string;
    readonly text: string;
  }): Promise<Result<{ readonly documentId: string; readonly created: boolean }, AppError>>;
}

/** Side effects that commit atomically with the change. */
export interface FeedbackEffects {
  audit(event: Omit<AuditEventInput, 'tenantId'>): Promise<Result<RecordedAuditEvent, AppError>>;
  publish(event: Omit<OutboxEventInput, 'tenantId'>): Promise<Result<OutboxEventId, AppError>>;
}

export interface FeedbackTransaction {
  readonly questions: QuestionStore;
  readonly topics: TopicStore;
  readonly documents: DocumentStore;
  readonly reviews: ReviewGate;
  readonly knowledge: KnowledgeBase;
  readonly effects: FeedbackEffects;
}

export interface FeedbackScope {
  readonly tenantId: TenantId;
  readonly userId?: UserId;
}

/** Runs `work` in one database transaction under the tenant's RLS scope. */
export interface FeedbackUnitOfWork {
  run<T>(scope: FeedbackScope, work: (tx: FeedbackTransaction) => Promise<T>): Promise<T>;
}

/** Whether the tenant has the brand, through Brand Brain's public API. */
export interface BrandSource {
  brandExists(ref: BrandRef): Promise<boolean>;
}
