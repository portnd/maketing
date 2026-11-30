import {
  AppError,
  err,
  ok,
  type JsonObject,
  type JsonValue,
  type Result,
  type TenantId,
} from '@agency-os/kernel';

/** A domain event recorded in the same transaction as the change it describes. */
export interface OutboxEventInput {
  readonly tenantId: TenantId;
  /** e.g. `approval`, `booking` */
  readonly aggregateType: string;
  readonly aggregateId: string;
  /** Dotted lower snake case, e.g. `approval.decided`. */
  readonly eventType: string;
  readonly payload: JsonObject;
  readonly occurredAt: Date;
}

export const MAX_PAYLOAD_BYTES = 64 * 1024;
const EVENT_TYPE_FORMAT = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;

function invalid(field: string, message: string): AppError {
  return new AppError('VALIDATION_FAILED', `Invalid outbox event: ${message}`, {
    details: { field },
  });
}

/** JSON that survives a database round trip unchanged: finite numbers only. */
function isStorableJson(value: JsonValue): boolean {
  if (typeof value === 'number') return Number.isFinite(value);
  if (value === null || typeof value !== 'object') return true;
  return Object.values(value).every(isStorableJson);
}

/** Mirrors the database CHECK constraints and adds a payload size limit. */
export function validateOutboxEvent(input: OutboxEventInput): Result<OutboxEventInput, AppError> {
  if (input.aggregateType.length < 1 || input.aggregateType.length > 100) {
    return err(invalid('aggregateType', 'aggregate type must be 1–100 characters'));
  }
  if (input.aggregateId.length < 1 || input.aggregateId.length > 200) {
    return err(invalid('aggregateId', 'aggregate id must be 1–200 characters'));
  }
  if (!EVENT_TYPE_FORMAT.test(input.eventType)) {
    return err(
      invalid('eventType', 'event type must be dotted lower snake case, e.g. approval.decided'),
    );
  }
  if (Number.isNaN(input.occurredAt.getTime())) {
    return err(invalid('occurredAt', 'occurredAt is not a valid date'));
  }
  if (!isStorableJson(input.payload)) {
    return err(invalid('payload', 'payload numbers must be finite'));
  }
  if (Buffer.byteLength(JSON.stringify(input.payload), 'utf8') > MAX_PAYLOAD_BYTES) {
    return err(invalid('payload', `payload exceeds ${String(MAX_PAYLOAD_BYTES)} bytes`));
  }
  return ok(input);
}
