import type { InsightService, RecheckOutcome } from '@agency-os/insight';
import { parseId, type TenantId } from '@agency-os/kernel';
import { ApplicationFailure } from '@temporalio/common';

export interface InsightTenantPageInput {
  /** The last tenant id of the previous page; absent for the first. */
  readonly after?: string;
}

export interface InsightTenantPage {
  readonly tenantIds: readonly string[];
  readonly next?: string;
}

export interface InsightActivities {
  listPersonaRecheckTenants(input: InsightTenantPageInput): Promise<InsightTenantPage>;
  recheckTenantPersonas(input: { readonly tenantId: string }): Promise<RecheckOutcome>;
}

function tenantOf(value: string): TenantId {
  const parsed = parseId('TenantId', value);
  if (!parsed.ok) {
    throw ApplicationFailure.nonRetryable('Invalid insight job input', 'VALIDATION_FAILED');
  }
  return parsed.value;
}

/**
 * The weekly persona freshness re-check (ADR 0035 §4): tenants with confirmed personas are listed
 * as the scheduler role, then each tenant is re-checked inside its own scope.
 */
export function createInsightActivities(deps: {
  readonly insight: Pick<InsightService, 'listRecheckTenants' | 'recheckTenant'>;
}): InsightActivities {
  return {
    async listPersonaRecheckTenants(input) {
      const page = await deps.insight.listRecheckTenants(
        input.after === undefined ? undefined : tenantOf(input.after),
      );
      return page.next === undefined
        ? { tenantIds: [...page.tenantIds] }
        : { tenantIds: [...page.tenantIds], next: page.next };
    },
    // Async so a bad input rejects (a Temporal failure) instead of throwing synchronously.
    async recheckTenantPersonas(input) {
      return deps.insight.recheckTenant(tenantOf(input.tenantId));
    },
  };
}
