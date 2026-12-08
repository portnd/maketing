/**
 * Analytics sync on a real Temporal server and real PostgreSQL (ADR 0028 §2): the connection
 * workflow with the real activities, service and store (only Google is faked), the hourly fan-out
 * with its one-sync-per-connection lock, the schedule, and determinism (history replay).
 */
import {
  createAnalyticsStore,
  createSyncService,
  type SearchConsoleQuery,
  type SearchConsoleSource,
} from '@agency-os/analytics';
import { createDatabase, type Database } from '@agency-os/db';
import { ok, uuidV7Generator } from '@agency-os/kernel';
import { ManualClock, withClient } from '@agency-os/testing';
import { Client, Connection } from '@temporalio/client';
import { NativeConnection, Runtime, Worker } from '@temporalio/worker';
import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { testWorkflowBundle } from './workflow-bundle.js';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createAnalyticsActivities } from '../src/activities/analytics-activities.js';
import {
  ANALYTICS_SCHEDULE_ID,
  ensureAnalyticsSchedule,
} from '../src/scheduling/analytics-schedule.js';
import {
  analyticsConnectionSync,
  analyticsDueConnectionsSync,
  analyticsSyncWorkflowId,
} from '../src/workflows/analytics-sync.js';

const NAMESPACE = 'agency-os';
const { adminUrl, appUrl, relayUrl } = inject('postgres');

let container: StartedTestContainer;
let native: NativeConnection;
let connection: Connection;
let client: Client;
let app: Database;
let scheduler: Database;

function database(connectionString: string, applicationName: string): Database {
  return createDatabase({
    connectionString,
    applicationName,
    maxConnections: 4,
    connectionTimeoutMs: 5_000,
    idleTimeoutMs: 1_000,
    statementTimeoutMs: 10_000,
    lockTimeoutMs: 2_000,
    idleInTransactionTimeoutMs: 10_000,
    tls: 'disabled',
  });
}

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
  app = database(appUrl, 'analytics-workflow-tests');
  scheduler = database(relayUrl, 'analytics-scheduler-workflow-tests');
  // Bundled once here, so no test pays for webpack (slow under coverage on CI) in its own budget.
  await bundling;
}, 180_000);

afterAll(async () => {
  await app.destroy();
  await scheduler.destroy();
  await native.close();
  await connection.close();
  await container.stop();
});

/** A Search Console that answers every window with one row per day, optionally slowly. */
class FakeSearchConsole implements SearchConsoleSource {
  readonly requests: SearchConsoleQuery[] = [];
  delayMs = 0;
  async query(request: SearchConsoleQuery) {
    this.requests.push(request);
    if (this.delayMs > 0) await sleep(this.delayMs);
    if (request.dimensions.length === 1) {
      // The site totals: one per day, anonymised queries included.
      return ok([{ keys: [request.window.start], clicks: 3, impressions: 50, position: 4 }]);
    }
    return ok([
      {
        keys: [request.window.start, 'https://example.com/', 'sound healing', 'tha', 'MOBILE'],
        clicks: 2,
        impressions: 20,
        position: 3,
      },
    ]);
  }
}

async function newConnection(
  historyStart: string,
): Promise<{ tenantId: string; connectionId: string }> {
  const tenantId = uuidV7Generator.next<'TenantId'>();
  const brandId = uuidV7Generator.next<'BrandId'>();
  const connectionId = uuidV7Generator.next<'ConnectionId'>();
  const slug = `wf-${randomBytes(5).toString('hex')}`;
  await withClient(adminUrl, async (pg) => {
    await pg.query('INSERT INTO core.tenants (id, slug, name) VALUES ($1, $2, $2)', [
      tenantId,
      slug,
    ]);
    await pg.query('INSERT INTO brand_brain.brands (id, tenant_id, name) VALUES ($1, $2, $3)', [
      brandId,
      tenantId,
      'B',
    ]);
    await pg.query(
      `INSERT INTO analytics.connections (id, tenant_id, brand_id, provider, external_account, history_start)
       VALUES ($1, $2, $3, 'search_console', 'sc-domain:example.com', $4)`,
      [connectionId, tenantId, brandId, historyStart],
    );
  });
  return { tenantId, connectionId };
}

