// Temporal workflow code: runs in a deterministic sandbox. Import only from
// '@temporalio/workflow', '@temporalio/common' and types.
import { ActivityFailure, ApplicationFailure } from '@temporalio/common';
import { proxyActivities } from '@temporalio/workflow';
import type {
  ContentEmbeddingActivities,
  ContentItemInput,
  ItemEmbeddingStatus,
} from '../activities/content-embedding-activities.js';
import { forEachTenant, type GrowthRunOutcome } from './growth.js';

const { embedContentItem } = proxyActivities<ContentEmbeddingActivities>({
  // One short text per item: a single provider call.
  startToCloseTimeout: '1 minute',
  retry: {
    initialInterval: '2 seconds',
    backoffCoefficient: 2,
    maximumInterval: '5 minutes',
    maximumAttempts: 8,
  },
});

const { failContentItemEmbedding, listEmbeddingTenants } =
  proxyActivities<ContentEmbeddingActivities>({
    startToCloseTimeout: '30 seconds',
    retry: { initialInterval: '1 second', maximumInterval: '1 minute', maximumAttempts: 10 },
  });

const { embedPendingContentItems } = proxyActivities<ContentEmbeddingActivities>({
  // Up to a batch of items, one provider call each.
  startToCloseTimeout: '10 minutes',
  retry: {
    initialInterval: '30 seconds',
    backoffCoefficient: 2,
    maximumInterval: '10 minutes',
    maximumAttempts: 3,
  },
});

/** The error code behind an activity failure, e.g. `CONFIG_INVALID`. */
function failureType(error: ActivityFailure): string {
  const type = error.cause instanceof ApplicationFailure ? error.cause.type : undefined;
  return type === undefined || type === null || type === '' ? 'UNKNOWN' : type;
}

/**
 * Embeds a newly published content item (ADR 0043). Transient provider failures are retried with
 * backoff; a permanent failure (no key, no budget) or retries running out marks the item failed
 * with the reason: the job fails closed, and the daily back-fill tries again later.
 */
export async function contentItemEmbedding(input: ContentItemInput): Promise<ItemEmbeddingStatus> {
  try {
    return await embedContentItem(input);
  } catch (error) {
    if (!(error instanceof ActivityFailure)) throw error;
    return failContentItemEmbedding({
      ...input,
      reason: `embedding_failed: ${failureType(error)}`,
    });
  }
}

export interface EmbeddingBackfillOutcome extends GrowthRunOutcome {
  readonly embedded: number;
  /** Items marked failed (each is tried again by the next run). */
  readonly itemsFailed: number;
  /** Tenants whose run stopped early (no key, no budget, provider down). */
  readonly stopped: number;
}

/** Started daily by its schedule: embeds published items that have no vector yet. */
export async function contentEmbeddingBackfill(): Promise<EmbeddingBackfillOutcome> {
  let embedded = 0;
  let itemsFailed = 0;
  let stopped = 0;
  const outcome = await forEachTenant(listEmbeddingTenants, async (tenantId) => {
    const run = await embedPendingContentItems({ tenantId });
    embedded += run.embedded;
    itemsFailed += run.failed;
    if (run.stopped !== undefined) stopped += 1;
  });
  return { ...outcome, embedded, itemsFailed, stopped };
}
