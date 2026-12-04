import {
  err,
  ok,
  type AppError,
  type Clock,
  type IdGenerator,
  type Result,
  type TenantId,
} from '@agency-os/kernel';
import { isUuid, notFound, type Actor, type PerformanceRunId } from '../domain/common.js';
import { completeRun, failRun, type PerformanceRun } from '../domain/performance.js';
import { emit, scopeOf } from './context.js';
import type { LaunchUnitOfWork, SitePerformanceProbe } from './ports.js';

/**
 * The worker's side of site performance (ADR 0044 §5): measures a requested run through the probe
 * and records the result. The provider call happens outside any transaction; the run is locked
 * only to record what came back.
 */
export interface PerformanceMeasurer {
  /**
   * Measures a requested run. A retryable failure (provider down, quota) comes back as an error
   * so the workflow retries with backoff; any other failure settles the run as failed.
   */
  measureRun(tenantId: TenantId, runId: string): Promise<Result<PerformanceRun, AppError>>;
  /** Fails a run whose measurement ran out of retries. */
  failRunAfterRetries(
    tenantId: TenantId,
    runId: string,
    code: string,
  ): Promise<Result<PerformanceRun, AppError>>;
}

const SYSTEM: Actor = { type: 'system', id: 'web-performance-probe' };
/** Probe failures worth another attempt later (Temporal retries them with backoff). */
const RETRYABLE: readonly AppError['code'][] = ['DEPENDENCY_UNAVAILABLE', 'RATE_LIMITED'];

export function createPerformanceMeasurer(deps: {
  readonly uow: LaunchUnitOfWork;
  readonly probe: SitePerformanceProbe;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}): PerformanceMeasurer {
  async function settleRun(
    tenantId: TenantId,
    runId: PerformanceRunId,
    settle: (run: PerformanceRun, now: Date) => Result<PerformanceRun, AppError>,
  ): Promise<Result<PerformanceRun, AppError>> {
    return deps.uow.run(scopeOf(tenantId), async (tx) => {
      const run = await tx.performance.find(runId, true);
      if (run === undefined) return err(notFound('Performance run'));
      if (run.status !== 'requested') return ok(run);
      const now = deps.clock.now();
      const settled = settle(run, now);
      /* v8 ignore next -- a requested run always settles (checked just above) */
      if (!settled.ok) return settled;
      const stored = await tx.performance.update(settled.value);
      await emit(tx, {
        action:
          stored.status === 'succeeded'
            ? 'web.performance_run_completed'
            : 'web.performance_run_failed',
        actor: SYSTEM,
        target: { type: 'performance_run', id: stored.id },
        metadata: {
          runId: stored.id,
          programId: stored.programId,
          status: stored.status,
          failureCode: stored.failureCode,
          performance: stored.measurement?.scores.performance ?? null,
        },
        now,
      });
      return ok(stored);
    });
  }

  return {
    async measureRun(tenantId, runId) {
      if (!isUuid(runId)) return err(notFound('Performance run'));
      const id = runId as PerformanceRunId;
      const run = await deps.uow.run(scopeOf(tenantId), (tx) => tx.performance.find(id, false));
      if (run === undefined) return err(notFound('Performance run'));
      if (run.status !== 'requested') return ok(run);
      const measured = await deps.probe.measure(run.url, run.strategy);
      if (!measured.ok) {
        if (RETRYABLE.includes(measured.error.code)) return measured;
        const reason = measured.error.details?.['reason'];
        const code = typeof reason === 'string' ? reason : measured.error.code.toLowerCase();
        return settleRun(tenantId, id, (row, now) => failRun(row, code, now));
      }
      return settleRun(tenantId, id, (row, now) => completeRun(row, measured.value, now));
    },

    failRunAfterRetries: (tenantId, runId, code) =>
      isUuid(runId)
        ? settleRun(tenantId, runId as PerformanceRunId, (row, now) => failRun(row, code, now))
        : Promise.resolve(err(notFound('Performance run'))),
  };
}
