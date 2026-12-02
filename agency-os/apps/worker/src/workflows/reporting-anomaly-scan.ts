// Temporal workflow code: runs in a deterministic sandbox. Import only from '@temporalio/workflow',
// '@temporalio/common' and types.
import { ActivityFailure } from '@temporalio/common';
import { proxyActivities, workflowInfo } from '@temporalio/workflow';
import type { ReportingActivities } from '../activities/reporting-activities.js';

const { listAnomalyScanTenants } = proxyActivities<ReportingActivities>({
  startToCloseTimeout: '1 minute',
  retry: { initialInterval: '5 seconds', maximumInterval: '1 minute', maximumAttempts: 5 },
});

const { scanTenantAnomalies } = proxyActivities<ReportingActivities>({
  // A tenant is a few reads over 90 days and one short write.
  startToCloseTimeout: '5 minutes',
  retry: {
    initialInterval: '30 seconds',
    backoffCoefficient: 2,
    maximumInterval: '10 minutes',
    maximumAttempts: 5,
  },
});

export interface AnomalyScanOutcome {
  readonly tenants: number;
  /** Tenants whose scan failed after its retries; the next day's run looks back over them. */
  readonly failed: number;
  readonly detected: number;
  readonly recorded: number;
}

/**
 * Started by the daily schedule (ADR 0032 §5): scans every tenant with active connections, one
 * activity per tenant. A tenant that keeps failing is counted and skipped, so it never holds up
 * the others; its days are judged again by the next run, since each run looks back a week.
 */
export async function reportingAnomalyScan(): Promise<AnomalyScanOutcome> {
  const { workflowId } = workflowInfo();
  let tenants = 0;
  let failed = 0;
  let detected = 0;
  let recorded = 0;
  let after: string | undefined;
  do {
    const page = await listAnomalyScanTenants(after === undefined ? {} : { after });
    for (const tenantId of page.tenantIds) {
      tenants += 1;
      try {
        const outcome = await scanTenantAnomalies({ tenantId, workflowId });
        detected += outcome.detected;
        recorded += outcome.recorded;
      } catch (error) {
        if (!(error instanceof ActivityFailure)) throw error;
        failed += 1;
      }
    }
    after = page.next;
  } while (after !== undefined);
  return { tenants, failed, detected, recorded };
}
