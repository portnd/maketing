/** The vault against PostgreSQL 17 with the real migrations, RLS and audit log. */
import { createPrivateKey, createPublicKey } from 'node:crypto';
import { randomBytes } from 'node:crypto';
import { Secret } from '@agency-os/config';
import { createDatabase, withAccessScope, type Database } from '@agency-os/db';
import { uuidV7Generator, type TenantId } from '@agency-os/kernel';
import { ManualClock, withClient } from '@agency-os/testing';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import {
  generateVaultKey,
  revealCredential,
  revokeCredential,
  rewrapCredentials,
  storeCredential,
  type CredentialId,
  type VaultPrivateKeys,
  type VaultPublicKey,
} from '../src/index.js';

const { adminUrl, appUrl } = inject('postgres');
const clock = new ManualClock('2026-12-01T03:00:00.000Z');
const ids = uuidV7Generator;
const SECRET = 'EAAGtest-system-user-token-0123456789';

function keyPair(keyId: string): { publicKey: VaultPublicKey; opener: VaultPrivateKeys } {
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
    opener: new Map([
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

async function newTenant(): Promise<TenantId> {
  const id = ids.next<'TenantId'>();
  const slug = `vault-${randomBytes(5).toString('hex')}`;
  await withClient(adminUrl, (client) =>
    client.query('INSERT INTO core.tenants (id, slug, name) VALUES ($1, $2, $3)', [id, slug, slug]),
  );
  return id;
}

describe('credential vault (PostgreSQL)', () => {
  let db: Database;
  const k1 = keyPair('k1');
  const k2 = keyPair('k2');
  const bothKeys: VaultPrivateKeys = new Map([...k1.opener, ...k2.opener]);
  const actor = { type: 'user' as const, id: 'user-1' };
  const worker = { type: 'system' as const, id: 'worker' };

  beforeAll(() => {
    db = createDatabase({
      connectionString: appUrl,
      applicationName: 'vault-tests',
      maxConnections: 4,
      connectionTimeoutMs: 5_000,
      idleTimeoutMs: 1_000,
      statementTimeoutMs: 10_000,
      lockTimeoutMs: 2_000,
      idleInTransactionTimeoutMs: 10_000,
      tls: 'disabled',
    });
  });

  afterAll(async () => {
    await db.destroy();
  });

  const inTenant = <T>(tenantId: TenantId, fn: Parameters<typeof withAccessScope<T>>[2]) =>
    withAccessScope(db, { tenantId }, fn);

  async function store(tenantId: TenantId, secret = SECRET): Promise<CredentialId> {
    const stored = await inTenant(tenantId, (trx) =>
      storeCredential(
        trx,
        {
          tenantId,
          provider: 'meta',
          purpose: 'read',
          label: ' Meta (ads_read) ',
          secret: new Secret(secret),
          createdBy: actor,
        },
        { ids, clock, key: k1.publicKey },
      ),
    );
    if (!stored.ok) throw stored.error;
    return stored.value;
  }

  it('stores a credential that only the private key holder can read back', async () => {
    const tenantId = await newTenant();
    const credentialId = await store(tenantId);

    const revealed = await inTenant(tenantId, (trx) =>
      revealCredential(
        trx,
        { tenantId, credentialId },
        { actor: worker, reason: 'sync meta_ads' },
        { ids, clock, keys: k1.opener },
      ),
    );
    expect(revealed.ok).toBe(true);
    if (!revealed.ok) return;
    expect(revealed.value.secret.reveal()).toBe(SECRET);
    expect(revealed.value).toMatchObject({ provider: 'meta', purpose: 'read' });
    expect(JSON.stringify(revealed.value)).not.toContain(SECRET);

    const row = await withClient(adminUrl, (client) =>
      client.query<{ label: string; rotate_after: Date; stored: string }>(
        "SELECT label, rotate_after, encode(ciphertext, 'escape') || encode(wrapped_key, 'escape') AS stored FROM vault.credentials WHERE id = $1",
        [credentialId],
      ),
    );
    expect(row.rows[0]?.label).toBe('Meta (ads_read)');
    expect(row.rows[0]?.rotate_after.toISOString()).toBe('2027-03-01T03:00:00.000Z');
    expect(row.rows[0]?.stored).not.toContain('EAAG');
  });

  it('audits storing and every decryption, without the secret', async () => {
    const tenantId = await newTenant();
    const credentialId = await store(tenantId);
    await inTenant(tenantId, (trx) =>
      revealCredential(
        trx,
        { tenantId, credentialId },
        { actor: worker, reason: 'sync' },
        { ids, clock, keys: k1.opener },
      ),
    );
    const events = await withClient(adminUrl, (client) =>
      client.query<{
        action: string;
        actor_id: string;
        target_type: string;
        target_id: string;
        metadata: unknown;
      }>(
        `SELECT action, actor_id, target_type, target_id, metadata
           FROM core.audit_events WHERE tenant_id = $1 ORDER BY seq`,
        [tenantId],
      ),
    );
    expect(events.rows).toEqual([
      {
        action: 'vault.credential_stored',
        actor_id: 'user-1',
        target_type: 'credential',
        target_id: credentialId,
        metadata: { provider: 'meta', purpose: 'read' },
      },
      {
        action: 'vault.credential_decrypted',
        actor_id: 'worker',
        target_type: 'credential',
        target_id: credentialId,
        metadata: { provider: 'meta', purpose: 'read', reason: 'sync' },
      },
    ]);
    expect(JSON.stringify(events.rows)).not.toContain(SECRET);
  });

  it("never shows one tenant's credential to another", async () => {
    const owner = await newTenant();
    const other = await newTenant();
    const credentialId = await store(owner);
    const revealed = await inTenant(other, (trx) =>
      revealCredential(
        trx,
        { tenantId: other, credentialId },
        { actor: worker, reason: 'x' },
        { ids, clock, keys: k1.opener },
      ),
    );
    expect(revealed).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    const visible = await inTenant(other, (trx) =>
      trx.selectFrom('vault.credentials').select('id').where('id', '=', credentialId).execute(),
    );
    expect(visible).toEqual([]);
  });

  it('does not decrypt a ciphertext copied onto another credential row', async () => {
    const tenantId = await newTenant();
    const victim = await store(tenantId, 'write-token-of-the-victim');
    const attacker = await store(tenantId, 'something-else');
    await withClient(adminUrl, (client) =>
      client.query(
        `UPDATE vault.credentials t SET wrapped_key = s.wrapped_key, iv = s.iv, ciphertext = s.ciphertext, auth_tag = s.auth_tag
           FROM vault.credentials s WHERE s.id = $1 AND t.id = $2`,
        [victim, attacker],
      ),
    );
    const revealed = await inTenant(tenantId, (trx) =>
      revealCredential(
        trx,
        { tenantId, credentialId: attacker },
        { actor: worker, reason: 'x' },
        { ids, clock, keys: k1.opener },
      ),
    );
    expect(revealed).toMatchObject({ ok: false, error: { code: 'INTERNAL' } });
  });

  it('refuses to decrypt after revocation, and records it once', async () => {
    const tenantId = await newTenant();
    const credentialId = await store(tenantId);
    const revoke = () =>
      inTenant(tenantId, (trx) =>
        revokeCredential(
          trx,
          { tenantId, credentialId },
          { actor, reason: ' client removed partner access ' },
          { ids, clock },
        ),
      );
    expect(await revoke()).toEqual({ ok: true, value: undefined });
    expect(await revoke()).toEqual({ ok: true, value: undefined });

    const revealed = await inTenant(tenantId, (trx) =>
      revealCredential(
        trx,
        { tenantId, credentialId },
        { actor: worker, reason: 'x' },
        { ids, clock, keys: k1.opener },
      ),
    );
    expect(revealed).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    const revoked = await withClient(adminUrl, (client) =>
      client.query(
        "SELECT count(*)::int AS n FROM core.audit_events WHERE tenant_id = $1 AND action = 'vault.credential_revoked'",
        [tenantId],
      ),
    );
    expect(revoked.rows[0]).toEqual({ n: 1 });
  });

  it('reports revoking an unknown credential, and requires a reason', async () => {
    const tenantId = await newTenant();
    const unknown = ids.next<'CredentialId'>();
    expect(
      await inTenant(tenantId, (trx) =>
        revokeCredential(
          trx,
          { tenantId, credentialId: unknown },
          { actor, reason: 'x' },
          { ids, clock },
        ),
      ),
    ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    const credentialId = await store(tenantId);
    expect(
      await inTenant(tenantId, (trx) =>
        revokeCredential(trx, { tenantId, credentialId }, { actor, reason: '  ' }, { ids, clock }),
      ),
    ).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', details: { field: 'reason' } },
    });
  });

  it.each([
    ['provider', { provider: 'Meta Ads' }],
    ['label', { label: '   ' }],
    ['label', { label: 'x'.repeat(201) }],
    ['secret', { secret: new Secret('') }],
    ['secret', { secret: new Secret('x'.repeat(32 * 1024 + 1)) }],
    ['purpose', { purpose: 'admin' as 'read' }],
  ])('validates the %s before storing anything', async (field, change) => {
    const tenantId = await newTenant();
    const stored = await inTenant(tenantId, (trx) =>
      storeCredential(
        trx,
        {
          tenantId,
          provider: 'meta',
          purpose: 'read',
          label: 'x',
          secret: new Secret('s'),
          createdBy: actor,
          ...change,
        },
        { ids, clock, key: k1.publicKey },
      ),
    );
    expect(stored).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', details: { field } },
    });
  });

  it('stores what the table allows at its limits: 200-character labels and 32 KiB secrets', async () => {
    const tenantId = await newTenant();
    const secret = 'ก'.repeat(10_922) + 'xx'; // 32768 UTF-8 bytes
    const label = '🔑'.repeat(200); // 200 characters for char_length, 400 UTF-16 units
    const stored = await inTenant(tenantId, (trx) =>
      storeCredential(
        trx,
        {
          tenantId,
          provider: 'meta',
          purpose: 'write',
          label,
          secret: new Secret(secret),
          createdBy: actor,
        },
        { ids, clock, key: k1.publicKey },
      ),
    );
    if (!stored.ok) throw stored.error;
    const revealed = await inTenant(tenantId, (trx) =>
      revealCredential(
        trx,
        { tenantId, credentialId: stored.value },
        { actor: worker, reason: 'x' },
        { ids, clock, keys: k1.opener },
      ),
    );
    expect(revealed.ok && revealed.value.secret.reveal()).toBe(secret);
    expect(revealed).toMatchObject({ ok: true, value: { purpose: 'write' } });
  });

  it('stores nothing without a valid actor to audit', async () => {
    const tenantId = await newTenant();
    expect(
      await inTenant(tenantId, (trx) =>
        storeCredential(
          trx,
          {
            tenantId,
            provider: 'meta',
            purpose: 'read',
            label: 'x',
            secret: new Secret('s'),
            createdBy: { type: 'user', id: '' },
          },
          { ids, clock, key: k1.publicKey },
        ),
      ),
    ).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', details: { field: 'createdBy' } },
    });
    const rows = await withClient(adminUrl, (client) =>
      client.query('SELECT count(*)::int AS n FROM vault.credentials WHERE tenant_id = $1', [
        tenantId,
      ]),
    );
    expect(rows.rows[0]).toEqual({ n: 0 });
  });

  it('reveals nothing when the decryption cannot be audited', async () => {
    const tenantId = await newTenant();
    const credentialId = await store(tenantId);
    await expect(
      inTenant(tenantId, (trx) =>
        revealCredential(
          trx,
          { tenantId, credentialId },
          { actor: { type: 'system', id: '' }, reason: 'x' },
          { ids, clock, keys: k1.opener },
        ),
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('keeps a credential active when its revocation cannot be audited', async () => {
    const tenantId = await newTenant();
    const credentialId = await store(tenantId);
    await expect(
      inTenant(tenantId, (trx) =>
        revokeCredential(
          trx,
          { tenantId, credentialId },
          { actor: { type: 'user', id: '' }, reason: 'x' },
          { ids, clock },
        ),
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const revealed = await inTenant(tenantId, (trx) =>
      revealCredential(
        trx,
        { tenantId, credentialId },
        { actor: worker, reason: 'x' },
        { ids, clock, keys: k1.opener },
      ),
    );
    expect(revealed.ok).toBe(true);
  });

  it('moves credentials to a new vault key in batches, and they still decrypt', async () => {
    const tenantId = await newTenant();
    const first = await store(tenantId, 'token-one');
    const second = await store(tenantId, 'token-two');

    const rewrap = () =>
      inTenant(tenantId, (trx) =>
        rewrapCredentials(trx, tenantId, k2.publicKey, { ids, clock, keys: bothKeys, limit: 1 }),
      );
    expect(await rewrap()).toEqual({ ok: true, value: 1 });
    expect(await rewrap()).toEqual({ ok: true, value: 1 });
    expect(await rewrap()).toEqual({ ok: true, value: 0 });

    for (const [credentialId, secret] of [
      [first, 'token-one'],
      [second, 'token-two'],
    ] as const) {
      const revealed = await inTenant(tenantId, (trx) =>
        revealCredential(
          trx,
          { tenantId, credentialId },
          { actor: worker, reason: 'x' },
          { ids, clock, keys: k2.opener },
        ),
      );
      expect(revealed.ok && revealed.value.secret.reveal()).toBe(secret);
    }
  });

  it('stops a rewrap when an old key is missing', async () => {
    const tenantId = await newTenant();
    await store(tenantId);
    const result = await inTenant(tenantId, (trx) =>
      rewrapCredentials(trx, tenantId, k2.publicKey, {
        ids,
        clock,
        keys: k2.opener,
        limit: 10,
      }),
    );
    expect(result).toMatchObject({ ok: false, error: { code: 'CONFIG_INVALID' } });
  });
});
