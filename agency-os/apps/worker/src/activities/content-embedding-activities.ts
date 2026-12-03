import type { EmbedOutcome, ItemEmbeddingService, PendingOutcome } from '@agency-os/content';
import { parseId, type AppError, type Result, type TenantId } from '@agency-os/kernel';
import { ApplicationFailure } from '@temporalio/common';

export interface ContentItemInput {
  readonly tenantId: string;
  readonly itemId: string;
}

export interface EmbeddingTenantPageInput {
  readonly after?: string;
}

export interface EmbeddingTenantPage {
  readonly tenantIds: readonly string[];
  readonly next?: string;
}

/** `erased`: the item no longer exists, so there is nothing to embed or to mark failed. */
export type ItemEmbeddingStatus = EmbedOutcome | 'failed' | 'erased';

export interface ContentEmbeddingActivities {
  embedContentItem(input: ContentItemInput): Promise<ItemEmbeddingStatus>;
  failContentItemEmbedding(
    input: ContentItemInput & { readonly reason: string },
  ): Promise<ItemEmbeddingStatus>;
  listEmbeddingTenants(input: EmbeddingTenantPageInput): Promise<EmbeddingTenantPage>;
  embedPendingContentItems(input: { readonly tenantId: string }): Promise<PendingOutcome>;
}

/** Tenants listed per back-fill page. */
export const EMBEDDING_TENANT_PAGE = 200;

/** Errors a later attempt can fix on its own: provider outages, throttling, bad responses. */
const RETRYABLE: readonly AppError['code'][] = [
  'DEPENDENCY_UNAVAILABLE',
  'RATE_LIMITED',
  'MODEL_OUTPUT_INVALID',
];

/**
 * The failure type is the error code, so the workflow records why an item failed. No key, no
 * budget and bugs are non-retryable: the item is marked failed at once and the daily back-fill
 * tries it again later.
 */
function toFailure(error: AppError): ApplicationFailure {
  return RETRYABLE.includes(error.code)
    ? ApplicationFailure.retryable(error.message, error.code)
    : ApplicationFailure.nonRetryable(error.message, error.code);
}

function settle<T extends string>(result: Result<T, AppError>): T | 'erased' {
  if (result.ok) return result.value;
  if (result.error.code === 'NOT_FOUND') return 'erased';
  throw toFailure(result.error);
}

function tenantOf(value: string): TenantId {
  const parsed = parseId('TenantId', value);
  if (!parsed.ok) {
    throw ApplicationFailure.nonRetryable('Invalid content embedding input', 'VALIDATION_FAILED');
  }
  return parsed.value;
}

function refOf(input: ContentItemInput) {
  const itemId = parseId('ContentItemId', input.itemId);
  if (!itemId.ok) {
    throw ApplicationFailure.nonRetryable('Invalid content embedding input', 'VALIDATION_FAILED');
  }
  return { tenantId: tenantOf(input.tenantId), itemId: itemId.value };
}

/**
 * Embedding of published content items (ADR 0043): one item per `content.published` event, and
 * the daily back-fill, one tenant per activity, each inside the tenant's own scope.
 */
export function createContentEmbeddingActivities(deps: {
  readonly embeddings: ItemEmbeddingService;
  readonly tenants: {
    withPublishedItems(page: {
      readonly after?: TenantId;
      readonly limit: number;
    }): Promise<readonly TenantId[]>;
  };
  readonly batchSize: number;
}): ContentEmbeddingActivities {
  return {
    async embedContentItem(input) {
      return settle(await deps.embeddings.embedItem(refOf(input)));
    },
    async failContentItemEmbedding(input) {
      return settle(await deps.embeddings.failItem({ ...refOf(input), reason: input.reason }));
    },
    async listEmbeddingTenants(input) {
      const tenantIds = await deps.tenants.withPublishedItems({
        ...(input.after !== undefined && { after: tenantOf(input.after) }),
        limit: EMBEDDING_TENANT_PAGE,
      });
      const last = tenantIds.at(-1);
      return tenantIds.length >= EMBEDDING_TENANT_PAGE && last !== undefined
        ? { tenantIds: [...tenantIds], next: last }
        : { tenantIds: [...tenantIds] };
    },
    async embedPendingContentItems(input) {
      const result = await deps.embeddings.embedPending(tenantOf(input.tenantId), deps.batchSize);
      if (!result.ok) throw toFailure(result.error);
      return result.value;
    },
  };
}
