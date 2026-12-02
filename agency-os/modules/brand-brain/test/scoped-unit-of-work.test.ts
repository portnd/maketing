/**
 * Brand Brain inside another module's transaction (ADR 0038): a document added through the scoped
 * unit of work commits and rolls back with that transaction, with its audit and outbox records.
 */
import type { Embedder } from '@agency-os/agent-runtime';
import { createDatabase, withAccessScope, type Database } from '@agency-os/db';
import { AppError, err, uuidV7Generator } from '@agency-os/kernel';
import { ManualClock } from '@agency-os/testing';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createBrandBrainService } from '../src/application/brand-brain-service.js';
import type { BrandId } from '../src/domain/document.js';
import {
  createKyselyBrandBrainUnitOfWork,
  createScopedBrandBrainUnitOfWork,
} from '../src/infrastructure/kysely-brand-brain.js';
import { admin, auditActions, doc, newTenant, outboxEvents, user, type Tenant } from './support.js';

const { appUrl } = inject('postgres');
const clock = new ManualClock('2026-12-02T03:00:00.000Z');

/** Adding a document never embeds; an embedder that is called is a bug. */
const refusingEmbedder: Embedder = {
  embed: () => Promise.resolve(err(new AppError('INTERNAL', 'not used'))),
};

const documentsOf = (tenant: Tenant) =>
  admin(async (client) => {
    const result = await client.query<{ title: string }>(
      'SELECT title FROM brand_brain.documents WHERE tenant_id = $1 ORDER BY created_at',
      [tenant.tenantId],
    );
    return result.rows.map((row) => row.title);
  });

describe('scoped Brand Brain unit of work', () => {
  let db: Database;
  let tenant: Tenant;
  let brandId: BrandId;

  beforeAll(async () => {
    db = createDatabase({
      connectionString: appUrl,
      applicationName: 'brand-brain-scoped-tests',
      maxConnections: 2,
      connectionTimeoutMs: 5_000,
      idleTimeoutMs: 1_000,
      statementTimeoutMs: 10_000,
      lockTimeoutMs: 5_000,
      idleInTransactionTimeoutMs: 10_000,
      tls: 'disabled',
    });
    tenant = await newTenant();
    const created = await createBrandBrainService({
      uow: createKyselyBrandBrainUnitOfWork(db, uuidV7Generator),
      embedder: refusingEmbedder,
      ids: uuidV7Generator,
      clock,
    }).createBrand({ tenantId: tenant.tenantId, actor: user(tenant), name: 'Sound Studio' });
    if (!created.ok) throw created.error;
    brandId = created.value.id;
  });

  afterAll(async () => {
    await db.destroy();
  });

  const serviceIn = (trx: Parameters<typeof createScopedBrandBrainUnitOfWork>[0]) =>
    createBrandBrainService({
      uow: createScopedBrandBrainUnitOfWork(
        trx,
        { tenantId: tenant.tenantId, userId: tenant.userId },
        uuidV7Generator,
      ),
      embedder: refusingEmbedder,
      ids: uuidV7Generator,
      clock,
    });

  it('adds a document with its audit and outbox records when the enclosing transaction commits', async () => {
    const added = await withAccessScope(
      db,
      { tenantId: tenant.tenantId, userId: tenant.userId },
      (trx) =>
        serviceIn(trx).addDocument({
          tenantId: tenant.tenantId,
          brandId,
          actor: user(tenant),
          document: doc({ kind: 'faq', title: 'Parking FAQ', text: 'จอดรถได้ที่ชั้น B1' }),
        }),
    );
    expect(added.ok && added.value.created).toBe(true);
    expect(await documentsOf(tenant)).toContain('Parking FAQ');
    expect(await auditActions(tenant.tenantId)).toContain('brand_document.added');
    expect((await outboxEvents(tenant.tenantId)).map((event) => event.event_type)).toContain(
      'brand_document.added',
    );
  });

  it('rolls the document back with the enclosing transaction', async () => {
    const attempt = withAccessScope(db, { tenantId: tenant.tenantId }, async (trx) => {
      const added = await serviceIn(trx).addDocument({
        tenantId: tenant.tenantId,
        brandId,
        actor: user(tenant),
        document: doc({ title: 'Rolled back', text: 'ไม่ควรถูกเก็บ' }),
      });
      expect(added.ok).toBe(true);
      throw new Error('the approval failed');
    });
    await expect(attempt).rejects.toThrow('the approval failed');
    expect(await documentsOf(tenant)).not.toContain('Rolled back');
  });

  it.each([
    ['another tenant', () => ({ tenantId: uuidV7Generator.next<'TenantId'>() })],
    [
      'another user',
      () => ({ tenantId: tenant.tenantId, userId: uuidV7Generator.next<'UserId'>() }),
    ],
  ])('refuses to run for %s than the transaction is bound to', async (_name, scope) => {
    await withAccessScope(db, { tenantId: tenant.tenantId }, (trx) => {
      const uow = createScopedBrandBrainUnitOfWork(
        trx,
        { tenantId: tenant.tenantId, userId: tenant.userId },
        uuidV7Generator,
      );
      expect(() => uow.run(scope(), () => Promise.resolve(undefined))).toThrow(
        'Brand Brain scope differs from the enclosing transaction',
      );
      return Promise.resolve();
    });
  });
});
