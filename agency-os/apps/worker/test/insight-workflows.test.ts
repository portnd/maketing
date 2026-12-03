/**
 * The weekly persona freshness re-check on a real Temporal server (ADR 0035 §4): it pages through
 * tenants, sums what each found, counts a tenant that keeps failing and carries on; the schedule;
 * determinism (history replay). The service behind the activities is tested against PostgreSQL in
 * modules/insight.
 */
import type { TenantId } from '@agency-os/kernel';
import { Client, Connection } from '@temporalio/client';
import { ApplicationFailure } from '@temporalio/common';
import { NativeConnection, Runtime, Worker } from '@temporalio/worker';
import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createInsightActivities } from '../src/activities/insight-activities.js';
import {
  ensureInsightSchedule,
  INSIGHT_RECHECK_SCHEDULE_ID,
} from '../src/scheduling/insight-schedule.js';
import { insightPersonaRecheck } from '../src/workflows/insight.js';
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

/** Three tenants over two pages; T2's re-check always fails. */
const fakeInsight = () => ({
  listRecheckTenants: (after?: TenantId) =>
    Promise.resolve(after === undefined ? { tenantIds: [T1, T2], next: T2 } : { tenantIds: [T3] }),
  recheckTenant: (tenantId: TenantId) =>
    tenantId === T2
      ? Promise.reject(ApplicationFailure.nonRetryable('database unavailable', 'INTERNAL'))
      : Promise.resolve({ checked: 2, stale: 1 }),
});

describe('insight persona re-check workflow', () => {
  it('re-checks every tenant, counting the failing one and replaying deterministically', async () => {
    const taskQueue = `insight-${randomBytes(4).toString('hex')}`;
    const worker = await Worker.create({
      connection: native,
      namespace: NAMESPACE,
      taskQueue,
      workflowBundle: await testWorkflowBundle(),
      shutdownGraceTime: '1s',
      shutdownForceTime: '5s',
      activities: createInsightActivities({ insight: fakeInsight() }),
    });
    const running = worker.run();
    try {
      const handle = await client.workflow.start(insightPersonaRecheck, {
        taskQueue,
        workflowId: `insight-recheck-${randomBytes(4).toString('hex')}`,
      });
      expect(await handle.result()).toEqual({ tenants: 3, failed: 1, checked: 4, stale: 2 });
      await expect(
        Worker.runReplayHistory(
          { workflowBundle: await testWorkflowBundle() },
          await handle.fetchHistory(),
          handle.workflowId,
        ),
      ).resolves.toBeUndefined();
    } finally {
      worker.shutdown();
      await running;
    }
  }, 120_000);
});

describe('ensureInsightSchedule', () => {
  it('creates the Monday 10:30 re-check once, in Bangkok time', async () => {
    expect(await ensureInsightSchedule(client.schedule, 'insight-schedule-test')).toBe('created');
    expect(await ensureInsightSchedule(client.schedule, 'insight-schedule-test')).toBe('exists');
    const weekly = await client.schedule.getHandle(INSIGHT_RECHECK_SCHEDULE_ID).describe();
    expect(weekly.action).toMatchObject({
      workflowType: 'insightPersonaRecheck',
      workflowId: 'insight-persona-recheck',
      taskQueue: 'insight-schedule-test',
    });
    expect(weekly.spec.timezone).toBe('Asia/Bangkok');
    expect(weekly.spec.calendars?.[0]).toMatchObject({
      dayOfWeek: [{ start: 'MONDAY', end: 'MONDAY', step: 1 }],
      hour: [{ start: 10, end: 10, step: 1 }],
      minute: [{ start: 30, end: 30, step: 1 }],
    });
    expect(weekly.policies.overlap).toBe('SKIP');
  });

  it('passes other failures through', async () => {
    const boom = new Error('unavailable');
    await expect(ensureInsightSchedule({ create: () => Promise.reject(boom) }, 'q')).rejects.toBe(
      boom,
    );
  });
});
