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
import type { ItemEmbeddingService } from '@agency-os/content';
import { AppError, err, ok } from '@agency-os/kernel';
import { createContentEmbeddingActivities } from '../src/activities/content-embedding-activities.js';
import { createGrowthActivities } from '../src/activities/growth-activities.js';
import {
  CONTENT_EMBEDDING_SCHEDULE_ID,
  ensureGrowthSchedules,
  GROWTH_RECHECK_SCHEDULE_ID,
  GROWTH_TREND_SCHEDULE_ID,
} from '../src/scheduling/growth-schedule.js';
import {
  contentEmbeddingBackfill,
  contentItemEmbedding,
} from '../src/workflows/embed-content-item.js';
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

const ITEM_OK = '00000000-0000-7000-8000-0000000000a1';
const ITEM_NO_KEY = '00000000-0000-7000-8000-0000000000a2';
const ITEM_GONE = '00000000-0000-7000-8000-0000000000a3';

/** Embedding outcomes per item and per tenant; T2's back-fill keeps failing. */
const fakeEmbeddings = (failures: string[]): ItemEmbeddingService => ({
  embedItem: (ref) => {
    if (ref.itemId === ITEM_GONE) return Promise.resolve(err(new AppError('NOT_FOUND', 'gone')));
    if (ref.itemId === ITEM_NO_KEY) {
      return Promise.resolve(err(new AppError('CONFIG_INVALID', 'No embedding provider')));
    }
    return Promise.resolve(ok('embedded' as const));
  },
  failItem: (ref) => {
    failures.push(`${ref.itemId}:${ref.reason}`);
    return Promise.resolve(ok('failed' as const));
  },
  embedPending: (tenantId) => {
    if (tenantId === T2) return Promise.resolve(err(new AppError('INTERNAL', 'database down')));
    return Promise.resolve(
      ok(
        tenantId === T1
          ? { embedded: 3, failed: 1 }
          : { embedded: 0, failed: 0, stopped: 'CONFIG_INVALID' as const },
      ),
    );
  },
});

async function startWorker(failures: string[] = []) {
  const taskQueue = `growth-${randomBytes(4).toString('hex')}`;
  const worker = await Worker.create({
    connection: native,
    namespace: NAMESPACE,
    taskQueue,
    workflowBundle: await testWorkflowBundle(),
    shutdownGraceTime: '1s',
    shutdownForceTime: '5s',
    activities: {
      ...createGrowthActivities({ growth: fakeGrowth() }),
      ...createContentEmbeddingActivities({
        embeddings: fakeEmbeddings(failures),
        tenants: {
          withPublishedItems: (page) =>
            Promise.resolve(page.after === undefined ? [T1, T2, T3] : []),
        },
        batchSize: 50,
      }),
    },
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

describe('content embedding workflows', () => {
  it('embeds a published item, fails closed without a key and ends quietly when it is gone', async () => {
    const failures: string[] = [];
    const worker = await startWorker(failures);
    try {
      const run = (itemId: string) =>
        client.workflow.execute(contentItemEmbedding, {
          taskQueue: worker.taskQueue,
          workflowId: `content-embed-${randomBytes(4).toString('hex')}`,
          args: [{ tenantId: T1, itemId }],
        });
      expect(await run(ITEM_OK)).toBe('embedded');
      expect(await run(ITEM_NO_KEY)).toBe('failed');
      expect(failures).toEqual([`${ITEM_NO_KEY}:embedding_failed: CONFIG_INVALID`]);
      expect(await run(ITEM_GONE)).toBe('erased');
    } finally {
      await worker.stop();
    }
  }, 120_000);

  it('back-fills every tenant with published items, counting stops and failures', async () => {
    const worker = await startWorker();
    try {
      const handle = await client.workflow.start(contentEmbeddingBackfill, {
        taskQueue: worker.taskQueue,
        workflowId: `content-backfill-${randomBytes(4).toString('hex')}`,
      });
      expect(await handle.result()).toEqual({
        tenants: 3,
        failed: 1,
        embedded: 3,
        itemsFailed: 1,
        stopped: 1,
      });
      await expect(
        Worker.runReplayHistory(
          { workflowBundle: await testWorkflowBundle() },
          await handle.fetchHistory(),
          handle.workflowId,
        ),
      ).resolves.toBeUndefined();
    } finally {
      await worker.stop();
    }
  }, 180_000);
});

describe('ensureGrowthSchedules', () => {
  it('creates the daily scan and the Monday re-check once, in Bangkok time', async () => {
    expect(await ensureGrowthSchedules(client.schedule, 'growth-schedule-test')).toEqual({
      trends: 'created',
      lessons: 'created',
      embeddings: 'created',
    });
    expect(await ensureGrowthSchedules(client.schedule, 'growth-schedule-test')).toEqual({
      trends: 'exists',
      lessons: 'exists',
      embeddings: 'exists',
    });
    const backfill = await client.schedule.getHandle(CONTENT_EMBEDDING_SCHEDULE_ID).describe();
    expect(backfill.action).toMatchObject({
      workflowType: 'contentEmbeddingBackfill',
      workflowId: 'content-embedding-backfill',
    });
    expect(backfill.spec.calendars?.[0]).toMatchObject({
      hour: [{ start: 3, end: 3, step: 1 }],
      minute: [{ start: 30, end: 30, step: 1 }],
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
