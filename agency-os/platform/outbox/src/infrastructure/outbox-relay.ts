import type { Database } from '@agency-os/db';
import type { JsonObject, TenantId } from '@agency-os/kernel';
import { sql } from 'kysely';
import {
  isExhausted,
  retryDelayMs,
  type BackoffPolicy,
  type RandomSource,
} from '../domain/backoff.js';
import type { OutboxEventId } from './outbox-writer.js';

/** What a publisher receives. Delivery is at-least-once: consumers must dedupe by `id`. */
export interface PublishedEvent {
  readonly id: OutboxEventId;
  readonly tenantId: TenantId;
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly eventType: string;
  readonly payload: JsonObject;
  readonly occurredAt: Date;
  /** 1 for the first delivery attempt. */
  readonly attempt: number;
}

/** Port to the message broker (EventBridge, Temporal signal, …). Throw to request a retry. */
export interface EventPublisher {
  publish(event: PublishedEvent): Promise<void>;
}

export interface RelayLogger {
  warn(fields: Record<string, unknown>, message: string): void;
}

export interface OutboxRelayOptions {
  /** Connected as a login role that inherits `agency_outbox_relay`. */
  readonly db: Database;
  readonly publisher: EventPublisher;
  readonly policy: BackoffPolicy;
  readonly random: RandomSource;
  readonly logger: RelayLogger;
  readonly batchSize: number;
  /** How long a claimed event stays reserved for this relay before others may retry it. */
  readonly leaseMs: number;
}

export interface RelayReport {
  readonly claimed: number;
  readonly published: number;
  readonly retried: number;
  readonly deadLettered: number;
}

export interface OutboxRelay {
  readonly batchSize: number;
  /** Claims one batch, publishes it outside any transaction, records outcomes. */
  runOnce(): Promise<RelayReport>;
}

export const MAX_RECORDED_ERROR_LENGTH = 1_000;

function describeFailure(error: unknown): string {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : 'non-error thrown';
  return text.slice(0, MAX_RECORDED_ERROR_LENGTH);
}

export function createOutboxRelay(options: OutboxRelayOptions): OutboxRelay {
  const { db } = options;

  async function claim() {
    // One statement: SKIP LOCKED lets parallel relays share the queue without
    // blocking, and the lease is committed before any network call is made.
    return db
      .updateTable('core.outbox_events')
      .set({ locked_until: sql<Date>`now() + make_interval(secs => ${options.leaseMs / 1000})` })
      .where('id', 'in', (eb) =>
        eb
          .selectFrom('core.outbox_events')
          .select('id')
          .where('published_at', 'is', null)
          .where('dead_lettered_at', 'is', null)
          .where((w) =>
            w.or([w('next_attempt_at', 'is', null), w('next_attempt_at', '<=', sql<Date>`now()`)]),
          )
          .where((w) =>
            w.or([w('locked_until', 'is', null), w('locked_until', '<=', sql<Date>`now()`)]),
          )
          .orderBy('occurred_at')
          .limit(options.batchSize)
          .forUpdate()
          .skipLocked(),
      )
      .returning([
        'id',
        'tenant_id',
        'aggregate_type',
        'aggregate_id',
        'event_type',
        'payload',
        'occurred_at',
        'attempts',
      ])
      .execute();
  }

  return {
    batchSize: options.batchSize,

    async runOnce() {
      const claimed = (await claim()).sort(
        (a, b) => a.occurred_at.getTime() - b.occurred_at.getTime(),
      );
      let published = 0;
      let retried = 0;
      let deadLettered = 0;

      for (const row of claimed) {
        const previousAttempts = Number(row.attempts);
        try {
          await options.publisher.publish({
            id: row.id as OutboxEventId,
            tenantId: row.tenant_id as TenantId,
            aggregateType: row.aggregate_type,
            aggregateId: row.aggregate_id,
            eventType: row.event_type,
            payload: row.payload as JsonObject,
            occurredAt: row.occurred_at,
            attempt: previousAttempts + 1,
          });
          await db
            .updateTable('core.outbox_events')
            .set({ published_at: sql<Date>`now()`, locked_until: null, last_error: null })
            .where('id', '=', row.id)
            .where('published_at', 'is', null)
            .execute();
          published += 1;
        } catch (error) {
          const failedAttempts = previousAttempts + 1;
          const lastError = describeFailure(error);
          if (isExhausted(failedAttempts, options.policy)) {
            await db
              .updateTable('core.outbox_events')
              .set({
                attempts: String(failedAttempts),
                dead_lettered_at: sql<Date>`now()`,
                locked_until: null,
                last_error: lastError,
              })
              .where('id', '=', row.id)
              .execute();
            deadLettered += 1;
            options.logger.warn(
              { eventId: row.id, eventType: row.event_type, attempts: failedAttempts },
              'outbox event dead-lettered',
            );
          } else {
            const delayMs = retryDelayMs(failedAttempts, options.policy, options.random);
            await db
              .updateTable('core.outbox_events')
              .set({
                attempts: String(failedAttempts),
                next_attempt_at: sql<Date>`now() + make_interval(secs => ${delayMs / 1000})`,
                locked_until: null,
                last_error: lastError,
              })
              .where('id', '=', row.id)
              .execute();
            retried += 1;
          }
        }
      }
      return { claimed: claimed.length, published, retried, deadLettered };
    },
  };
}
