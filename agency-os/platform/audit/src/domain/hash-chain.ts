import { err, ok, type Result } from '@agency-os/kernel';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { AuditEventInput } from './audit-event.js';
import { canonicalJson } from './canonical-json.js';

/** Version of the hashed payload layout; bump only with a migration plan. */
export const HASH_FORMAT_VERSION = 1;
export const HASH_BYTES = 32;
/** prev_hash of the first event in every tenant's chain. */
export const GENESIS_HASH: Buffer = Buffer.alloc(HASH_BYTES);

export interface ChainedAuditEvent extends AuditEventInput {
  readonly seq: bigint;
  readonly prevHash: Buffer;
  readonly hash: Buffer;
}

/** hash = SHA-256(prevHash ‖ canonical(event)). Any change to any field changes the hash. */
export function computeEventHash(prevHash: Buffer, seq: bigint, event: AuditEventInput): Buffer {
  const payload = canonicalJson({
    v: HASH_FORMAT_VERSION,
    tenantId: event.tenantId,
    seq: seq.toString(),
    occurredAt: event.occurredAt.toISOString(),
    actorType: event.actor.type,
    actorId: event.actor.id,
    action: event.action,
    targetType: event.target?.type ?? null,
    targetId: event.target?.id ?? null,
    metadata: event.metadata ?? {},
  });
  return createHash('sha256').update(prevHash).update(payload, 'utf8').digest();
}

export interface ChainPosition {
  readonly seq: bigint;
  readonly hash: Buffer;
}

export const CHAIN_START: ChainPosition = { seq: 0n, hash: GENESIS_HASH };

export type ChainBreakReason =
  | 'sequence_gap'
  | 'prev_hash_mismatch'
  | 'hash_mismatch'
  /** The stored chain head disagrees with the last event: events were removed from the tail. */
  | 'head_mismatch';

export interface ChainBreak {
  readonly seq: bigint;
  readonly reason: ChainBreakReason;
}

export function sameHash(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Verifies a contiguous run of events that continues from `from` (the chain
 * start, or the last verified position of a previous page). Returns the new
 * position, or the first event where the chain is broken.
 */
export function verifyChain(
  events: readonly ChainedAuditEvent[],
  from: ChainPosition = CHAIN_START,
): Result<ChainPosition, ChainBreak> {
  let position = from;
  for (const event of events) {
    if (event.seq !== position.seq + 1n) {
      return err({ seq: position.seq + 1n, reason: 'sequence_gap' });
    }
    if (!sameHash(event.prevHash, position.hash)) {
      return err({ seq: event.seq, reason: 'prev_hash_mismatch' });
    }
    if (!sameHash(event.hash, computeEventHash(event.prevHash, event.seq, event))) {
      return err({ seq: event.seq, reason: 'hash_mismatch' });
    }
    position = { seq: event.seq, hash: event.hash };
  }
  return ok(position);
}
