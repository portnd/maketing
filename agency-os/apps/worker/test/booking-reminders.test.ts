/**
 * Booking reminders on a real Temporal server and real PostgreSQL (ADR 0032 §7): the scheduled
 * workflow with the real activity, service and stores records due reminders once and publishes
 * them through the outbox; the schedule is created once; and the workflow replays
 * deterministically.
 */
import {
  createKyselyBookingUnitOfWork,
  createReminderScanner,
  createReminderService,
} from '@agency-os/booking';
import { createDatabase, type Database } from '@agency-os/db';
import { uuidV7Generator } from '@agency-os/kernel';
import { ManualClock, withClient } from '@agency-os/testing';
import { Client, Connection } from '@temporalio/client';
import { NativeConnection, Runtime, Worker } from '@temporalio/worker';
import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createBookingActivities } from '../src/activities/booking-activities.js';
import {
  BOOKING_REMINDER_SCHEDULE_ID,
  ensureBookingReminderSchedule,
} from '../src/scheduling/booking-reminder-schedule.js';
import { bookingRemindersDue } from '../src/workflows/booking-reminders.js';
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
  app = database(appUrl, 'booking-reminder-workflow-tests');
  scheduler = database(relayUrl, 'booking-reminder-scan-workflow-tests');
  await bundling;
}, 180_000);

afterAll(async () => {
  await app.destroy();
  await scheduler.destroy();
  await native.close();
  await connection.close();
  await container.stop();
});

/** A confirmed booking in a fresh tenant, inserted directly (the module's own tests cover writing it). */
async function confirmedBooking(
  startsAt: string,
): Promise<{ tenantId: string; bookingId: string }> {
  const id = () => uuidV7Generator.next();
  const [tenantId, brandId, serviceId, providerId, areaId, customerId, bookingId] = [
    id(),
    id(),
    id(),
    id(),
    id(),
    id(),
    id(),
  ];
  const start = new Date(startsAt);
  const end = new Date(start.getTime() + 3_600_000);
  await withClient(adminUrl, async (pg) => {
    await pg.query('INSERT INTO core.tenants (id, slug, name) VALUES ($1, $2, $2)', [
      tenantId,
      `rm-${randomBytes(5).toString('hex')}`,
    ]);
    await pg.query('INSERT INTO brand_brain.brands (id, tenant_id, name) VALUES ($1, $2, $3)', [
      brandId,
      tenantId,
      'B',
    ]);
    await pg.query(
      `INSERT INTO booking.services (id, tenant_id, brand_id, name, duration_minutes, price_minor, currency, audience)
       VALUES ($1, $2, $3, 'S', 60, 0, 'THB', 'b2c')`,
      [serviceId, tenantId, brandId],
    );
    await pg.query(
      `INSERT INTO booking.providers (id, tenant_id, brand_id, display_name) VALUES ($1, $2, $3, 'P')`,
      [providerId, tenantId, brandId],
    );
    await pg.query(
      `INSERT INTO booking.areas (id, tenant_id, brand_id, name, travel_minutes) VALUES ($1, $2, $3, 'A', 0)`,
      [areaId, tenantId, brandId],
    );
    await pg.query(
      `INSERT INTO booking.customers (id, tenant_id, brand_id, key_id, personal_data, created_by_type, created_by_id)
       VALUES ($1, $2, $3, 'k1', decode(repeat('00', 40), 'hex'), 'system', 'test')`,
      [customerId, tenantId, brandId],
    );
    await pg.query(
      `INSERT INTO booking.bookings (id, tenant_id, brand_id, service_id, provider_id, area_id, customer_id,
         starts_at, ends_at, blocked, status, channel, price_minor, currency, created_by_type, created_by_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, tstzrange($8, $9, '[)'), 'confirmed', 'console', 0, 'THB', 'system', 'test')`,
      [bookingId, tenantId, brandId, serviceId, providerId, areaId, customerId, start, end],
    );
  });
  return { tenantId, bookingId };
}

