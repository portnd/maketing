/** Connection records against PostgreSQL 17: RLS, constraints and the audit trail. */
import { randomBytes } from 'node:crypto';
import { createDatabase, type Database } from '@agency-os/db';
import { uuidV7Generator, type TenantId } from '@agency-os/kernel';
import { withClient } from '@agency-os/testing';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { BrandId } from '../src/domain/connection.js';
import type { LocalDate } from '../src/domain/local-date.js';
import { createConnectionsStore } from '../src/infrastructure/kysely-connections-store.js';

const { adminUrl, appUrl } = inject('postgres');
const ids = uuidV7Generator;
const ACTOR = { type: 'user' as const, id: 'user-1' };

async function newBrand(): Promise<{ tenantId: TenantId; brandId: BrandId }> {
  const tenantId = ids.next<'TenantId'>();
  const brandId = ids.next<'BrandId'>();
  const slug = `cs-${randomBytes(5).toString('hex')}`;
  await withClient(adminUrl, async (client) => {
    await client.query('INSERT INTO core.tenants (id, slug, name) VALUES ($1, $2, $2)', [
      tenantId,
      slug,
    ]);
    await client.query('INSERT INTO brand_brain.brands (id, tenant_id, name) VALUES ($1, $2, $3)', [
      brandId,
      tenantId,
      'B',
    ]);
  });
  return { tenantId, brandId };
}

describe('connections store (PostgreSQL)', () => {
  let db: Database;
  let store: ReturnType<typeof createConnectionsStore>;

  beforeAll(() => {
    db = createDatabase({
      connectionString: appUrl,
      applicationName: 'connections-tests',
      maxConnections: 4,
      connectionTimeoutMs: 5_000,
      idleTimeoutMs: 1_000,
      statementTimeoutMs: 10_000,
      lockTimeoutMs: 2_000,
      idleInTransactionTimeoutMs: 10_000,
      tls: 'disabled',
    });
    store = createConnectionsStore({ db, ids, now: () => new Date('2026-12-11T04:00:00Z') });
  });

  afterAll(async () => {
    await db.destroy();
  });

  const create = (
    ref: { tenantId: TenantId; brandId: BrandId },
    account = 'sc-domain:example.com',
  ) =>
    store.create({
      ...ref,
      provider: 'search_console',
      externalAccount: account,
      historyStart: '2025-08-08' as LocalDate,
      actor: ACTOR,
    });

  it('creates, lists and reads a connection, and audits it', async () => {
    const ref = await newBrand();
    const created = await create(ref);
    expect(created).toMatchObject({
      ok: true,
      value: {
        provider: 'search_console',
        status: 'active',
        historyStart: '2025-08-08',
        syncedThrough: null,
        lastError: null,
      },
    });
    if (!created.ok) return;
    expect(await store.list(ref)).toEqual([created.value]);
    expect(await store.get({ ...ref, connectionId: created.value.id })).toEqual(created.value);
    const events = await withClient(adminUrl, (client) =>
      client.query('SELECT action FROM core.audit_events WHERE tenant_id = $1', [ref.tenantId]),
    );
    expect(events.rows).toEqual([{ action: 'analytics.connection_created' }]);
  });

  it('refuses the same account twice', async () => {
    const ref = await newBrand();
    await create(ref);
    expect(await create(ref)).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
  });

  it('refuses a brand of another tenant as not found', async () => {
    const mine = await newBrand();
    const theirs = await newBrand();
    expect(await create({ tenantId: mine.tenantId, brandId: theirs.brandId })).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
    expect(await store.list({ tenantId: mine.tenantId, brandId: theirs.brandId })).toEqual([]);
  });

  it('changes the status, clears the error on resume, and audits it', async () => {
    const ref = await newBrand();
    const created = await create(ref);
    if (!created.ok) throw created.error;
    await withClient(adminUrl, (client) =>
      client.query(
        "UPDATE analytics.connections SET status = 'needs_attention', last_error = 'FORBIDDEN: x' WHERE id = $1",
        [created.value.id],
      ),
    );
    const resumed = await store.setStatus(
      { ...ref, connectionId: created.value.id },
      { status: 'active', clearError: true, actor: ACTOR },
    );
    expect(resumed).toMatchObject({ status: 'active', lastError: null });
    const paused = await store.setStatus(
      { ...ref, connectionId: created.value.id },
      { status: 'paused', clearError: false, actor: ACTOR },
    );
    expect(paused.status).toBe('paused');
    const events = await withClient(adminUrl, (client) =>
      client.query(
        "SELECT count(*)::int AS n FROM core.audit_events WHERE tenant_id = $1 AND action = 'analytics.connection_status_changed'",
        [ref.tenantId],
      ),
    );
    expect(events.rows[0]).toEqual({ n: 2 });
  });

  it('passes unexpected database errors through', async () => {
    const ref = await newBrand();
    await expect(create(ref, 'x'.repeat(501))).rejects.toThrow(/check constraint/);
  });
});