async function startWorker(source: FakeSearchConsole, clock: ManualClock) {
  const taskQueue = `analytics-${randomBytes(4).toString('hex')}`;
  const sync = createSyncService({
    store: createAnalyticsStore({ app, scheduler, ids: uuidV7Generator }),
    searchConsole: source,
    ga4: undefined,
    clock,
    maxWindowsPerRun: 3,
    syncIntervalMs: 55 * 60_000,
  });
  const worker = await Worker.create({
    connection: native,
    namespace: NAMESPACE,
    taskQueue,
    workflowBundle: await testWorkflowBundle(),
    // A stopping worker must not wait out a server long poll (up to a minute on CI).
    shutdownGraceTime: '1s',
    shutdownForceTime: '5s',
    activities: createAnalyticsActivities({ sync, dueBatchSize: 10_000 }),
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

describe('analyticsConnectionSync workflow', () => {
  it('syncs the planned windows oldest first and records progress', async () => {
    // 2026-12-10 in California: settled through Dec 7.
    const clock = new ManualClock('2026-12-11T04:00:00Z');
    const source = new FakeSearchConsole();
    const worker = await startWorker(source, clock);
    try {
      const ref = await newConnection('2026-11-20');
      const handle = await client.workflow.start(analyticsConnectionSync, {
        taskQueue: worker.taskQueue,
        workflowId: analyticsSyncWorkflowId(ref.connectionId),
        args: [ref],
      });
      // Each window writes one query row and one site total.
      expect(await handle.result()).toEqual({ windows: 3, rows: 6 });
      const detail = source.requests.filter((request) => request.dimensions.length > 1);
      expect(detail.map((request) => request.window)).toEqual([
        { start: '2026-11-20', end: '2026-11-26' },
        { start: '2026-11-27', end: '2026-12-03' },
        { start: '2026-12-04', end: '2026-12-07' },
      ]);
      const state = await withClient(adminUrl, (pg) =>
        pg.query(
          `SELECT c.synced_through::text AS synced, (SELECT count(*)::int FROM analytics.sync_runs r WHERE r.connection_id = c.id) AS runs,
                  (SELECT count(*)::int FROM analytics.search_console_daily f WHERE f.connection_id = c.id) AS facts,
                  (SELECT count(*)::int FROM analytics.search_console_site_daily t WHERE t.connection_id = c.id) AS totals
             FROM analytics.connections c WHERE c.id = $1`,
          [ref.connectionId],
        ),
      );
      expect(state.rows[0]).toEqual({ synced: '2026-12-07', runs: 3, facts: 3, totals: 3 });

      // Replaying the recorded history must take the same path (determinism).
      const history = await handle.fetchHistory();
      await expect(
        Worker.runReplayHistory(
          { workflowBundle: await testWorkflowBundle() },
          history,
          handle.workflowId,
        ),
      ).resolves.toBeUndefined();
    } finally {
      await worker.stop();
    }
  });
});

describe('analyticsDueConnectionsSync workflow', () => {
  it('starts one sync per due connection and never two for the same connection', async () => {
    const clock = new ManualClock('2026-12-11T04:00:00Z');
    const source = new FakeSearchConsole();
    source.delayMs = 1_500;
    const worker = await startWorker(source, clock);
    try {
      const ref = await newConnection('2026-12-01');
      const first = await client.workflow.execute(analyticsDueConnectionsSync, {
        taskQueue: worker.taskQueue,
        workflowId: `due-${randomBytes(4).toString('hex')}`,
      });
      expect(first.started).toBeGreaterThanOrEqual(1);

      // While that connection is still syncing (slow provider), the next run leaves it alone.
      const second = await client.workflow.execute(analyticsDueConnectionsSync, {
        taskQueue: worker.taskQueue,
        workflowId: `due-${randomBytes(4).toString('hex')}`,
      });
      expect(second.alreadyRunning).toBeGreaterThanOrEqual(1);

      const child = client.workflow.getHandle(analyticsSyncWorkflowId(ref.connectionId));
      expect(await child.result()).toMatchObject({ windows: 1 });
    } finally {
      await worker.stop();
    }
  }, 120_000);
});

describe('ensureAnalyticsSchedule', () => {
  it('creates the hourly schedule once and leaves it alone afterwards', async () => {
    expect(await ensureAnalyticsSchedule(client.schedule, 'analytics-schedule-test')).toBe(
      'created',
    );
    expect(await ensureAnalyticsSchedule(client.schedule, 'analytics-schedule-test')).toBe(
      'exists',
    );
    const description = await client.schedule.getHandle(ANALYTICS_SCHEDULE_ID).describe();
    expect(description.action).toMatchObject({
      type: 'startWorkflow',
      workflowType: 'analyticsDueConnectionsSync',
      taskQueue: 'analytics-schedule-test',
    });
    expect(description.policies.overlap).toBe('SKIP');
  });

  it('passes other failures through', async () => {
    const boom = new Error('unavailable');
    await expect(ensureAnalyticsSchedule({ create: () => Promise.reject(boom) }, 'q')).rejects.toBe(
      boom,
    );
  });
});
