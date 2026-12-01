import type { SyncService } from '@agency-os/analytics';
import { AppError, err, ok } from '@agency-os/kernel';
import { ApplicationFailure } from '@temporalio/common';
import { describe, expect, it, vi } from 'vitest';
import { createAnalyticsActivities } from './analytics-activities.js';

const TENANT = '00000000-0000-7000-8000-000000000001';
const CONNECTION = '00000000-0000-7000-8000-0000000000c1';
const REF = { tenantId: TENANT, connectionId: CONNECTION };
const WINDOW = { start: '2026-11-01', end: '2026-11-07' };

function activitiesWith(overrides: Partial<SyncService> = {}) {
  const sync: SyncService = {
    planSync: vi.fn(() => Promise.resolve(ok([]))),
    syncWindow: vi.fn(() => Promise.resolve(ok({ rowsWritten: 3, skipped: false }))),
    listDueConnections: vi.fn(() => Promise.resolve([])),
    ...overrides,
  };
  return { activities: createAnalyticsActivities({ sync, dueBatchSize: 7 }), sync };
}

const failureOf = (promise: Promise<unknown>) =>
  promise.then(
    () => undefined,
    (error: unknown) => error as ApplicationFailure,
  );

describe('analytics activities', () => {
  it('lists due connections in batches', async () => {
    const listDueConnections = vi.fn(() => Promise.resolve([REF] as never));
    const { activities } = activitiesWith({ listDueConnections });
    expect(await activities.listDueAnalyticsConnections()).toEqual([REF]);
    expect(listDueConnections).toHaveBeenCalledWith(7);
  });

  it('plans and syncs with parsed input', async () => {
    const planSync = vi.fn(() => Promise.resolve(ok([WINDOW] as never)));
    const syncWindow = vi.fn(() => Promise.resolve(ok({ rowsWritten: 3, skipped: false })));
    const { activities } = activitiesWith({ planSync, syncWindow });
    expect(await activities.planAnalyticsSync(REF)).toEqual([WINDOW]);
    expect(
      await activities.syncAnalyticsWindow({ ...REF, window: WINDOW, workflowId: 'wf' }),
    ).toEqual({ rowsWritten: 3, skipped: false });
    expect(syncWindow).toHaveBeenCalledWith(REF, WINDOW, 'wf');
  });

  it.each([
    ['a bad tenant id', { ...REF, tenantId: 'x' }],
    ['a bad connection id', { ...REF, connectionId: 'x' }],
  ])('fails without retry on %s', async (_case, input) => {
    const failure = await failureOf(activitiesWith().activities.planAnalyticsSync(input));
    expect(failure).toBeInstanceOf(ApplicationFailure);
    expect(failure).toMatchObject({ type: 'VALIDATION_FAILED', nonRetryable: true });
  });

  it.each([
    ['an impossible date', { start: '2026-02-30', end: '2026-03-01' }, 'wf'],
    ['a reversed window', { start: '2026-11-07', end: '2026-11-01' }, 'wf'],
    ['an empty workflow id', WINDOW, ''],
  ])('fails without retry on %s', async (_case, window, workflowId) => {
    const failure = await failureOf(
      activitiesWith().activities.syncAnalyticsWindow({ ...REF, window, workflowId }),
    );
    expect(failure).toMatchObject({ type: 'VALIDATION_FAILED', nonRetryable: true });
  });

  it('retries throttling after the quota pause Google asks for', async () => {
    const syncWindow = vi.fn(() => Promise.resolve(err(new AppError('RATE_LIMITED', 'quota'))));
    const failure = await failureOf(
      activitiesWith({ syncWindow }).activities.syncAnalyticsWindow({
        ...REF,
        window: WINDOW,
        workflowId: 'wf',
      }),
    );
    expect(failure).toMatchObject({ type: 'RATE_LIMITED', nonRetryable: false });
    expect(failure?.nextRetryDelay).toBe('15 minutes');
  });

  it('retries outages on the normal backoff', async () => {
    const syncWindow = vi.fn(() =>
      Promise.resolve(err(new AppError('DEPENDENCY_UNAVAILABLE', 'down'))),
    );
    const failure = await failureOf(
      activitiesWith({ syncWindow }).activities.syncAnalyticsWindow({
        ...REF,
        window: WINDOW,
        workflowId: 'wf',
      }),
    );
    expect(failure).toMatchObject({ type: 'DEPENDENCY_UNAVAILABLE', nonRetryable: false });
    expect(failure?.nextRetryDelay).toBeUndefined();
  });

  it.each(['FORBIDDEN', 'CONFIG_INVALID', 'INTERNAL', 'NOT_FOUND'] as const)(
    'does not retry %s',
    async (code) => {
      const planSync = vi.fn(() => Promise.resolve(err(new AppError(code, 'no'))));
      const failure = await failureOf(
        activitiesWith({ planSync }).activities.planAnalyticsSync(REF),
      );
      expect(failure).toMatchObject({ type: code, nonRetryable: true });
    },
  );
});
