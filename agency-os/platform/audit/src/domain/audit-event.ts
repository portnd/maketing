import { AppError, err, ok, type Result, type TenantId } from '@agency-os/kernel';
import { canonicalJson, type JsonObject } from './canonical-json.js';

export type ActorType = 'user' | 'agent' | 'system';

export interface AuditEventInput {
  readonly tenantId: TenantId;
  readonly occurredAt: Date;
  /** Pseudonymous identifiers only — never names, emails or phone numbers. */
  readonly actor: { readonly type: ActorType; readonly id: string };
  /** Dotted, lower snake case: `booking.confirmed`, `agent.media.budget_changed`. */
  readonly action: string;
  readonly target?: { readonly type: string; readonly id: string };
  /** Structured, non-personal context. Size-limited to keep the log cheap to verify. */
  readonly metadata?: JsonObject;
}

export const MAX_METADATA_BYTES = 8 * 1024;
const ACTION_FORMAT = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;
const ACTOR_TYPES: readonly ActorType[] = ['user', 'agent', 'system'];

function invalid(field: string, message: string): AppError {
  return new AppError('VALIDATION_FAILED', `Invalid audit event: ${message}`, {
    details: { field },
  });
}

function withinLength(value: string, max: number): boolean {
  return value.length >= 1 && value.length <= max;
}

/**
 * Mirrors the database CHECK constraints so invalid events are rejected with a
 * precise error before a transaction is spent on them.
 */
export function validateAuditEvent(input: AuditEventInput): Result<AuditEventInput, AppError> {
  if (Number.isNaN(input.occurredAt.getTime())) {
    return err(invalid('occurredAt', 'occurredAt is not a valid date'));
  }
  if (!ACTOR_TYPES.includes(input.actor.type)) {
    return err(invalid('actor.type', 'unknown actor type'));
  }
  if (!withinLength(input.actor.id, 200)) {
    return err(invalid('actor.id', 'actor id must be 1–200 characters'));
  }
  if (!ACTION_FORMAT.test(input.action)) {
    return err(invalid('action', 'action must be dotted lower snake case, e.g. booking.confirmed'));
  }
  if (
    input.target &&
    (!withinLength(input.target.type, 100) || !withinLength(input.target.id, 200))
  ) {
    return err(invalid('target', 'target type must be 1–100 and id 1–200 characters'));
  }
  let metadataBytes: number;
  try {
    metadataBytes = Buffer.byteLength(canonicalJson(input.metadata ?? {}), 'utf8');
  } catch {
    return err(invalid('metadata', 'metadata must be JSON-serialisable with finite numbers'));
  }
  if (metadataBytes > MAX_METADATA_BYTES) {
    return err(invalid('metadata', `metadata exceeds ${String(MAX_METADATA_BYTES)} bytes`));
  }
  return ok(input);
}
