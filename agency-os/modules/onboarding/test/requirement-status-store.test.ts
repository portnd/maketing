/** Requirement statuses against PostgreSQL 17: RLS, constraints and the audit trail. */
import { verifyAuditChain } from '@agency-os/audit';
import { createDatabase, withAccessScope, type Database } from '@agency-os/db';
import { uuidV7Generator, type TenantId } from '@agency-os/kernel';
import { withClient } from '@agency-os/testing';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { BrandId } from '../src/domain/registry.js';
import type { StatusChange } from '../src/domain/status-change.js';
import { createRequirementStatusStore } from '../src/infrastructure/kysely-requirement-status-store.js';

const { adminUrl, appUrl } = inject('postgres');
const ids = uuidV7Generator;
const ACTOR = { type: 'user' as const, id: 'user-1' };

interface Ref {
  tenantId: TenantId;
  brandId: BrandId;
}

async function newBrand(): Promise<Ref> {
  const tenantId = ids.next<'TenantId'>();
  const brandId = ids.next<'BrandId'>();
  const slug = `ob-${randomBytes(5).toString('hex')}`;
  await withClient(adminUrl, async (client) => {
    await client.query('INSERT INTO core.tenants (id, slug, name) VALUES ($1, $2, $2)', [
      tenantId,
      slug,
    ]);
    await client.query('INSERT INTO brand_brain.brands (id, tenant_id, name) VALUES ($1, $2, $3)', [
      brandId,
      tenantId,
      'Brand',
    ]);
  });
  return { tenantId, brandId };
}

const change = (overrides: Partial<StatusChange> = {}): StatusChange & { actor: typeof ACTOR } => ({
  key: 'media.approved_budget',
  status: 'requested',
  owner: 'client',
  note: null,
  evidenceUrl: null,
  actor: ACTOR,
  ...overrides,
});

const auditRows = (tenantId: TenantId) =>
  withClient(adminUrl, async (client) => {
    const result = await client.query<{
      action: string;
      target_type: string;
      target_id: string;
      metadata: unknown;
    }>(
      'SELECT action, target_type, target_id, metadata FROM core.audit_events WHERE tenant_id = $1 ORDER BY seq',
      [tenantId],
    );
    return result.rows;
  });