async function startWorker(clock: ManualClock) {
  const taskQueue = `booking-${randomBytes(4).toString('hex')}`;
  const reminders = createReminderService({
    scanner: createReminderScanner(scheduler),
    uow: createKyselyBookingUnitOfWork(app, uuidV7Generator),
    ids: uuidV7Generator,
    clock,
  });
  const worker = await Worker.create({
    connection: native,
    namespace: NAMESPACE,
    taskQueue,
    workflowBundle: await testWorkflowBundle(),
    shutdownGraceTime: '1s',
    shutdownForceTime: '5s',
    activities: createBookingActivities({ reminders, batchSize: 10_000 }),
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

describe('bookingRemindersDue workflow', () => {
  it('records each due reminder once, publishes it, and replays deterministically', async () => {
    // Sessions far in the future of every other test's data, so this scan sees only its own.
    const clock = new ManualClock('2030-03-03T04:00:00Z');
    const worker = await startWorker(clock);
    try {
      const tomorrow = await confirmedBooking('2030-03-04T03:00:00Z');
      const soon = await confirmedBooking('2030-03-03T05:00:00Z');
      const later = await confirmedBooking('2030-03-06T03:00:00Z');

      const run = () =>
        client.workflow.execute(bookingRemindersDue, {
          taskQueue: worker.taskQueue,
          workflowId: `reminders-${randomBytes(4).toString('hex')}`,
        });
      const first = await run();
      expect(first.recorded).toBe(2);
      const second = await run();
      expect(second.recorded).toBe(0);

      const recorded = await withClient(adminUrl, async (pg) => {
        const rows = await pg.query<{ booking_id: string; kind: string }>(
          'SELECT booking_id, kind FROM booking.reminders WHERE booking_id = ANY($1) ORDER BY kind',
          [[tomorrow.bookingId, soon.bookingId, later.bookingId]],
        );
        const events = await pg.query<{ tenant_id: string; payload: Record<string, unknown> }>(
          `SELECT tenant_id, payload FROM core.outbox_events
            WHERE event_type = 'booking.reminder_due' AND aggregate_id = ANY($1)`,
          [[tomorrow.bookingId, soon.bookingId, later.bookingId]],
        );
        return { rows: rows.rows, events: events.rows };
      });
      expect(recorded.rows).toEqual(
        expect.arrayContaining([
          { booking_id: tomorrow.bookingId, kind: '24h' },
          { booking_id: soon.bookingId, kind: '2h' },
        ]),
      );
      expect(recorded.rows).toHaveLength(2);
      expect(recorded.events).toHaveLength(2);
      expect(
        recorded.events.find((event) => event.tenant_id === soon.tenantId)?.payload,
      ).toMatchObject({
        bookingId: soon.bookingId,
        kind: '2h',
      });

      const handle = client.workflow.getHandle(
        (
          await client.workflow.start(bookingRemindersDue, {
            taskQueue: worker.taskQueue,
            workflowId: `reminders-${randomBytes(4).toString('hex')}`,
          })
        ).workflowId,
      );
      await handle.result();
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
  }, 120_000);
});

describe('ensureBookingReminderSchedule', () => {
  it('creates the schedule once and leaves it alone afterwards', async () => {
    expect(await ensureBookingReminderSchedule(client.schedule, 'booking-schedule-test')).toBe(
      'created',
    );
    expect(await ensureBookingReminderSchedule(client.schedule, 'booking-schedule-test')).toBe(
      'exists',
    );
    const description = await client.schedule.getHandle(BOOKING_REMINDER_SCHEDULE_ID).describe();
    expect(description.action).toMatchObject({
      type: 'startWorkflow',
      workflowType: 'bookingRemindersDue',
      taskQueue: 'booking-schedule-test',
    });
    expect(description.policies.overlap).toBe('SKIP');
  });

  it('passes other failures through', async () => {
    const boom = new Error('unavailable');
    await expect(
      ensureBookingReminderSchedule({ create: () => Promise.reject(boom) }, 'q'),
    ).rejects.toBe(boom);
  });
});
