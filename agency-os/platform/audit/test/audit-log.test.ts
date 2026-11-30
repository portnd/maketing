import { createDatabase, withAccessScope, type Database } from '@agency-os/db';
import { uuidV7Generator, type TenantId } from '@agency-os/kernel';
import { withClient } from '@agency-os/testing';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { AuditEventInput } from '../src/domain/audit-event.js';
import { GENESIS_HASH } from '../src/domain/hash-chain.js';
import {
  appendAuditEvent,
  readAuditEvents,
  verifyAuditChain,
} from '../src/infrastructure/audit-log-repository.js';

const { adminUrl, appUrl } = inject('postgres');

function database(maxConnections = 4): Database {
  return createDatabase({
    connectionString: appUrl,
    applicationName: 'audit-tests',
    maxConnections,
    connectionTimeoutMs: 5_000,
    idleTimeoutMs: 1_000,
    statementTimeoutMs: 10_000,
    lockTimeoutMs: 5_000,
    idleInTransactionTimeoutMs: 10_000,
    tls: 'disabled',
  });
}

async function newTenant(): Promise<TenantId> {
  const id = uuidV7Generator.next<'TenantId'>();
  const slug = `audit-${randomBytes(5).toString('hex')}`;
  await withClient(adminUrl, (client) =>
    client.query('INSERT INTO core.tenants (id, slug, name) VALUES ($1, $2, $3)', [id, slug, slug]),
  );
  return id;
}

const event = (tenantId: TenantId, action = 'booking.confirmed'): AuditEventInput => ({
  tenantId,
  occurredAt: new Date('2026-12-01T10:15:30.123Z'),
  actor: { type: 'agent', id: 'conversation-agent' },
  action,
  target: { type: 'booking', id: 'b-1' },
  metadata: { channel: 'line', amount: { satang: 250_000, currency: 'THB' }, note: 'ยืนยันแล้ว' },
});

