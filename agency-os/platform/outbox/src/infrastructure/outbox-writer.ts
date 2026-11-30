import type { ScopedTransaction } from '@agency-os/db';
import { ok, type AppError, type Id, type IdGenerator, type Result } from '@agency-os/kernel';
import { validateOutboxEvent, type OutboxEventInput } from '../domain/outbox-event.js';

export type OutboxEventId = Id<'OutboxEventId'>;

/**
 * Records an event inside the caller's transaction, so it is published if and
 * only if the business change commits. The transaction must be scoped to
 * `input.tenantId`; row-level security rejects anything else.
 */
export async function enqueueOutboxEvent(
  trx: ScopedTransaction,
  input: OutboxEventInput,
  ids: IdGenerator,
): Promise<Result<OutboxEventId, AppError>> {
  const valid = validateOutboxEvent(input);
  if (!valid.ok) return valid;

  const id = ids.next<'OutboxEventId'>();
  await trx
    .insertInto('core.outbox_events')
    .values({
      id,
      tenant_id: input.tenantId,
      aggregate_type: input.aggregateType,
      aggregate_id: input.aggregateId,
      event_type: input.eventType,
      payload: JSON.stringify(input.payload),
      occurred_at: input.occurredAt,
    })
    .execute();
  return ok(id);
}
