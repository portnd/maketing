/** Connection records against PostgreSQL 17: RLS, constraints and the audit trail. */
import { createPrivateKey, createPublicKey, randomBytes } from 'node:crypto';
import { Secret } from '@agency-os/config';
import { createDatabase, type Database } from '@agency-os/db';
import { uuidV7Generator, type TenantId } from '@agency-os/kernel';
import { ManualClock, withClient } from '@agency-os/testing';
import { generateVaultKey, type VaultPrivateKeys, type VaultPublicKey } from '@agency-os/vault';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { BrandId } from '../src/domain/connection.js';
import type { LocalDate } from '../src/domain/local-date.js';
import { createConnectionsStore } from '../src/infrastructure/kysely-connections-store.js';
import { createVaultCredentialReader } from '../src/infrastructure/vault-credential-reader.js';

const { adminUrl, appUrl } = inject('postgres');
const ids = uuidV7Generator;
const ACTOR = { type: 'user' as const, id: 'user-1' };
const META_TOKEN = 'EAAGtest-system-user-token-0123456789abcdef';

function vaultKeys(keyId: string): { publicKey: VaultPublicKey; privateKeys: VaultPrivateKeys } {
  const generated = generateVaultKey(keyId);
  return {
    publicKey: {
      keyId,
      key: createPublicKey({
        key: Buffer.from(generated.publicKey, 'base64'),
        format: 'der',
        type: 'spki',
      }),
    },
    privateKeys: new Map([
      [
        keyId,
        createPrivateKey({
          key: Buffer.from(generated.privateKey, 'base64'),
          format: 'der',
          type: 'pkcs8',
        }),
      ],
    ]),
  };
}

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

  describe('Meta Ads credentials', () => {
    const keys = vaultKeys('test-1');
    const metaInput = (ref: { tenantId: TenantId; brandId: BrandId }) => ({
      ...ref,
      provider: 'meta_ads' as const,
      externalAccount: 'act_1234567890',
      historyStart: '2025-11-11' as LocalDate,
      actor: ACTOR,
      credential: { secret: new Secret(META_TOKEN), label: 'Meta act_1234567890 (read)' },
    });

    it('seals the token into the vault with the connection; nothing stores it in plain text', async () => {
      const ref = await newBrand();
      const sealing = createConnectionsStore({
        db,
        ids,
        now: () => new Date('2026-12-11T04:00:00Z'),
        vaultKey: keys.publicKey,
      });
      const created = await sealing.create(metaInput(ref));
      expect(created).toMatchObject({ ok: true, value: { provider: 'meta_ads' } });
      if (!created.ok) return;
      expect(JSON.stringify(created.value)).not.toContain(META_TOKEN);

      const stored = await withClient(adminUrl, async (client) => {
        const connection = await client.query<{ credential_id: string | null }>(
          'SELECT credential_id FROM analytics.connections WHERE id = $1',
          [created.value.id],
        );
        const credential = await client.query<{
          provider: string;
          purpose: string;
          key_id: string;
          ciphertext: Buffer;
        }>(
          'SELECT provider, purpose, key_id, ciphertext FROM vault.credentials WHERE tenant_id = $1',
          [ref.tenantId],
        );
        const audit = await client.query<{ action: string }>(
          'SELECT action FROM core.audit_events WHERE tenant_id = $1 ORDER BY action',
          [ref.tenantId],
        );
        const anywhere = await client.query<{ hits: string }>(
          `SELECT count(*)::text AS hits FROM vault.credentials c
            WHERE c.tenant_id = $1
              AND (position($2::bytea IN c.ciphertext) > 0 OR c.label LIKE '%' || $3 || '%')`,
          [ref.tenantId, Buffer.from(META_TOKEN), META_TOKEN],
        );
        return { connection, credential, audit, anywhere };
      });
      expect(stored.credential.rows).toHaveLength(1);
      expect(stored.credential.rows[0]).toMatchObject({
        provider: 'meta_ads',
        purpose: 'read',
        key_id: 'test-1',
      });
      expect(stored.anywhere.rows[0]?.hits).toBe('0');
      expect(stored.connection.rows[0]?.credential_id).toEqual(expect.any(String));
      expect(stored.audit.rows.map((row) => row.action)).toEqual([
        'analytics.connection_created',
        'vault.credential_stored',
      ]);

      // The worker reveals it through the vault, in the tenant's scope, and that is audited too.
      const reader = createVaultCredentialReader({
        db,
        keys: keys.privateKeys,
        ids,
        clock: new ManualClock('2026-12-11T05:00:00Z'),
      });
      const revealed = await reader.reveal(
        { tenantId: ref.tenantId, credentialId: stored.connection.rows[0]?.credential_id ?? '' },
        { connectionId: created.value.id, workflowId: 'analytics-sync-test' },
      );
      expect(revealed.ok && revealed.value.reveal()).toBe(META_TOKEN);
      const reveals = await withClient(adminUrl, (client) =>
        client.query(
          "SELECT count(*)::int AS n FROM core.audit_events WHERE tenant_id = $1 AND action = 'vault.credential_decrypted'",
          [ref.tenantId],
        ),
      );
      expect(reveals.rows).toEqual([{ n: 1 }]);
    });

    it('cannot reveal another tenant’s credential', async () => {
      const owner = await newBrand();
      const other = await newBrand();
      const sealing = createConnectionsStore({
        db,
        ids,
        now: () => new Date('2026-12-11T04:00:00Z'),
        vaultKey: keys.publicKey,
      });
      const created = await sealing.create(metaInput(owner));
      if (!created.ok) throw created.error;
      const credentialId = await withClient(adminUrl, async (client) => {
        const result = await client.query<{ credential_id: string }>(
          'SELECT credential_id FROM analytics.connections WHERE id = $1',
          [created.value.id],
        );
        return result.rows[0]?.credential_id ?? '';
      });
      const reader = createVaultCredentialReader({
        db,
        keys: keys.privateKeys,
        ids,
        clock: new ManualClock('2026-12-11T05:00:00Z'),
      });
      const revealed = await reader.reveal(
        { tenantId: other.tenantId, credentialId },
        { connectionId: created.value.id, workflowId: 'analytics-sync-test' },
      );
      expect(revealed).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    });

    it('refuses a token without a vault key and leaves nothing behind', async () => {
      const ref = await newBrand();
      const result = await store.create(metaInput(ref));
      expect(result).toMatchObject({ ok: false, error: { code: 'CONFIG_INVALID' } });
      const left = await withClient(adminUrl, async (client) => {
        const connections = await client.query(
          'SELECT 1 FROM analytics.connections WHERE tenant_id = $1',
          [ref.tenantId],
        );
        const credentials = await client.query(
          'SELECT 1 FROM vault.credentials WHERE tenant_id = $1',
          [ref.tenantId],
        );
        return (connections.rowCount ?? 0) + (credentials.rowCount ?? 0);
      });
      expect(left).toBe(0);
    });
  });
});
