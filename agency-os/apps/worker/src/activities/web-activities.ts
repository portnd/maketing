import { parseId, type AppError, type Result, type TenantId } from '@agency-os/kernel';
import type { PerformanceMeasurer, PerformanceRun } from '@agency-os/web';
import { ApplicationFailure } from '@temporalio/common';

export interface SitePerformanceInput {
  readonly tenantId: string;
  readonly runId: string;
}

/** What a measurement ended as (`erased`: the run no longer exists). */
export type SitePerformanceStatus = PerformanceRun['status'] | 'erased';

export interface WebActivities {
  measureSitePerformance(input: SitePerformanceInput): Promise<SitePerformanceStatus>;
  failSitePerformance(
    input: SitePerformanceInput & { readonly reason: string },
  ): Promise<SitePerformanceStatus>;
}

/** Provider outages and throttling: a later attempt can succeed (Temporal backs off). */
const RETRYABLE: readonly AppError['code'][] = ['DEPENDENCY_UNAVAILABLE', 'RATE_LIMITED'];

function settle(result: Result<PerformanceRun, AppError>): SitePerformanceStatus {
  if (result.ok) return result.value.status;
  if (result.error.code === 'NOT_FOUND') return 'erased';
  // The failure type is the error code; only the reason code travels, never the provider text.
  throw RETRYABLE.includes(result.error.code)
    ? ApplicationFailure.retryable('Site measurement failed for now', result.error.code)
    : ApplicationFailure.nonRetryable('Site measurement failed', result.error.code);
}

function tenantOf(value: string): TenantId {
  const parsed = parseId('TenantId', value);
  if (!parsed.ok) {
    throw ApplicationFailure.nonRetryable('Invalid site performance input', 'VALIDATION_FAILED');
  }
  return parsed.value;
}

/**
 * Site performance measurements (ADR 0044 §5): one run per `web.performance_run_requested`
 * event, measured through PageSpeed Insights (and CrUX with a key) inside the tenant's scope.
 */
export function createWebActivities(deps: {
  readonly measurer: PerformanceMeasurer;
}): WebActivities {
  return {
    async measureSitePerformance(input) {
      return settle(await deps.measurer.measureRun(tenantOf(input.tenantId), input.runId));
    },
    async failSitePerformance(input) {
      return settle(
        await deps.measurer.failRunAfterRetries(
          tenantOf(input.tenantId),
          input.runId,
          input.reason,
        ),
      );
    },
  };
}
