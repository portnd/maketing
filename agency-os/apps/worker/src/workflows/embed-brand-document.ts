// Temporal workflow code: runs in a deterministic sandbox. Import only from
// '@temporalio/workflow' and types.
import { ActivityFailure, ApplicationFailure, proxyActivities } from '@temporalio/workflow';
import type { BrandBrainActivities } from '../activities/brand-brain-activities.js';

export interface EmbedBrandDocumentInput {
  readonly tenantId: string;
  readonly documentId: string;
}

export type EmbedBrandDocumentOutcome = 'embedded' | 'failed' | 'erased';

const { embedBrandDocument } = proxyActivities<BrandBrainActivities>({
  // Several provider batches for the largest documents; each batch is a few seconds.
  startToCloseTimeout: '2 minutes',
  retry: {
    initialInterval: '2 seconds',
    backoffCoefficient: 2,
    maximumInterval: '5 minutes',
    maximumAttempts: 8,
  },
});

const { failBrandDocument } = proxyActivities<BrandBrainActivities>({
  startToCloseTimeout: '30 seconds',
  retry: { initialInterval: '1 second', maximumInterval: '1 minute', maximumAttempts: 10 },
});

/** The error code behind an activity failure, e.g. `BUDGET_EXCEEDED`. */
function failureType(error: ActivityFailure): string {
  const type = error.cause instanceof ApplicationFailure ? error.cause.type : undefined;
  return type === undefined || type === null || type === '' ? 'UNKNOWN' : type;
}

/**
 * Embeds a newly added Brand Brain document. Transient provider failures are retried with
 * backoff; a permanent failure, or retries running out, marks the document failed with the
 * reason, so it never stays pending forever. A document erased meanwhile ends the workflow.
 */
export async function brandDocumentEmbedding(
  input: EmbedBrandDocumentInput,
): Promise<EmbedBrandDocumentOutcome> {
  try {
    const status = await embedBrandDocument(input);
    return status === 'pending' ? 'failed' : status;
  } catch (error) {
    if (!(error instanceof ActivityFailure)) throw error;
    const status = await failBrandDocument({
      ...input,
      reason: `embedding_failed: ${failureType(error)}`,
    });
    return status === 'erased' ? 'erased' : 'failed';
  }
}
