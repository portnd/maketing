/**
 * Outbox integration tests on PostgreSQL. Everything that touches outbox rows
 * lives in this one file and runs sequentially, because the relay deliberately
 * reads across all tenants.
 */
import { createDatabase, withAccessScope, type Database } from '@agency-os/db';
import { uuidV7Generator, type TenantId } from '@agency-os/kernel';
import { withClient } from '@agency-os/testing';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from 'vitest';
import type { BackoffPolicy } from '../src/domain/backoff.js';
import type { OutboxEventInput } from '../src/domain/outbox-event.js';
import {
  createOutboxRelay,
  MAX_RECORDED_ERROR_LENGTH,
  type EventPublisher,
  type PublishedEvent,
} from '../src/infrastructure/outbox-relay.js';
import { enqueueOutboxEvent } from '../src/infrastructure/outbox-writer.js';
import { runRelayLoop } from '../src/infrastructure/relay-loop.js';

const { adminUrl, appUrl, relayUrl } = inject('postgres');

function database(connectionString: string): Database {
  return createDatabase({
    connectionString,
    applicationName: 'outbox-tests',
    maxConnections: 4,
    connectionTimeoutMs: 5_000,
    idleTimeoutMs: 1_000,
    statementTimeoutMs: 10_000,
    lockTimeoutMs: 2_000,
    idleInTransactionTimeoutMs: 10_000,
    tls: 'disabled',
  });
}

const admin = <T>(fn: Parameters<typeof withClient<T>>[1]) => withClient(adminUrl, fn);

async function newTenant(): Promise<TenantId> {
  const id = uuidV7Generator.next<'TenantId'>();
  const slug = `outbox-${randomBytes(5).toString('hex')}`;
  await admin((client) =>
    client.query('INSERT INTO core.tenants (id, slug, name) VALUES ($1, $2, $3)', [id, slug, slug]),
  );
  return id;
}

const event = (
  tenantId: TenantId,
  overrides: Partial<OutboxEventInput> = {},
): OutboxEventInput => ({
  tenantId,
  aggregateType: 'approval',
  aggregateId: 'a-1',
  eventType: 'approval.decided',
  payload: { decision: 'approve', note: 'อนุมัติ' },
  occurredAt: new Date('2026-12-01T00:00:00.000Z'),
  ...overrides,
});

const policy: BackoffPolicy = { baseDelayMs: 60_000, maxDelayMs: 600_000, maxAttempts: 3 };
const silentLogger = { warn: vi.fn(), error: vi.fn() };

class RecordingPublisher implements EventPublisher {
  readonly published: PublishedEvent[] = [];
  failWith: Error | undefined;
  publish(published: PublishedEvent): Promise<void> {
    if (this.failWith) return Promise.reject(this.failWith);
    this.published.push(published);
    return Promise.resolve();
  }
}

interface Row {
  published_at: Date | null;
  dead_lettered_at: Date | null;
  next_attempt_at: Date | null;
  locked_until: Date | null;
  attempts: string;
  last_error: string | null;
}

const rowOf = (id: string) =>
  admin(async (client) => {
    const result = await client.query<Row>(
      'SELECT published_at, dead_lettered_at, next_attempt_at, locked_until, attempts, last_error FROM core.outbox_events WHERE id = $1',
      [id],
    );
    return result.rows[0];
  });

