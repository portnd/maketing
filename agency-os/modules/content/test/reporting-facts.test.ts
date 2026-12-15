/** Content counts for the progress reports (ADR 0052) against PostgreSQL 17. */
import { createDatabase, type Database } from '@agency-os/db';
import { uuidV7Generator } from '@agency-os/kernel';
import { withClient } from '@agency-os/testing';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createContentReportingFacts } from '../src/infrastructure/kysely-reporting-facts.js';

const { adminUrl, appUrl } = inject('postgres');
const ids = uuidV7Generator;

async function newBrand() {
  const tenantId = ids.next<'TenantId'>();
  const brandId = ids.next<'BrandId'>();
  await withClient(adminUrl, async (client) => {
    await client.query('INSERT INTO core.tenants (id, slug, name) VALUES ($1, $2, $2)', [
      tenantId,
      `cr-${randomBytes(5).toString('hex')}`,
    ]);
    await client.query('INSERT INTO brand_brain.brands (id, tenant_id, name) VALUES ($1, $2, $3)', [
      brandId,
      tenantId,
      'Brand',
    ]);
  });
  return { tenantId, brandId };
}

const item = (
  brand: { tenantId: string; brandId: string },
  createdAt: string,
  publishedAt: string | null,
) =>
  withClient(adminUrl, (client) =>
    client.query(
      `INSERT INTO content.items (id, tenant_id, brand_id, format, channel, audience, language, title, status,
         published_at, live_url, created_by_type, created_by_id, created_at)
       VALUES ($1, $2, $3, 'caption', 'instagram', 'b2c', 'th', 'Post', $4, $5, $6, 'agent', 'chat', $7)`,
      [
        ids.next(),
        brand.tenantId,
        brand.brandId,
        publishedAt === null ? 'idea' : 'archived',
        publishedAt,
        publishedAt === null ? null : 'https://www.instagram.com/p/abc',
        createdAt,
      ],
    ),
  );

describe('content reporting facts', () => {
  let db: Database;
  beforeAll(() => {
    db = createDatabase({
      connectionString: appUrl,
      applicationName: 'content-reporting-facts',
      maxConnections: 2,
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

  it('counts what was published in Bangkok days, and since when it knows', async () => {
    const brand = await newBrand();
    const facts = createContentReportingFacts(db);
    const range = { from: '2026-12-01', to: '2026-12-07' };
    expect(await facts.activity(brand, range)).toEqual({ trackedFrom: null, published: 0 });
    await item(brand, '2026-12-02T03:00:00Z', null);
    // Created on the 3rd but marked published back on 30 Nov, 23:30 Bangkok.
    await item(brand, '2026-12-03T03:00:00Z', '2026-11-30T16:30:00Z');
    // 00:30 on 1 Dec and 23:59 on 7 Dec in Bangkok.
    await item(brand, '2026-12-03T03:00:00Z', '2026-11-30T17:30:00Z');
    await item(brand, '2026-12-03T03:00:00Z', '2026-12-07T16:59:00Z');
    await item(brand, '2026-12-03T03:00:00Z', '2026-12-07T17:00:00Z');
    expect(await facts.activity(brand, range)).toEqual({ trackedFrom: '2026-11-30', published: 2 });
    const other = await newBrand();
    expect(
      await facts.activity({ tenantId: other.tenantId, brandId: brand.brandId }, range),
    ).toEqual({
      trackedFrom: null,
      published: 0,
    });
  });
});
