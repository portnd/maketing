/**
 * The daily anomaly scan on a real Temporal server and real PostgreSQL (ADR 0034 §5): the scan
 * workflow with the real activities, service and store, its idempotency (a second run records
 * nothing and emits no second event), a failing tenant that does not stop the rest, the schedule,
 * and determinism (history replay).
 */
import {
  createAnomalyService,
  createAnomalyStore,
  type AnomalyService,
} from '@agency-os/analytics';
import { createDatabase, type Database } from '@agency-os/db';
import { uuidV7Generator } from '@agency-os/kernel';
import { ManualClock, withClient } from '@agency-os/testing';
import { Client, Connection } from '@temporalio/client';
import { ApplicationFailure } from '@temporalio/common';
import { NativeConnection, Runtime, Worker } from '@temporalio/worker';
import { randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createReportingActivities } from '../src/activities/reporting-activities.js';
import {
  ensureReportingSchedule,
  REPORTING_SCHEDULE_ID,
} from '../src/scheduling/reporting-schedule.js';
import { reportingAnomalyScan } from '../src/workflows/reporting-anomaly-scan.js';
import { testWorkflowBundle } from './workflow-bundle.js';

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
  app = database(appUrl, 'reporting-workflow-tests');
  scheduler = database(relayUrl, 'reporting-scheduler-workflow-tests');
  await bundling;
}, 180_000);

afterAll(async () => {
  await app.destroy();
  await scheduler.destroy();
  await native.close();
  await connection.close();
  await container.stop();
});

/**
 * A tenant whose GA4 property shows 100 sessions a day from 2026-09-21 and nothing on its last
 * synced day, 2026-11-30: one critical drop.
 */
async function tenantWithDrop(): Promise<{ tenantId: string; brandId: string }> {
  const tenantId = uuidV7Generator.next<'TenantId'>();
  const brandId = uuidV7Generator.next<'BrandId'>();
  const connectionId = uuidV7Generator.next<'ConnectionId'>();
  await withClient(adminUrl, async (pg) => {
    await pg.query('INSERT INTO core.tenants (id, slug, name) VALUES ($1, $2, $2)', [
      tenantId,
      `rep-${randomBytes(5).toString('hex')}`,
    ]);
    await pg.query('INSERT INTO brand_brain.brands (id, tenant_id, name) VALUES ($1, $2, $3)', [
      brandId,
      tenantId,
      'B',
    ]);
    await pg.query(
      `INSERT INTO analytics.connections (id, tenant_id, brand_id, provider, external_account, history_start, synced_through)
       VALUES ($1, $2, $3, 'ga4', $4, '2026-09-21', '2026-11-30')`,
      [connectionId, tenantId, brandId, `properties/${String(Math.floor(Math.random() * 1e9))}`],
    );
    await pg.query(
      `INSERT INTO analytics.ga4_daily
         (tenant_id, connection_id, date, channel_group, source, medium, campaign, landing_page, device,
          sessions, total_users, new_users, engaged_sessions, key_events, revenue_minor, currency, sync_run_id)
       SELECT $1, $2, day::date, 'Organic Search', 'google', 'organic', '(not set)', '/', 'mobile',
              100, 80, 10, 50, 0, 0, 'THB', $3
         FROM generate_series('2026-09-21'::date, '2026-11-29'::date, interval '1 day') AS day`,
      [tenantId, connectionId, randomUUID()],
    );
  });
  return { tenantId, brandId };
}

