import type { GrowthService, RecheckOutcome, TrendScanOutcome } from '@agency-os/growth';
import { parseId, type TenantId } from '@agency-os/kernel';
import { ApplicationFailure } from '@temporalio/common';

export interface GrowthTenantPageInput {
  /** The last tenant id of the previous page; absent for the first. */
  readonly after?: string;
}

export interface GrowthTenantPage {
  readonly tenantIds: readonly string[];
  readonly next?: string;
}

export interface GrowthTenantInput {
  readonly tenantId: string;
}

export interface GrowthActivities {
  listTrendScanTenants(input: GrowthTenantPageInput): Promise<GrowthTenantPage>;
  scanTenantTrends(input: GrowthTenantInput): Promise<TrendScanOutcome>;
  listLessonRecheckTenants(input: GrowthTenantPageInput): Promise<GrowthTenantPage>;
  recheckTenantLessons(input: GrowthTenantInput): Promise<RecheckOutcome>;
}

function tenantOf(value: string): TenantId {
  const parsed = parseId('TenantId', value);
  if (!parsed.ok) {
    throw ApplicationFailure.nonRetryable('Invalid growth job input', 'VALIDATION_FAILED');
  }
  return parsed.value;
}

const pageOf = (page: { tenantIds: readonly string[]; next?: string }): GrowthTenantPage =>
  page.next === undefined
    ? { tenantIds: [...page.tenantIds] }
    : { tenantIds: [...page.tenantIds], next: page.next };

/**
 * The Growth Content Loop's scheduled work (ADR 0040): the daily trend scan (rising Search Console
 * queries and every live signal's lifecycle) and the weekly lesson re-check, one tenant per
 * activity, each inside the tenant's own scope.
 */
export function createGrowthActivities(deps: {
  readonly growth: Pick<
    GrowthService,
    'listTrendScanTenants' | 'scanTenant' | 'listRecheckTenants' | 'recheckTenant'
  >;
}): GrowthActivities {
  const after = (input: GrowthTenantPageInput) =>
    input.after === undefined ? undefined : tenantOf(input.after);
  return {
    async listTrendScanTenants(input) {
      return pageOf(await deps.growth.listTrendScanTenants(after(input)));
    },
    // Async so a bad input rejects (a Temporal failure) instead of throwing synchronously.
    async scanTenantTrends(input) {
      return deps.growth.scanTenant(tenantOf(input.tenantId));
    },
    async listLessonRecheckTenants(input) {
      return pageOf(await deps.growth.listRecheckTenants(after(input)));
    },
    async recheckTenantLessons(input) {
      return deps.growth.recheckTenant(tenantOf(input.tenantId));
    },
  };
}
