import type { AuditEventInput, RecordedAuditEvent } from '@agency-os/audit';
import type { AppError, JsonObject, Result, TenantId, UserId } from '@agency-os/kernel';
import type { OutboxEventId, OutboxEventInput } from '@agency-os/outbox';
import type {
  Actor,
  BrandId,
  ContentItem,
  ContentItemId,
  ContentStatus,
} from '../domain/content-item.js';
import type { GuardrailRules } from '../domain/guardrails.js';
import type { ContentMetrics, MetricsSummaryRow, SummaryWindow } from '../domain/metrics.js';

export interface BrandRef {
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
}

export interface ItemRef extends BrandRef {
  readonly itemId: ContentItemId;
}

export interface ItemListQuery {
  /** One status; without it every status except archived. */
  readonly status?: ContentStatus | undefined;
  readonly limit: number;
  /** Keyset: items created before this one (ids are time-ordered UUIDv7). */
  readonly before?: ContentItemId | undefined;
}

export interface RecordedMetrics extends ContentMetrics {
  readonly recordedAt: Date;
  readonly recordedBy: Actor;
}

/** Content items of the transaction's tenant (RLS); every method stays inside one brand. */
export interface ContentItemStore {
  insert(item: ContentItem): Promise<void>;
  find(brandId: BrandId, id: ContentItemId): Promise<ContentItem | undefined>;
  /** Locks the row for the rest of the transaction (SELECT … FOR UPDATE). */
  findForUpdate(brandId: BrandId, id: ContentItemId): Promise<ContentItem | undefined>;
  /** Returns the item as stored (the database stamps `updated_at`). */
  update(item: ContentItem): Promise<ContentItem>;
  /** Newest first. */
  list(brandId: BrandId, query: ItemListQuery): Promise<ContentItem[]>;
  /** Items (not archived) planned in [start, end), earliest first, at most `limit`. */
  plannedBetween(brandId: BrandId, window: SummaryWindow, limit: number): Promise<ContentItem[]>;
}

export interface MetricsStore {
  /** Inserts or replaces the item's recorded results. */
  record(
    brandId: BrandId,
    itemId: ContentItemId,
    metrics: ContentMetrics,
    by: Actor,
  ): Promise<RecordedMetrics>;
  find(brandId: BrandId, itemId: ContentItemId): Promise<RecordedMetrics | undefined>;
  /** Totals per format and channel over items published in the window. */
  summary(brandId: BrandId, window: SummaryWindow): Promise<MetricsSummaryRow[]>;
}

/**
 * The review gate (modules/approvals), inside the same transaction as the item: an item enters
 * review exactly when its approval request opens, and leaves it exactly when that is decided.
 */
export interface ReviewGate {
  open(request: {
    readonly approvalId: string;
    readonly item: ContentItem;
    readonly requestedBy: Actor;
    /** What the approvals queue shows: ids, labels and counts only. */
    readonly summary: JsonObject;
  }): Promise<Result<void, AppError>>;
  decide(decision: {
    readonly approvalId: string;
    readonly decision: 'approve' | 'reject';
    readonly by: UserId;
    readonly note?: string | undefined;
  }): Promise<Result<void, AppError>>;
}

/** Side effects that commit atomically with the item change. */
export interface ContentEffects {
  audit(event: Omit<AuditEventInput, 'tenantId'>): Promise<Result<RecordedAuditEvent, AppError>>;
  publish(event: Omit<OutboxEventInput, 'tenantId'>): Promise<Result<OutboxEventId, AppError>>;
}

export interface ContentTransaction {
  readonly items: ContentItemStore;
  readonly metrics: MetricsStore;
  readonly reviews: ReviewGate;
  readonly effects: ContentEffects;
}

export interface ContentScope {
  readonly tenantId: TenantId;
  readonly userId?: UserId;
}

/** Runs `work` in one database transaction under the tenant's RLS scope. */
export interface ContentUnitOfWork {
  run<T>(scope: ContentScope, work: (tx: ContentTransaction) => Promise<T>): Promise<T>;
}

/**
 * The brand as Brand Brain knows it, through its public API (no cross-module table reads):
 * whether the tenant has the brand, and the guardrails of its approved profile (null when no
 * profile is approved yet).
 */
export interface BrandSource {
  brandExists(ref: BrandRef): Promise<boolean>;
  approvedGuardrails(ref: BrandRef): Promise<GuardrailRules | null>;
}
