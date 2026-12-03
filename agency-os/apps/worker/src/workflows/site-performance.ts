// Temporal workflow code: runs in a deterministic sandbox. Import only from
// '@temporalio/workflow', '@temporalio/common' and types.
import { ActivityFailure, ApplicationFailure } from '@temporalio/common';
import { proxyActivities } from '@temporalio/workflow';
import type {
  SitePerformanceInput,
  SitePerformanceStatus,
  WebActivities,
} from '../activities/web-activities.js';

const { measureSitePerformance } = proxyActivities<WebActivities>({
  // One PageSpeed run (10–60 s) and, with a key, two short CrUX calls.
  startToCloseTimeout: '3 minutes',
  // Keyless PageSpeed shares a small quota: back off from 30 s up to 10 minutes (ADR 0044 §5).
  retry: {
    initialInterval: '30 seconds',
    backoffCoefficient: 2,
    maximumInterval: '10 minutes',
    maximumAttempts: 6,
  },
});

const { failSitePerformance } = proxyActivities<WebActivities>({
  startToCloseTimeout: '30 seconds',
  retry: { initialInterval: '1 second', maximumInterval: '1 minute', maximumAttempts: 10 },
});

/** The error code behind an activity failure, as a snake_case failure code for the run. */
function failureCode(error: ActivityFailure): string {
  const type = error.cause instanceof ApplicationFailure ? error.cause.type : undefined;
  return type === undefined || type === null || type === ''
    ? 'retries_exhausted'
    : `retries_exhausted_${type.toLowerCase()}`;
}

/**
 * Measures one requested run of the brand's current site (ADR 0044 §5). Transient provider
 * failures are retried with exponential backoff; when retries run out the run is marked failed
 * with the reason, so the Console shows it and a person can ask again.
 */
export async function sitePerformanceMeasurement(
  input: SitePerformanceInput,
): Promise<SitePerformanceStatus> {
  try {
    return await measureSitePerformance(input);
  } catch (error) {
    if (!(error instanceof ActivityFailure)) throw error;
    return failSitePerformance({ ...input, reason: failureCode(error) });
  }
}
