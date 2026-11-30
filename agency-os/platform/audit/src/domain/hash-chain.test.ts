import type { TenantId } from '@agency-os/kernel';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { AuditEventInput } from './audit-event.js';
import {
  CHAIN_START,
  computeEventHash,
  GENESIS_HASH,
  sameHash,
  verifyChain,
  type ChainedAuditEvent,
} from './hash-chain.js';

const TENANT = '00000000-0000-7000-8000-000000000001' as TenantId;

function chain(inputs: readonly AuditEventInput[]): ChainedAuditEvent[] {
  let prevHash = GENESIS_HASH;
  return inputs.map((input, index) => {
    const seq = BigInt(index + 1);
    const hash = computeEventHash(prevHash, seq, input);
    const event = { ...input, seq, prevHash, hash };
    prevHash = hash;
    return event;
  });
}

const eventInput: fc.Arbitrary<AuditEventInput> = fc.record({
  tenantId: fc.constant(TENANT),
  occurredAt: fc.date({
    min: new Date('2020-01-01T00:00:00Z'),
    max: new Date('2035-01-01T00:00:00Z'),
    noInvalidDate: true,
  }),
  actor: fc.record({
    type: fc.constantFrom('user', 'agent', 'system'),
    id: fc.string({ minLength: 1, maxLength: 20 }),
  }),
  action: fc.constantFrom('booking.created', 'booking.confirmed', 'content.published'),
  metadata: fc.dictionary(
    fc.string({ maxLength: 8 }),
    fc.oneof(fc.string(), fc.integer(), fc.boolean()),
  ),
});

/** Index into a list, failing the test (not type-asserting) when out of range. */
function at<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new RangeError(`no item at ${String(index)}`);
  return item;
}

const sample = (): AuditEventInput => ({
  tenantId: TENANT,
  occurredAt: new Date('2026-12-01T00:00:00.000Z'),
  actor: { type: 'user', id: 'u-1' },
  action: 'tenant.created',
});

describe('computeEventHash', () => {
  it('produces a 32-byte digest that is deterministic', () => {
    const a = computeEventHash(GENESIS_HASH, 1n, sample());
    expect(a).toHaveLength(32);
    expect(a.equals(computeEventHash(GENESIS_HASH, 1n, sample()))).toBe(true);
  });

  it('does not depend on metadata key order', () => {
    const one = computeEventHash(GENESIS_HASH, 1n, { ...sample(), metadata: { a: 1, b: 2 } });
    const two = computeEventHash(GENESIS_HASH, 1n, { ...sample(), metadata: { b: 2, a: 1 } });
    expect(one.equals(two)).toBe(true);
  });

  it.each<[string, Partial<AuditEventInput> | { seq: bigint } | { prev: Buffer }]>([
    ['tenant', { tenantId: '00000000-0000-7000-8000-000000000002' as TenantId }],
    ['time', { occurredAt: new Date('2026-12-01T00:00:00.001Z') }],
    ['actor type', { actor: { type: 'agent', id: 'u-1' } }],
    ['actor id', { actor: { type: 'user', id: 'u-2' } }],
    ['action', { action: 'tenant.updated' }],
    ['target', { target: { type: 'tenant', id: 't' } }],
    ['metadata', { metadata: { x: 1 } }],
    ['seq', { seq: 2n }],
    ['previous hash', { prev: Buffer.alloc(32, 7) }],
  ])('changes when the %s changes', (_label, change) => {
    const base = computeEventHash(GENESIS_HASH, 1n, sample());
    const seq = 'seq' in change ? change.seq : 1n;
    const prev = 'prev' in change ? change.prev : GENESIS_HASH;
    const changed = computeEventHash(prev, seq, {
      ...sample(),
      ...(change as Partial<AuditEventInput>),
    });
    expect(changed.equals(base)).toBe(false);
  });
});

describe('verifyChain', () => {
  it('accepts an empty chain and stays at the start', () => {
    expect(verifyChain([])).toEqual({ ok: true, value: CHAIN_START });
  });

  it('accepts every honestly built chain and ends at its last event', () => {
    fc.assert(
      fc.property(fc.array(eventInput, { minLength: 1, maxLength: 25 }), (inputs) => {
        const events = chain(inputs);
        const last = events.at(-1);
        const result = verifyChain(events);
        expect(result.ok && result.value.seq).toBe(last?.seq);
        expect(result.ok && result.value.hash.equals(last?.hash ?? Buffer.alloc(0))).toBe(true);
      }),
    );
  });

  it('verifies page by page when continuing from a previous position', () => {
    const events = chain(Array.from({ length: 6 }, sample));
    const first = verifyChain(events.slice(0, 3));
    expect(first.ok).toBe(true);
    const second = first.ok ? verifyChain(events.slice(3), first.value) : undefined;
    expect(second).toMatchObject({ ok: true, value: { seq: 6n } });
  });

  it('detects tampering with any field of any event', () => {
    fc.assert(
      fc.property(
        fc.array(eventInput, { minLength: 1, maxLength: 15 }),
        fc.nat(),
        fc.constantFrom('action', 'actor', 'metadata', 'occurredAt', 'target'),
        (inputs, pick, field) => {
          const events = chain(inputs);
          const index = pick % events.length;
          const original = at(events, index);
          const tampered: ChainedAuditEvent = {
            ...original,
            ...(field === 'action' && { action: original.action === 'x.y' ? 'x.z' : 'x.y' }),
            ...(field === 'actor' && { actor: { ...original.actor, id: `${original.actor.id}!` } }),
            ...(field === 'metadata' && { metadata: { ...original.metadata, injected: true } }),
            ...(field === 'occurredAt' && {
              occurredAt: new Date(original.occurredAt.getTime() + 1),
            }),
            ...(field === 'target' && { target: { type: 'forged', id: 'forged' } }),
          };
          events[index] = tampered;
          expect(verifyChain(events)).toEqual({
            ok: false,
            error: { seq: original.seq, reason: 'hash_mismatch' },
          });
        },
      ),
    );
  });

  it('detects a deleted event as a sequence gap', () => {
    const events = chain(Array.from({ length: 4 }, sample));
    events.splice(1, 1);
    expect(verifyChain(events)).toEqual({ ok: false, error: { seq: 2n, reason: 'sequence_gap' } });
  });

  it('detects a re-hashed forgery through the broken link to its successor', () => {
    const events = chain(Array.from({ length: 3 }, sample));
    const forged = { ...at(events, 1), action: 'tenant.deleted' };
    events[1] = { ...forged, hash: computeEventHash(forged.prevHash, forged.seq, forged) };
    expect(verifyChain(events)).toEqual({
      ok: false,
      error: { seq: 3n, reason: 'prev_hash_mismatch' },
    });
  });

  it('detects reordering', () => {
    const events = chain(Array.from({ length: 3 }, sample));
    expect(verifyChain([events[0], events[2], events[1]] as ChainedAuditEvent[]).ok).toBe(false);
  });
});

describe('sameHash', () => {
  it('compares in constant time and handles different lengths', () => {
    expect(sameHash(Buffer.alloc(32, 1), Buffer.alloc(32, 1))).toBe(true);
    expect(sameHash(Buffer.alloc(32, 1), Buffer.alloc(32, 2))).toBe(false);
    expect(sameHash(Buffer.alloc(32), Buffer.alloc(31))).toBe(false);
  });
});
