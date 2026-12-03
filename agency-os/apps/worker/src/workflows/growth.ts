// Temporal workflow code: runs in a deterministic sandbox. Import only from '@temporalio/workflow',
// '@temporalio/common' and types.
import { ActivityFailure } from '@temporalio/common';
import { proxyActivities } from '@temporalio/workflow';
import type { GrowthActivities, GrowthTenantPage } from '../activities/growth-activities.js';

const { listTrendScanTenants, listLessonRecheckTenants } = proxyActivities<GrowthActivities>({
  startToCloseTimeout: '1 minute',
  retry: { initialInterval: '5 seconds', maximumInterval: '1 minute', maximumAttempts: 5 },
});

const { scanTenantTrends, recheckTenantLessons } = proxyActivities<GrowthActivities>({
  // A tenant is a few warehouse reads per brand and short writes per signal or lesson.
  startToCloseTimeout: '10 minutes',
  retry: {
    initialInterval: '30 seconds',
    backoffCoefficient: 2,
    maximumInterval: '10 minutes',
    maximumAttempts: 5,
  },
});

export interface GrowthRunOutcome {
  readonly tenants: number;
  /** Tenants whose work failed after its retries; the next run looks at them again. */
  readonly failed: number;
}

export interface TrendScanRunOutcome extends GrowthRunOutcome {
  readonly rising: number;
  readonly stateChanges: number;
}

export interface LessonRecheckRunOutcome extends GrowthRunOutcome {
  readonly checked: number;
  readonly stale: number;
}

/** Runs `work` for every tenant the pages list; a tenant that keeps failing is counted, skipped. */
export async function forEachTenant(
  list: (input: { after?: string }) => Promise<GrowthTenantPage>,
  work: (tenantId: string) => Promise<void>,
): Promise<GrowthRunOutcome> {
  let tenants = 0;
  let failed = 0;
  let after: string | undefined;
  do {
    const page = await list(after === undefined ? {} : { after });
    for (const tenantId of page.tenantIds) {
      tenants += 1;
      try {
        await work(tenantId);
      } catch (error) {
        if (!(error instanceof ActivityFailure)) throw error;
        failed += 1;
      }
    }
    after = page.next;
  } while (after !== undefined);
  return { tenants, failed };
}

/** Started daily by its schedule (ADR 0040 §2): rising queries and the trend lifecycle. */
export async function growthTrendScan(): Promise<TrendScanRunOutcome> {
  let rising = 0;
  let stateChanges = 0;
  const outcome = await forEachTenant(listTrendScanTenants, async (tenantId) => {
    const scanned = await scanTenantTrends({ tenantId });
    rising += scanned.rising;
    stateChanges += scanned.stateChanges;
  });
  return { ...outcome, rising, stateChanges };
}

/** Started weekly by its schedule (ADR 0040 §5): re-checks every approved lesson. */
export async function growthLessonRecheck(): Promise<LessonRecheckRunOutcome> {
  let checked = 0;
  let stale = 0;
  const outcome = await forEachTenant(listLessonRecheckTenants, async (tenantId) => {
    const rechecked = await recheckTenantLessons({ tenantId });
    checked += rechecked.checked;
    stale += rechecked.stale;
  });
  return { ...outcome, checked, stale };
}
