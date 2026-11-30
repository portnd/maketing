import type { ScopedTransaction } from '@agency-os/db';
import {
  err,
  ok,
  type AppError,
  type AuditEventId,
  type IdGenerator,
  type Result,
  type TenantId,
} from '@agency-os/kernel';
import { validateAuditEvent, type ActorType, type AuditEventInput } from '../domain/audit-event.js';
import type { JsonObject } from '../domain/canonical-json.js';
import {
  CHAIN_START,
  computeEventHash,
  GENESIS_HASH,
  sameHash,
  verifyChain,
  type ChainBreak,
  type ChainedAuditEvent,
  type ChainPosition,
} from '../domain/hash-chain.js';

export interface RecordedAuditEvent extends ChainedAuditEvent {
  readonly id: AuditEventId;
}

/**
 * Appends an event to the tenant's hash chain inside the caller's transaction,
 * so the audit record commits or rolls back together with the action it
 * describes. The chain head row is locked (FOR UPDATE), which serialises
 * concurrent writers per tenant and keeps `seq` gapless.
 *
 * The transaction must be scoped to `input.tenantId`; RLS rejects anything else.
 */
export async function appendAuditEvent(
  trx: ScopedTransaction,
  input: AuditEventInput,
  ids: IdGenerator,
): Promise<Result<RecordedAuditEvent, AppError>> {
  const valid = validateAuditEvent(input);
  if (!valid.ok) return valid;

  await trx
    .insertInto('core.audit_chain_heads')
    .values({ tenant_id: input.tenantId, last_seq: '0', last_hash: GENESIS_HASH })
    .onConflict((conflict) => conflict.column('tenant_id').doNothing())
    .execute();

  const head = await trx
    .selectFrom('core.audit_chain_heads')
    .select(['last_seq', 'last_hash'])
    .where('tenant_id', '=', input.tenantId)
    .forUpdate()
    .executeTakeFirstOrThrow();

  const seq = BigInt(head.last_seq) + 1n;
  const hash = computeEventHash(head.last_hash, seq, input);
  const id = ids.next<'AuditEventId'>();

  await trx
    .insertInto('core.audit_events')
    .values({
      id,
      tenant_id: input.tenantId,
      seq: seq.toString(),
      occurred_at: input.occurredAt,
      actor_type: input.actor.type,
      actor_id: input.actor.id,
      action: input.action,
      target_type: input.target?.type ?? null,
      target_id: input.target?.id ?? null,
      metadata: JSON.stringify(input.metadata ?? {}),
      prev_hash: head.last_hash,
      hash,
    })
    .execute();

  await trx
    .updateTable('core.audit_chain_heads')
    .set({ last_seq: seq.toString(), last_hash: hash })
    .where('tenant_id', '=', input.tenantId)
    .execute();

  return ok({ ...input, id, seq, prevHash: head.last_hash, hash });
}

/** Reads one page of a tenant's chain in sequence order (keyset pagination). */
export async function readAuditEvents(
  trx: ScopedTransaction,
  tenantId: TenantId,
  afterSeq: bigint,
  limit: number,
): Promise<RecordedAuditEvent[]> {
  const rows = await trx
    .selectFrom('core.audit_events')
    .select([
      'id',
      'tenant_id',
      'seq',
      'occurred_at',
      'actor_type',
      'actor_id',
      'action',
      'target_type',
      'target_id',
      'metadata',
      'prev_hash',
      'hash',
    ])
    .where('tenant_id', '=', tenantId)
    .where('seq', '>', afterSeq.toString())
    .orderBy('seq')
    .limit(limit)
    .execute();

  return rows.map((row) => ({
    id: row.id as AuditEventId,
    tenantId: row.tenant_id as TenantId,
    seq: BigInt(row.seq),
    occurredAt: row.occurred_at,
    actor: { type: row.actor_type as ActorType, id: row.actor_id },
    action: row.action,
    ...(row.target_type !== null && row.target_id !== null
      ? { target: { type: row.target_type, id: row.target_id } }
      : {}),
    metadata: row.metadata as JsonObject,
    prevHash: row.prev_hash,
    hash: row.hash,
  }));
}

/**
 * Re-verifies a tenant's entire chain page by page, then checks that the stored
 * head matches the last event (detects removal of events from the tail).
 */
export async function verifyAuditChain(
  trx: ScopedTransaction,
  tenantId: TenantId,
  pageSize = 1_000,
): Promise<Result<ChainPosition, ChainBreak>> {
  let position = CHAIN_START;
  for (;;) {
    const page = await readAuditEvents(trx, tenantId, position.seq, pageSize);
    const verified = verifyChain(page, position);
    if (!verified.ok) return verified;
    position = verified.value;
    if (page.length < pageSize) break;
  }

  const head = await trx
    .selectFrom('core.audit_chain_heads')
    .select(['last_seq', 'last_hash'])
    .where('tenant_id', '=', tenantId)
    .executeTakeFirst();
  const headPosition = head ? { seq: BigInt(head.last_seq), hash: head.last_hash } : CHAIN_START;
  if (headPosition.seq !== position.seq || !sameHash(headPosition.hash, position.hash)) {
    return err({ seq: position.seq + 1n, reason: 'head_mismatch' });
  }
  return ok(position);
}
