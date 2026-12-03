import { AppError, err, ok } from '@agency-os/kernel';
import type { PerformanceMeasurer, PerformanceRun } from '@agency-os/web';
import { ApplicationFailure } from '@temporalio/common';
import { describe, expect, it, vi } from 'vitest';
import { createWebActivities } from './web-activities.js';

const TENANT = '00000000-0000-7000-8000-000000000001';
const RUN = '00000000-0000-7000-8000-000000000002';
const run = (status: PerformanceRun['status']) => ({ status }) as PerformanceRun;

function activities(result: Awaited<ReturnType<PerformanceMeasurer['measureRun']>>) {
  const measurer = {
    measureRun: vi.fn<PerformanceMeasurer['measureRun']>(() => Promise.resolve(result)),
    failRunAfterRetries: vi.fn<PerformanceMeasurer['failRunAfterRetries']>(() =>
      Promise.resolve(ok(run('failed'))),
    ),
  };
  return { measurer, activities: createWebActivities({ measurer }) };
}

const failureOf = (promise: Promise<unknown>) =>
  promise.then(
    () => undefined,
    (error: unknown) => error as ApplicationFailure,
  );

describe('web activities', () => {
  it('measures one run in its tenant and reports how it ended', async () => {
    const { measurer, activities: run_ } = activities(ok(run('succeeded')));
    expect(await run_.measureSitePerformance({ tenantId: TENANT, runId: RUN })).toBe('succeeded');
    expect(measurer.measureRun).toHaveBeenCalledWith(TENANT, RUN);
  });

  it('fails a run after its retries with the reason', async () => {
    const { measurer, activities: run_ } = activities(ok(run('succeeded')));
    expect(
      await run_.failSitePerformance({ tenantId: TENANT, runId: RUN, reason: 'retries_exhausted' }),
    ).toBe('failed');
    expect(measurer.failRunAfterRetries).toHaveBeenCalledWith(TENANT, RUN, 'retries_exhausted');
  });

  it('treats a vanished run as erased', async () => {
    const { activities: run_ } = activities(err(new AppError('NOT_FOUND', 'gone')));
    expect(await run_.measureSitePerformance({ tenantId: TENANT, runId: RUN })).toBe('erased');
  });

  it.each([
    ['RATE_LIMITED', false],
    ['DEPENDENCY_UNAVAILABLE', false],
    ['INTERNAL', true],
  ] as const)(
    'turns %s into a failure Temporal retries unless permanent',
    async (code, permanent) => {
      const { activities: run_ } = activities(err(new AppError(code, 'provider said: secret')));
      const failure = await failureOf(
        run_.measureSitePerformance({ tenantId: TENANT, runId: RUN }),
      );
      expect(failure).toBeInstanceOf(ApplicationFailure);
      expect(failure).toMatchObject({ type: code, nonRetryable: permanent });
      expect(failure?.message).not.toContain('secret');
    },
  );

  it('fails without retry on a malformed tenant id', async () => {
    const { activities: run_ } = activities(ok(run('succeeded')));
    const failure = await failureOf(run_.measureSitePerformance({ tenantId: 'x', runId: RUN }));
    expect(failure).toMatchObject({ type: 'VALIDATION_FAILED', nonRetryable: true });
  });
});