async function startWorker(anomalies: AnomalyService) {
  const taskQueue = `reporting-${randomBytes(4).toString('hex')}`;
  const worker = await Worker.create({
    connection: native,
    namespace: NAMESPACE,
    taskQueue,
    workflowBundle: await testWorkflowBundle(),
    shutdownGraceTime: '1s',
    shutdownForceTime: '5s',
    activities: createReportingActivities({ anomalies }),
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

const realService = () =>
  createAnomalyService({
    store: createAnomalyStore({ db: app, scheduler, ids: uuidV7Generator }),
    // 09:00 in Bangkok on 2026-12-02.
    clock: new ManualClock('2026-12-02T02:00:00Z'),
  });

describe('reportingAnomalyScan workflow', () => {
  it('records each new anomaly once, with one outbox event, however often it runs', async () => {
    const { tenantId, brandId } = await tenantWithDrop();
    const worker = await startWorker(realService());
    try {
      const run = (id: string) =>
        client.workflow.start(reportingAnomalyScan, {
          taskQueue: worker.taskQueue,
          workflowId: id,
        });
      const first = await run(`scan-${randomBytes(4).toString('hex')}`);
      const outcome = await first.result();
      expect(outcome.tenants).toBeGreaterThanOrEqual(1);
      expect(outcome.failed).toBe(0);
      expect(outcome.recorded).toBeGreaterThanOrEqual(1);

      // The second run finds the same drop again; the database below shows it is not recorded twice.
      const second = await (await run(`scan-${randomBytes(4).toString('hex')}`)).result();
      expect(second.failed).toBe(0);
      expect(second.detected).toBeGreaterThanOrEqual(1);

      const state = await withClient(adminUrl, async (pg) => ({
        anomalies: (
          await pg.query(
            `SELECT brand_id, metric, date::text AS date, value::int, expected::int, severity, direction, detected_by
               FROM analytics.anomalies WHERE tenant_id = $1`,
            [tenantId],
          )
        ).rows,
        events: (
          await pg.query(
            "SELECT payload FROM core.outbox_events WHERE tenant_id = $1 AND event_type = 'reporting.anomaly_detected'",
            [tenantId],
          )
        ).rows,
      }));
      expect(state.anomalies).toEqual([
        {
          brand_id: brandId,
          metric: 'sessions',
          date: '2026-11-30',
          value: 0,
          expected: 100,
          severity: 'critical',
          direction: 'down',
          detected_by: first.workflowId,
        },
      ]);
      expect(state.events).toEqual([
        { payload: { anomalyId: expect.any(String) as string, brandId } },
      ]);

      const history = await first.fetchHistory();
      await expect(
        Worker.runReplayHistory(
          { workflowBundle: await testWorkflowBundle() },
          history,
          first.workflowId,
        ),
      ).resolves.toBeUndefined();
    } finally {
      await worker.stop();
    }
  }, 120_000);

  it('counts a tenant whose scan keeps failing and carries on with the others', async () => {
    await tenantWithDrop();
    const real = realService();
    const worker = await startWorker({
      ...real,
      scanTenant: () =>
        Promise.reject(ApplicationFailure.nonRetryable('database unavailable', 'INTERNAL')),
    });
    try {
      const outcome = await client.workflow.execute(reportingAnomalyScan, {
        taskQueue: worker.taskQueue,
        workflowId: `scan-${randomBytes(4).toString('hex')}`,
      });
      expect(outcome.tenants).toBeGreaterThanOrEqual(1);
      expect(outcome.failed).toBe(outcome.tenants);
      expect(outcome.recorded).toBe(0);
    } finally {
      await worker.stop();
    }
  }, 120_000);
});

describe('ensureReportingSchedule', () => {
  it('creates the daily schedule at 09:00 Bangkok once and leaves it alone afterwards', async () => {
    expect(await ensureReportingSchedule(client.schedule, 'reporting-schedule-test')).toBe(
      'created',
    );
    expect(await ensureReportingSchedule(client.schedule, 'reporting-schedule-test')).toBe(
      'exists',
    );
    const description = await client.schedule.getHandle(REPORTING_SCHEDULE_ID).describe();
    expect(description.action).toMatchObject({
      type: 'startWorkflow',
      workflowType: 'reportingAnomalyScan',
      taskQueue: 'reporting-schedule-test',
    });
    expect(description.spec.timezone).toBe('Asia/Bangkok');
    expect(description.spec.calendars?.[0]).toMatchObject({
      hour: [{ start: 9, end: 9, step: 1 }],
      minute: [{ start: 0, end: 0, step: 1 }],
    });
    expect(description.policies.overlap).toBe('SKIP');
  });

  it('passes other failures through', async () => {
    const boom = new Error('unavailable');
    await expect(ensureReportingSchedule({ create: () => Promise.reject(boom) }, 'q')).rejects.toBe(
      boom,
    );
  });
});