describe('audit log (PostgreSQL)', () => {
  let db: Database;

  beforeAll(() => {
    db = database(8);
  });

  afterAll(async () => {
    await db.destroy();
  });

  it('starts each tenant chain at seq 1 from the genesis hash', async () => {
    const tenantId = await newTenant();
    const recorded = await withAccessScope(db, { tenantId }, (trx) =>
      appendAuditEvent(trx, event(tenantId), uuidV7Generator),
    );
    expect(recorded.ok && recorded.value.seq).toBe(1n);
    expect(recorded.ok && recorded.value.prevHash.equals(GENESIS_HASH)).toBe(true);
  });

  it('links consecutive events and reads them back exactly as hashed', async () => {
    const tenantId = await newTenant();
    for (const action of ['booking.requested', 'booking.confirmed', 'booking.reminded']) {
      const result = await withAccessScope(db, { tenantId }, (trx) =>
        appendAuditEvent(trx, event(tenantId, action), uuidV7Generator),
      );
      expect(result.ok).toBe(true);
    }

    const { events, verification } = await withAccessScope(db, { tenantId }, async (trx) => ({
      events: await readAuditEvents(trx, tenantId, 0n, 10),
      verification: await verifyAuditChain(trx, tenantId),
    }));

    expect(events.map((e) => [e.seq, e.action])).toEqual([
      [1n, 'booking.requested'],
      [2n, 'booking.confirmed'],
      [3n, 'booking.reminded'],
    ]);
    expect(events[1]?.prevHash.equals(events[0]?.hash ?? Buffer.alloc(0))).toBe(true);
    expect(events[0]?.metadata).toEqual(event(tenantId).metadata);
    expect(verification.ok && verification.value.seq).toBe(3n);
  });

  it('round-trips events without a target or metadata', async () => {
    const tenantId = await newTenant();
    const minimal: AuditEventInput = {
      tenantId,
      occurredAt: new Date('2026-12-01T00:00:00.000Z'),
      actor: { type: 'system', id: 'scheduler' },
      action: 'report.generated',
    };
    const verification = await withAccessScope(db, { tenantId }, async (trx) => {
      await appendAuditEvent(trx, minimal, uuidV7Generator);
      const [stored] = await readAuditEvents(trx, tenantId, 0n, 1);
      expect(stored).not.toHaveProperty('target');
      expect(stored?.metadata).toEqual({});
      return verifyAuditChain(trx, tenantId);
    });
    expect(verification.ok).toBe(true);
  });

  it('keeps seq gapless and the chain valid under concurrent writers', async () => {
    const tenantId = await newTenant();
    const writers = 16;
    const results = await Promise.all(
      Array.from({ length: writers }, () =>
        withAccessScope(db, { tenantId }, (trx) =>
          appendAuditEvent(trx, event(tenantId), uuidV7Generator),
        ),
      ),
    );
    const seqs = results.map((r) => (r.ok ? r.value.seq : -1n)).sort((a, b) => (a < b ? -1 : 1));
    expect(seqs).toEqual(Array.from({ length: writers }, (_, i) => BigInt(i + 1)));

    const verification = await withAccessScope(db, { tenantId }, (trx) =>
      verifyAuditChain(trx, tenantId, 5),
    );
    expect(verification.ok && verification.value.seq).toBe(BigInt(writers));
  });

  it('commits or rolls back together with the surrounding business transaction', async () => {
    const tenantId = await newTenant();
    await expect(
      withAccessScope(db, { tenantId }, async (trx) => {
        await appendAuditEvent(trx, event(tenantId), uuidV7Generator);
        throw new Error('business operation failed');
      }),
    ).rejects.toThrow('business operation failed');

    const events = await withAccessScope(db, { tenantId }, (trx) =>
      readAuditEvents(trx, tenantId, 0n, 10),
    );
    expect(events).toEqual([]);
  });

  it('returns a validation error and writes nothing for an invalid event', async () => {
    const tenantId = await newTenant();
    const result = await withAccessScope(db, { tenantId }, (trx) =>
      appendAuditEvent(trx, { ...event(tenantId), action: 'Not Valid' }, uuidV7Generator),
    );
    expect(result.ok ? undefined : result.error.code).toBe('VALIDATION_FAILED');
  });

  it('refuses to append to another tenant’s chain (RLS)', async () => {
    const [mine, theirs] = await Promise.all([newTenant(), newTenant()]);
    await expect(
      withAccessScope(db, { tenantId: mine }, (trx) =>
        appendAuditEvent(trx, event(theirs), uuidV7Generator),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it('cannot see another tenant’s events', async () => {
    const [mine, theirs] = await Promise.all([newTenant(), newTenant()]);
    await withAccessScope(db, { tenantId: theirs }, (trx) =>
      appendAuditEvent(trx, event(theirs), uuidV7Generator),
    );
    const seen = await withAccessScope(db, { tenantId: mine }, (trx) =>
      readAuditEvents(trx, theirs, 0n, 10),
    );
    expect(seen).toEqual([]);
  });

  it('detects tampering even if an attacker disables the immutability trigger', async () => {
    const tenantId = await newTenant();
    for (let i = 0; i < 3; i += 1) {
      await withAccessScope(db, { tenantId }, (trx) =>
        appendAuditEvent(trx, event(tenantId), uuidV7Generator),
      );
    }

    await withClient(adminUrl, async (client) => {
      await client.query('BEGIN');
      await client.query(
        'ALTER TABLE core.audit_events DISABLE TRIGGER audit_events_forbid_update_delete',
      );
      await client.query(
        `UPDATE core.audit_events SET metadata = '{"channel":"forged"}' WHERE tenant_id = $1 AND seq = 2`,
        [tenantId],
      );
      await client.query(
        'ALTER TABLE core.audit_events ENABLE TRIGGER audit_events_forbid_update_delete',
      );
      await client.query('COMMIT');
    });

    const verification = await withAccessScope(db, { tenantId }, (trx) =>
      verifyAuditChain(trx, tenantId),
    );
    expect(verification).toEqual({ ok: false, error: { seq: 2n, reason: 'hash_mismatch' } });
  });

  it('detects events removed from the tail through the chain head', async () => {
    const tenantId = await newTenant();
    for (let i = 0; i < 2; i += 1) {
      await withAccessScope(db, { tenantId }, (trx) =>
        appendAuditEvent(trx, event(tenantId), uuidV7Generator),
      );
    }

    await withClient(adminUrl, async (client) => {
      await client.query('BEGIN');
      await client.query(
        'ALTER TABLE core.audit_events DISABLE TRIGGER audit_events_forbid_update_delete',
      );
      await client.query('DELETE FROM core.audit_events WHERE tenant_id = $1 AND seq = 2', [
        tenantId,
      ]);
      await client.query(
        'ALTER TABLE core.audit_events ENABLE TRIGGER audit_events_forbid_update_delete',
      );
      await client.query('COMMIT');
    });

    const verification = await withAccessScope(db, { tenantId }, (trx) =>
      verifyAuditChain(trx, tenantId),
    );
    expect(verification).toEqual({ ok: false, error: { seq: 2n, reason: 'head_mismatch' } });
  });

  it('verifies a tenant with no events', async () => {
    const tenantId = await newTenant();
    const verification = await withAccessScope(db, { tenantId }, (trx) =>
      verifyAuditChain(trx, tenantId),
    );
    expect(verification.ok && verification.value.seq).toBe(0n);
  });
});