describe('outbox', () => {
  let app: Database;
  let relayDb: Database;
  let tenant: TenantId;

  beforeAll(() => {
    app = database(appUrl);
    relayDb = database(relayUrl);
  });

  afterAll(async () => {
    await Promise.all([app.destroy(), relayDb.destroy()]);
  });

  beforeEach(async () => {
    tenant = await newTenant();
    // Drain anything earlier tests left pending so each test sees only its own events.
    await admin((client) =>
      client.query(
        'UPDATE core.outbox_events SET published_at = now(), locked_until = NULL WHERE published_at IS NULL AND dead_lettered_at IS NULL',
      ),
    );
  });

  const enqueue = (input: OutboxEventInput) =>
    withAccessScope(app, { tenantId: input.tenantId }, (trx) =>
      enqueueOutboxEvent(trx, input, uuidV7Generator),
    );

  const relayWith = (
    publisher: EventPublisher,
    overrides: Partial<{ batchSize: number; leaseMs: number }> = {},
  ) =>
    createOutboxRelay({
      db: relayDb,
      publisher,
      policy,
      random: () => 0.5,
      logger: silentLogger,
      batchSize: overrides.batchSize ?? 50,
      leaseMs: overrides.leaseMs ?? 30_000,
    });

  describe('enqueueOutboxEvent', () => {
    it('stores the event in the business transaction', async () => {
      const result = await enqueue(event(tenant));
      expect(result.ok).toBe(true);
      const row = result.ok ? await rowOf(result.value) : undefined;
      expect(row).toMatchObject({ published_at: null, attempts: '0', dead_lettered_at: null });
    });

    it('discards the event when the business transaction rolls back', async () => {
      let id = '';
      await expect(
        withAccessScope(app, { tenantId: tenant }, async (trx) => {
          const result = await enqueueOutboxEvent(trx, event(tenant), uuidV7Generator);
          id = result.ok ? result.value : '';
          throw new Error('business failure');
        }),
      ).rejects.toThrow('business failure');
      expect(await rowOf(id)).toBeUndefined();
    });

    it('rejects an invalid event without writing', async () => {
      const result = await enqueue(event(tenant, { eventType: 'Bad Type' }));
      expect(result.ok ? undefined : result.error.code).toBe('VALIDATION_FAILED');
    });

    it('cannot enqueue for another tenant (RLS)', async () => {
      const other = await newTenant();
      await expect(
        withAccessScope(app, { tenantId: tenant }, (trx) =>
          enqueueOutboxEvent(trx, event(other), uuidV7Generator),
        ),
      ).rejects.toThrow(/row-level security/);
    });
  });

  describe('relay', () => {
    it('publishes pending events of every tenant, oldest first, exactly as stored', async () => {
      const other = await newTenant();
      await enqueue(
        event(other, { aggregateId: 'second', occurredAt: new Date('2026-12-01T00:00:02Z') }),
      );
      await enqueue(
        event(tenant, { aggregateId: 'first', occurredAt: new Date('2026-12-01T00:00:01Z') }),
      );
      const publisher = new RecordingPublisher();

      const report = await relayWith(publisher).runOnce();

      expect(report).toEqual({ claimed: 2, published: 2, retried: 0, deadLettered: 0 });
      expect(publisher.published.map((e) => [e.tenantId, e.aggregateId, e.attempt])).toEqual([
        [tenant, 'first', 1],
        [other, 'second', 1],
      ]);
      expect(publisher.published[0]?.payload).toEqual({ decision: 'approve', note: 'อนุมัติ' });
    });

    it('marks published events and never publishes them again', async () => {
      const enqueued = await enqueue(event(tenant));
      const publisher = new RecordingPublisher();
      const relay = relayWith(publisher);
      await relay.runOnce();
      const second = await relay.runOnce();

      expect(second.claimed).toBe(0);
      expect(publisher.published).toHaveLength(1);
      const row = enqueued.ok ? await rowOf(enqueued.value) : undefined;
      expect(row?.published_at).toBeInstanceOf(Date);
      expect(row?.locked_until).toBeNull();
    });

    it('schedules a retry with backoff and records a truncated error', async () => {
      const enqueued = await enqueue(event(tenant));
      const publisher = new RecordingPublisher();
      publisher.failWith = new Error(`broker unavailable ${'x'.repeat(5_000)}`);

      const report = await relayWith(publisher).runOnce();
      const row = enqueued.ok ? await rowOf(enqueued.value) : undefined;

      expect(report).toEqual({ claimed: 1, published: 0, retried: 1, deadLettered: 0 });
      expect(row?.attempts).toBe('1');
      expect(row?.last_error?.startsWith('Error: broker unavailable')).toBe(true);
      expect(row?.last_error).toHaveLength(MAX_RECORDED_ERROR_LENGTH);
      expect(row?.locked_until).toBeNull();
      // random 0.5 → 75% of the 60 s nominal delay.
      const delaySeconds = ((row?.next_attempt_at?.getTime() ?? 0) - Date.now()) / 1000;
      expect(delaySeconds).toBeGreaterThan(40);
      expect(delaySeconds).toBeLessThanOrEqual(46);
    });

    it('does not retry before the backoff elapses, then delivers with the next attempt number', async () => {
      const enqueued = await enqueue(event(tenant));
      const id = enqueued.ok ? enqueued.value : '';
      const publisher = new RecordingPublisher();
      const relay = relayWith(publisher);

      publisher.failWith = new Error('down');
      await relay.runOnce();
      publisher.failWith = undefined;
      expect((await relay.runOnce()).claimed).toBe(0);

      await admin((client) =>
        client.query(
          "UPDATE core.outbox_events SET next_attempt_at = now() - interval '1 second' WHERE id = $1",
          [id],
        ),
      );
      await relay.runOnce();
      expect(publisher.published.map((e) => e.attempt)).toEqual([2]);
      expect((await rowOf(id))?.last_error).toBeNull();
    });

    it('dead-letters an event after maxAttempts and never claims it again', async () => {
      const enqueued = await enqueue(event(tenant));
      const id = enqueued.ok ? enqueued.value : '';
      const publisher = new RecordingPublisher();
      publisher.failWith = new Error('permanently rejected');
      const relay = relayWith(publisher);
      const logger = vi.mocked(silentLogger.warn);
      logger.mockClear();

      for (let attempt = 1; attempt <= policy.maxAttempts; attempt += 1) {
        await admin((client) =>
          client.query('UPDATE core.outbox_events SET next_attempt_at = NULL WHERE id = $1', [id]),
        );
        await relay.runOnce();
      }

      const row = await rowOf(id);
      expect(row?.dead_lettered_at).toBeInstanceOf(Date);
      expect(row?.attempts).toBe(String(policy.maxAttempts));
      expect(logger).toHaveBeenCalledWith(
        expect.objectContaining({ eventId: id, attempts: policy.maxAttempts }),
        'outbox event dead-lettered',
      );
      publisher.failWith = undefined;
      expect((await relay.runOnce()).claimed).toBe(0);
    });

    it('records a non-Error failure without leaking its value', async () => {
      const enqueued = await enqueue(event(tenant));
      const publisher: EventPublisher = {
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- deliberately not an Error
        publish: () => Promise.reject({ secret: 'token-123' }),
      };
      await relayWith(publisher).runOnce();
      const row = enqueued.ok ? await rowOf(enqueued.value) : undefined;
      expect(row?.last_error).toBe('non-error thrown');
    });

    it('lets parallel relays share the queue without publishing anything twice', async () => {
      for (let i = 0; i < 30; i += 1) {
        await enqueue(event(tenant, { aggregateId: `agg-${String(i)}` }));
      }
      const publisher = new RecordingPublisher();
      const relays = Array.from({ length: 3 }, () => relayWith(publisher, { batchSize: 5 }));

      for (let round = 0; round < 3; round += 1) {
        await Promise.all(relays.map((relay) => relay.runOnce()));
      }

      const ids = publisher.published.map((e) => e.id);
      expect(ids).toHaveLength(30);
      expect(new Set(ids).size).toBe(30);
    });

    it('holds a claimed event for the lease, then lets another relay take over', async () => {
      const enqueued = await enqueue(event(tenant));
      const id = enqueued.ok ? enqueued.value : '';
      // Simulate a relay that claimed the event and crashed before recording the outcome.
      await admin((client) =>
        client.query(
          "UPDATE core.outbox_events SET locked_until = now() + interval '1 minute' WHERE id = $1",
          [id],
        ),
      );
      const publisher = new RecordingPublisher();
      const relay = relayWith(publisher);
      expect((await relay.runOnce()).claimed).toBe(0);

      await admin((client) =>
        client.query(
          "UPDATE core.outbox_events SET locked_until = now() - interval '1 second' WHERE id = $1",
          [id],
        ),
      );
      expect((await relay.runOnce()).published).toBe(1);
    });
  });

  describe('runRelayLoop', () => {
    it('drains a backlog without idling between full batches, then stops on abort', async () => {
      for (let i = 0; i < 7; i += 1) {
        await enqueue(event(tenant, { aggregateId: `loop-${String(i)}` }));
      }
      const publisher = new RecordingPublisher();
      const controller = new AbortController();
      const reports: number[] = [];

      const loop = runRelayLoop(relayWith(publisher, { batchSize: 3 }), {
        idleIntervalMs: 60_000,
        errorBackoffMs: 60_000,
        signal: controller.signal,
        logger: silentLogger,
        onReport: (report) => {
          reports.push(report.claimed);
          if (report.claimed < 3) controller.abort();
        },
      });
      await loop;

      expect(reports).toEqual([3, 3, 1]);
      expect(publisher.published).toHaveLength(7);
    });

    it('logs a failed iteration and keeps running', async () => {
      const controller = new AbortController();
      const logger = { error: vi.fn<(fields: Record<string, unknown>, message: string) => void>() };
      let calls = 0;
      const failing = {
        batchSize: 1,
        runOnce: () => {
          calls += 1;
          if (calls === 2) controller.abort();
          return Promise.reject(new Error('database unreachable'));
        },
      };

      await runRelayLoop(failing, {
        idleIntervalMs: 1,
        errorBackoffMs: 1,
        signal: controller.signal,
        logger,
      });

      expect(calls).toBe(2);
      const [fields, message] = logger.error.mock.calls[0] ?? [];
      expect(message).toBe('outbox relay iteration failed');
      expect(fields?.['err']).toBeInstanceOf(Error);
    });
  });
});
