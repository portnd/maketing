// Temporal workflow code: runs in a deterministic sandbox. Import only from '@temporalio/workflow',
// '@temporalio/common' and types.
import { ActivityFailure } from '@temporalio/common';
import { proxyActivities } from '@temporalio/workflow';
import type { InsightActivities } from '../activities/insight-activities.js';

const { listPersonaRecheckTenants } = proxyActivities<InsightActivities>({
  startToCloseTimeout: '1 minute',
  retry: { initialInterval: '5 seconds', maximumInterval: '1 minute', maximumAttempts: 5 },
});

const { recheckTenantPersonas } = proxyActivities<InsightActivities>({
  // A tenant is a few reads of its personas' evidence and a short write per stale persona.
  startToCloseTimeout: '5 minutes',
  retry: {
    initialInterval: '30 seconds',
    backoffCoefficient: 2,
    maximumInterval: '10 minutes',
    maximumAttempts: 5,
  },
});

export interface PersonaRecheckRunOutcome {
  readonly tenants: number;
  /** Tenants whose re-check failed after its retries; the next week looks at them again. */
  readonly failed: number;
  readonly checked: number;
  readonly stale: number;
}

/** Started weekly by its schedule (ADR 0035 §4): marks personas on aged evidence stale. */
export async function insightPersonaRecheck(): Promise<PersonaRecheckRunOutcome> {
  let tenants = 0;
  let failed = 0;
  let checked = 0;
  let stale = 0;
  let after: string | undefined;
  do {
    const page = await listPersonaRecheckTenants(after === undefined ? {} : { after });
    for (const tenantId of page.tenantIds) {
      tenants += 1;
      try {
        const outcome = await recheckTenantPersonas({ tenantId });
        checked += outcome.checked;
        stale += outcome.stale;
      } catch (error) {
        if (!(error instanceof ActivityFailure)) throw error;
        failed += 1;
      }
    }
    after = page.next;
  } while (after !== undefined);
  return { tenants, failed, checked, stale };
}
