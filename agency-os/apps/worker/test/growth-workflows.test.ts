/**
 * The Growth Content Loop's scheduled workflows on a real Temporal server (ADR 0040): the daily
 * trend scan and the weekly lesson re-check page through tenants, sum what each found, count a
 * tenant that keeps failing and carry on; the schedules; determinism (history replay). The
 * service behind the activities is tested against PostgreSQL in modules/growth.
 */
import type { TenantId } from '@agency-os/kernel';
import { Client, Connection } from '@temporalio/client';
import { ApplicationFailure } from '@temporalio/common';
import { NativeConnection, Runtime, Worker } from '@temporalio/worker';
import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createGrowthActivities } from '../src/activities/growth-activities.js';
import {
  ensureGrowthSchedules,
  GROWTH_RECHECK_SCHEDULE_ID,
  GROWTH_TREND_SCHEDULE_ID,
} from '../src/scheduling/growth-schedule.js';
import { growthLessonRecheck, growthTrendScan } from '../src/workflows/growth.js';
import { testWorkflowBundle } from './workflow-bundle.js';

const NAMESPACE = 'agency-os';
const T1 = '00000000-0000-7000-8000-000000000001' as TenantId;
const T2 = '00000000-0000-7000-8000-000000000002' as TenantId;
const T3 = '00000000-0000-7000-8000-000000000003' as TenantId;

let container: StartedTestContainer;
let native: NativeConnection;
let connection: Connection;
let client: Client;

beforeAll(async () => {
  const bundling = testWorkflowBundle();
  Runtime.install({ shutdownSignals: [] });
  container = await new GenericContainer('temporalio/temporal:1.5.1')
    .withCommand(['server', 'start-dev', '--ip', '0.0.0.0', '--namespace', NAMESPACE])
    .withExposedPorts(7233)
    .withWaitStrategy(Wait.forListeningPorts())
    .start();
  const address = `${container.getHost()}:${String(container.getMappedPort(7233))}`;
  for (let attempt = 1; ; attempt += 1) {
    try {
      native = await NativeConnection.connect({ address });
      connection = await Connection.connect({ address });
      await connection.workflowService.getSystemInfo({});
      break;
    } catch (error) {
      if (attempt >= 30) throw error;
      await sleep(500);
    }
  }
  client = new Client({ connection, namespace: NAMESPACE });
  await bundling;
}, 180_000);

afterAll(async () => {
  await native.close();
  await connection.close();
  await container.stop();
});

/** Three tenants over two pages; T2's work always fails. */
const fakeGrowth = () => ({
  listTrendScanTenants: (after?: TenantId) =>
    Promise.resolve(after === undefined ? { tenantIds: [T1, T2], next: T2 } : { tenantIds: [T3] }),
  scanTenant: (tenantId: TenantId) =>
    tenantId === T2
      ? Promise.reject(ApplicationFailure.nonRetryable('database unavailable', 'INTERNAL'))
      : Promise.resolve({ brands: 1, rising: 2, observed: 1, stateChanges: 1 }),
  listRecheckTenants: (after?: TenantId) =>
    Promise.resolve(after === undefined ? { tenantIds: [T1, T2], next: T2 } : { tenantIds: [T3] }),
  recheckTenant: (tenantId: TenantId) =>
    tenantId === T2
      ? Promise.reject(ApplicationFailure.nonRetryable('database unavailable', 'INTERNAL'))
      : Promise.resolve({ checked: 3, confirmed: 2, stale: 1 }),
});

async function startWorker() {
  const taskQueue = `growth-${randomBytes(4).toString('hex')}`;
  const worker = await Worker.create({
    connection: native,
    namespace: NAMESPACE,
    taskQueue,
    workflowBundle: await testWorkflowBundle(),
    shutdownGraceTime: '1s',
    shutdownForceTime: '5s',
    activities: createGrowthActivities({ growth: fakeGrowth() }),
  });
  const running = worker.run();
  return {
    taskQueue,
    stop: async () => {
      worker.shutdown();
      await running;
    },
  };
}

describe('growth workflows', () => {
  it('scans every tenant daily, counting the failing one and replaying deterministically', async () => {
    const worker = await startWorker();
    try {
      const handle = await client.workflow.start(growthTrendScan, {
        taskQueue: worker.taskQueue,
        workflowId: `growth-scan-${randomBytes(4).toString('hex')}`,
      });
      expect(await handle.result()).toEqual({ tenants: 3, failed: 1, rising: 4, stateChanges: 2 });
      await expect(
        Worker.runReplayHistory(
          { workflowBundle: await testWorkflowBundle() },
          await handle.fetchHistory(),
          handle.workflowId,
        ),
      ).resolves.toBeUndefined();
      const recheck = await client.workflow.execute(growthLessonRecheck, {
        taskQueue: worker.taskQueue,
        workflowId: `growth-recheck-${randomBytes(4).toString('hex')}`,
      });
      expect(recheck).toEqual({ tenants: 3, failed: 1, checked: 6, stale: 2 });
    } finally {
      await worker.stop();
    }
  }, 120_000);
});

describe('ensureGrowthSchedules', () => {
  it('creates the daily scan and the Monday re-check once, in Bangkok time', async () => {
    expect(await ensureGrowthSchedules(client.schedule, 'growth-schedule-test')).toEqual({
      trends: 'created',
      lessons: 'created',
    });
    expect(await ensureGrowthSchedules(client.schedule, 'growth-schedule-test')).toEqual({
      trends: 'exists',
      lessons: 'exists',
    });
    const daily = await client.schedule.getHandle(GROWTH_TREND_SCHEDULE_ID).describe();
    expect(daily.action).toMatchObject({
      workflowType: 'growthTrendScan',
      workflowId: 'growth-trend-scan',
      taskQueue: 'growth-schedule-test',
    });
    expect(daily.spec.timezone).toBe('Asia/Bangkok');
    expect(daily.spec.calendars?.[0]).toMatchObject({
      hour: [{ start: 9, end: 9, step: 1 }],
      minute: [{ start: 30, end: 30, step: 1 }],
    });
    const weekly = await client.schedule.getHandle(GROWTH_RECHECK_SCHEDULE_ID).describe();
    expect(weekly.action).toMatchObject({
      workflowType: 'growthLessonRecheck',
      workflowId: 'growth-lesson-recheck',
    });
    expect(weekly.spec.calendars?.[0]).toMatchObject({
      dayOfWeek: [{ start: 'MONDAY', end: 'MONDAY', step: 1 }],
      hour: [{ start: 10, end: 10, step: 1 }],
    });
    expect(weekly.policies.overlap).toBe('SKIP');
  });

  it('passes other failures through', async () => {
    const boom = new Error('unavailable');
    await expect(ensureGrowthSchedules({ create: () => Promise.reject(boom) }, 'q')).rejects.toBe(
      boom,
    );
  });
});
