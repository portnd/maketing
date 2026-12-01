// Temporal workflow code: runs in a deterministic sandbox. Import only from
// '@temporalio/workflow' and types.
import { ActivityFailure, ApplicationFailure, proxyActivities } from '@temporalio/workflow';
import type { ProfileExtractionActivities } from '../activities/profile-extraction-activities.js';

export interface ExtractBrandProfileInput {
  readonly tenantId: string;
  readonly extractionId: string;
}

export type ExtractBrandProfileOutcome = 'succeeded' | 'failed';

const { runProfileExtraction } = proxyActivities<ProfileExtractionActivities>({
  // One long reasoning call on up to 120k characters, plus two short transactions.
  startToCloseTimeout: '10 minutes',
  retry: {
    initialInterval: '10 seconds',
    backoffCoefficient: 2,
    maximumInterval: '10 minutes',
    // Each attempt can cost a model call; a handful covers an outage without running up spend.
    maximumAttempts: 5,
  },
});

const { failProfileExtraction } = proxyActivities<ProfileExtractionActivities>({
  startToCloseTimeout: '30 seconds',
  retry: { initialInterval: '1 second', maximumInterval: '1 minute', maximumAttempts: 10 },
});

/** The error code behind an activity failure, e.g. `BUDGET_EXCEEDED`. */
function failureType(error: ActivityFailure): string {
  const type = error.cause instanceof ApplicationFailure ? error.cause.type : undefined;
  return type === undefined || type === null || type === '' ? 'UNKNOWN' : type;
}

/**
 * Drafts a brand profile with the AI extractor. Transient provider failures are retried with
 * backoff; a permanent failure, or retries running out, fails the job with the reason, so it
 * never stays pending. The draft still needs a human approval.
 */
export async function brandProfileExtraction(
  input: ExtractBrandProfileInput,
): Promise<ExtractBrandProfileOutcome> {
  try {
    const status = await runProfileExtraction(input);
    return status === 'succeeded' ? 'succeeded' : 'failed';
  } catch (error) {
    if (!(error instanceof ActivityFailure)) throw error;
    await failProfileExtraction({ ...input, reason: `extraction_failed: ${failureType(error)}` });
    return 'failed';
  }
}
