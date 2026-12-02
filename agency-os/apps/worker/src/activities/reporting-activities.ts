import type { AnomalyService, ScanOutcome } from '@agency-os/analytics';
import { parseId, type TenantId } from '@agency-os/kernel';
import { ApplicationFailure } from '@temporalio/common';

export interface AnomalyScanPageInput {
  /** The last tenant id of the previous page; absent for the first. */
  readonly after?: string;
}

export interface AnomalyScanPage {
  readonly tenantIds: readonly string[];
  readonly next?: string;
}

export interface TenantAnomalyScanInput {
  readonly tenantId: string;
  /** The scan run, recorded on each anomaly it finds. */
  readonly workflowId: string;
}

export interface ReportingActivities {
  listAnomalyScanTenants(input: AnomalyScanPageInput): Promise<AnomalyScanPage>;
  scanTenantAnomalies(input: TenantAnomalyScanInput): Promise<ScanOutcome>;
}

function invalid(): never {
  throw ApplicationFailure.nonRetryable('Invalid anomaly scan input', 'VALIDATION_FAILED');
}

function tenantOf(value: string): TenantId {
  const parsed = parseId('TenantId', value);
  if (!parsed.ok) invalid();
  return parsed.value;
}

/**
 * The daily anomaly scan's activities (ADR 0033 §5): page through the tenants with active
 * connections, then detect and record one tenant's anomalies per activity, inside its own scope.
 */
export function createReportingActivities(deps: {
  readonly anomalies: AnomalyService;
}): ReportingActivities {
  return {
    async listAnomalyScanTenants(input) {
      const page = await deps.anomalies.listScanTenants(
        input.after === undefined ? undefined : tenantOf(input.after),
      );
      return page.next === undefined
        ? { tenantIds: [...page.tenantIds] }
        : { tenantIds: [...page.tenantIds], next: page.next };
    },
    async scanTenantAnomalies(input) {
      if (input.workflowId.length === 0 || input.workflowId.length > 200) invalid();
      return deps.anomalies.scanTenant(tenantOf(input.tenantId), input.workflowId);
    },
  };
}