describe('requirement status store (PostgreSQL)', () => {
  let db: Database;
  let store: ReturnType<typeof createRequirementStatusStore>;

  beforeAll(() => {
    db = createDatabase({
      connectionString: appUrl,
      applicationName: 'onboarding-tests',
      maxConnections: 4,
      connectionTimeoutMs: 5_000,
      idleTimeoutMs: 1_000,
      statementTimeoutMs: 10_000,
      lockTimeoutMs: 2_000,
      idleInTransactionTimeoutMs: 10_000,
      tls: 'disabled',
    });
    store = createRequirementStatusStore({
      db,
      ids,
      now: () => new Date('2026-12-02T04:00:00Z'),
    });
  });

  afterAll(async () => {
    await db.destroy();
  });

  it('records a status, replaces it on the next change and audits key and status only', async () => {
    const ref = await newBrand();
    const first = await store.record(ref, change({ note: 'ถามลูกค้าทาง LINE แล้ว' }));
    expect(first).toMatchObject({
      ok: true,
      value: {
        key: 'media.approved_budget',
        status: 'requested',
        owner: 'client',
        note: 'ถามลูกค้าทาง LINE แล้ว',
        evidenceUrl: null,
      },
    });
    const second = await store.record(
      ref,
      change({
        status: 'verified',
        owner: 'agency',
        note: null,
        evidenceUrl: 'https://drive.example.com/budget.pdf',
      }),
    );
    if (!first.ok || !second.ok) throw new Error('expected both changes to be stored');
    expect(second.value.updatedAt.getTime()).toBeGreaterThanOrEqual(
      first.value.updatedAt.getTime(),
    );
    expect(await store.list(ref)).toEqual([second.value]);

    const audit = await auditRows(ref.tenantId);
    expect(audit).toEqual([
      {
        action: 'onboarding.requirement_status_changed',
        target_type: 'brand',
        target_id: ref.brandId,
        metadata: { key: 'media.approved_budget', status: 'requested' },
      },
      {
        action: 'onboarding.requirement_status_changed',
        target_type: 'brand',
        target_id: ref.brandId,
        metadata: { key: 'media.approved_budget', status: 'verified' },
      },
    ]);
    expect(JSON.stringify(audit)).not.toContain('LINE');
    const chain = await withAccessScope(db, { tenantId: ref.tenantId }, (trx) =>
      verifyAuditChain(trx, ref.tenantId),
    );
    expect(chain).toMatchObject({ ok: true });
  });

  it('lists the statuses of one brand only, by key', async () => {
    const ref = await newBrand();
    const otherBrand = ids.next<'BrandId'>();
    await withClient(adminUrl, (client) =>
      client.query('INSERT INTO brand_brain.brands (id, tenant_id, name) VALUES ($1, $2, $3)', [
        otherBrand,
        ref.tenantId,
        'Other',
      ]),
    );
    await store.record(ref, change({ key: 'booking.services' }));
    await store.record(ref, change({ key: 'booking.availability' }));
    await store.record({ ...ref, brandId: otherBrand }, change({ key: 'booking.providers' }));
    expect((await store.list(ref)).map((row) => row.key)).toEqual([
      'booking.availability',
      'booking.services',
    ]);
  });

  it('shows another tenant nothing and refuses its brand as not found', async () => {
    const mine = await newBrand();
    const theirs = await newBrand();
    await store.record(theirs, change());
    expect(await store.list({ tenantId: mine.tenantId, brandId: theirs.brandId })).toEqual([]);
    expect(
      await store.record({ tenantId: mine.tenantId, brandId: theirs.brandId }, change()),
    ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    const visible = await withAccessScope(db, { tenantId: mine.tenantId }, (trx) =>
      trx.selectFrom('onboarding.requirement_statuses').select('tenant_id').execute(),
    );
    expect(visible).toEqual([]);
  });

  it('refuses an unknown brand as not found', async () => {
    const ref = await newBrand();
    expect(await store.record({ ...ref, brandId: ids.next<'BrandId'>() }, change())).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
  });

  it('cannot write a row for another tenant, even through the application role directly', async () => {
    const mine = await newBrand();
    const theirs = await newBrand();
    const attempt = withAccessScope(db, { tenantId: mine.tenantId }, (trx) =>
      trx
        .insertInto('onboarding.requirement_statuses')
        .values({
          tenant_id: theirs.tenantId,
          brand_id: theirs.brandId,
          requirement_key: 'booking.services',
          status: 'provided',
          owner: 'client',
          updated_by_type: 'user',
          updated_by_id: 'user-1',
        })
        .execute(),
    );
    await expect(attempt).rejects.toThrow(/row-level security/);
  });

  describe('constraints', () => {
    const insert = async (ref: Ref, columns: Record<string, string | null>) => {
      const values = {
        requirement_key: 'booking.services',
        status: 'provided',
        owner: 'client',
        note: null,
        evidence_url: null,
        updated_by_type: 'user',
        updated_by_id: 'user-1',
        ...columns,
      };
      await withClient(adminUrl, (client) =>
        client.query(
          `INSERT INTO onboarding.requirement_statuses
             (tenant_id, brand_id, requirement_key, status, owner, note, evidence_url, updated_by_type, updated_by_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [
            ref.tenantId,
            ref.brandId,
            values.requirement_key,
            values.status,
            values.owner,
            values.note,
            values.evidence_url,
            values.updated_by_type,
            values.updated_by_id,
          ],
        ),
      );
    };

    it.each([
      [{ requirement_key: 'Booking.services' }, 'requirement_statuses_key_format'],
      [{ requirement_key: 'booking' }, 'requirement_statuses_key_format'],
      [{ status: 'done' }, 'requirement_statuses_status_valid'],
      [{ owner: 'vendor' }, 'requirement_statuses_owner_valid'],
      [{ note: '' }, 'requirement_statuses_note_length'],
      [{ note: 'ก'.repeat(1001) }, 'requirement_statuses_note_length'],
      [{ evidence_url: 'http://example.com' }, 'requirement_statuses_evidence_url_https'],
      [{ evidence_url: 'https://exa mple.com' }, 'requirement_statuses_evidence_url_https'],
      [
        { evidence_url: `https://example.com/${'a'.repeat(2048)}` },
        'requirement_statuses_evidence_url_https',
      ],
      [{ status: 'verified' }, 'requirement_statuses_verified_has_evidence'],
      [{ updated_by_type: 'robot' }, 'requirement_statuses_updated_by_type_valid'],
      [{ updated_by_id: '' }, 'requirement_statuses_updated_by_id_length'],
    ])('rejects %o (%s)', async (columns, constraint) => {
      const ref = await newBrand();
      await expect(insert(ref, columns)).rejects.toThrow(constraint);
    });

    it('accepts verified with a note or a link, and keeps one row per brand and key', async () => {
      const ref = await newBrand();
      await insert(ref, { status: 'verified', note: 'เห็นแล้ว' });
      await insert(ref, {
        requirement_key: 'booking.providers',
        status: 'verified',
        evidence_url: 'https://example.com/p',
      });
      await expect(insert(ref, {})).rejects.toThrow('requirement_statuses_pkey');
    });

    it('refuses to delete a brand that has recorded statuses', async () => {
      const ref = await newBrand();
      await insert(ref, {});
      await expect(
        withClient(adminUrl, (client) =>
          client.query('DELETE FROM brand_brain.brands WHERE id = $1', [ref.brandId]),
        ),
      ).rejects.toThrow('requirement_statuses_brand_fk');
    });

    it('does not let the application role delete statuses', async () => {
      const ref = await newBrand();
      await insert(ref, {});
      const attempt = withAccessScope(db, { tenantId: ref.tenantId }, (trx) =>
        trx.deleteFrom('onboarding.requirement_statuses').execute(),
      );
      await expect(attempt).rejects.toThrow(/permission denied/);
    });
  });
});
