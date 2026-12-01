/** SEO report queries against PostgreSQL 17 with the real migrations and RLS. */
import { randomBytes } from 'node:crypto';
import { createDatabase, type Database } from '@agency-os/db';
import { uuidV7Generator, type TenantId } from '@agency-os/kernel';
import { withClient } from '@agency-os/testing';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { BrandId, ConnectionRef } from '../src/domain/connection.js';
import type { LocalDate } from '../src/domain/local-date.js';
import type { SearchConsoleFact } from '../src/domain/search-console.js';
import { createAnalyticsStore } from '../src/infrastructure/kysely-analytics-store.js';
import { createSeoReportStore } from '../src/infrastructure/kysely-seo-report-store.js';

const { adminUrl, appUrl, relayUrl } = inject('postgres');
const ids = uuidV7Generator;
const d = (value: string) => value as LocalDate;

const database = (connectionString: string, applicationName: string): Database =>
  createDatabase({
    connectionString,
    applicationName,
    maxConnections: 4,
    connectionTimeoutMs: 5_000,
    idleTimeoutMs: 1_000,
    statementTimeoutMs: 10_000,
    lockTimeoutMs: 2_000,
    idleInTransactionTimeoutMs: 10_000,
    tls: 'disabled',
  });

interface Brand {
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
}

async function newBrand(): Promise<Brand> {
  const tenantId = ids.next<'TenantId'>();
  const brandId = ids.next<'BrandId'>();
  await withClient(adminUrl, async (client) => {
    await client.query('INSERT INTO core.tenants (id, slug, name) VALUES ($1, $2, $2)', [
      tenantId,
      `seo-${randomBytes(5).toString('hex')}`,
    ]);
    await client.query('INSERT INTO brand_brain.brands (id, tenant_id, name) VALUES ($1, $2, $3)', [
      brandId,
      tenantId,
      'Brand',
    ]);
  });
  return { tenantId, brandId };
}

async function newConnection(
  brand: Brand,
  options: { provider?: string; account?: string; status?: string } = {},
): Promise<ConnectionRef> {
  const connectionId = ids.next<'ConnectionId'>();
  await withClient(adminUrl, (client) =>
    client.query(
      `INSERT INTO analytics.connections (id, tenant_id, brand_id, provider, external_account, history_start, status)
       VALUES ($1, $2, $3, $4, $5, '2026-10-01', $6)`,
      [
        connectionId,
        brand.tenantId,
        brand.brandId,
        options.provider ?? 'search_console',
        options.account ?? `sc-domain:${randomBytes(4).toString('hex')}.co.th`,
        options.status ?? 'active',
      ],
    ),
  );
  return { tenantId: brand.tenantId, connectionId };
}

const fact = (
  date: string,
  query: string,
  impressions: number,
  position: number,
  overrides: Partial<SearchConsoleFact> = {},
): SearchConsoleFact => ({
  date: d(date),
  page: 'https://je.co.th/areas/lampang/',
  query,
  country: 'tha',
  device: 'MOBILE',
  clicks: 0,
  impressions,
  position,
  ...overrides,
});

const BAND = { positionFrom: 10.5, positionTo: 20.5 };

describe('SEO report store (PostgreSQL)', () => {
  let app: Database;
  let scheduler: Database;
  let analytics: ReturnType<typeof createAnalyticsStore>;
  let store: ReturnType<typeof createSeoReportStore>;

  beforeAll(() => {
    app = database(appUrl, 'seo-report-tests');
    scheduler = database(relayUrl, 'seo-report-scheduler-tests');
    analytics = createAnalyticsStore({ app, scheduler, ids });
    store = createSeoReportStore({ db: app });
  });

  afterAll(async () => {
    await app.destroy();
    await scheduler.destroy();
  });

  const commit = (ref: ConnectionRef, start: string, end: string, facts: SearchConsoleFact[]) =>
    analytics.commitSearchConsoleWindow(ref, {
      window: { start: d(start), end: d(end) },
      workflowId: 'seo-test',
      startedAt: new Date('2026-12-01T00:00:00Z'),
      finishedAt: new Date('2026-12-01T00:00:01Z'),
      facts,
    });

  it('sums a term over days, countries and devices, weighting position by impressions', async () => {
    const brand = await newBrand();
    const ref = await newConnection(brand);
    await commit(ref, '2026-11-01', '2026-11-07', [
      // 100 impressions at 10, 300 at 14 → (1000 + 4200) / 400 = 13.
      fact('2026-11-02', 'โซล่าเซลล์ ลำปาง', 100, 10, { clicks: 3 }),
      fact('2026-11-03', 'โซล่าเซลล์ ลำปาง', 300, 14, {
        country: 'usa',
        device: 'DESKTOP',
        clicks: 1,
      }),
    ]);
    const rows = await store.searchConsolePerformance(brand, {
      window: { start: d('2026-11-01'), end: d('2026-11-07') },
      minImpressions: 1,
      ...BAND,
    });
    expect(rows).toEqual([
      {
        query: 'โซล่าเซลล์ ลำปาง',
        page: 'https://je.co.th/areas/lampang/',
        clicks: 4,
        impressions: 400,
        position: 13,
      },
    ]);
  });

  it('keeps only the position band, the window and enough impressions', async () => {
    const brand = await newBrand();
    const ref = await newConnection(brand);
    await commit(ref, '2026-11-01', '2026-11-14', [
      fact('2026-11-02', 'page one', 500, 3),
      fact('2026-11-02', 'page three', 500, 25),
      fact('2026-11-02', 'too few', 9, 12),
      fact('2026-11-02', 'edge 10.5', 20, 10.5),
      fact('2026-11-02', 'edge 20.5', 20, 20.5),
      fact('2026-11-10', 'outside the window', 500, 12),
    ]);
    const rows = await store.searchConsolePerformance(brand, {
      window: { start: d('2026-11-01'), end: d('2026-11-07') },
      minImpressions: 10,
      ...BAND,
    });
    expect(rows.map((row) => row.query)).toEqual(['edge 10.5']);
  });

  it('combines every Search Console connection of the brand, but never GA4 or another brand', async () => {
    const brand = await newBrand();
    const first = await newConnection(brand);
    const second = await newConnection(brand);
    const other = await newBrand();
    const otherRef = await newConnection(other);
    await commit(first, '2026-11-01', '2026-11-07', [fact('2026-11-02', 'shared', 50, 12)]);
    await commit(second, '2026-11-01', '2026-11-07', [fact('2026-11-03', 'shared', 50, 14)]);
    await commit(otherRef, '2026-11-01', '2026-11-07', [fact('2026-11-02', 'theirs', 500, 12)]);
    const rows = await store.searchConsolePerformance(brand, {
      window: { start: d('2026-11-01'), end: d('2026-11-07') },
      minImpressions: 1,
      ...BAND,
    });
    expect(rows).toEqual([
      expect.objectContaining({ query: 'shared', impressions: 100, position: 13 }),
    ]);
  });

  it("never reads another tenant's brand, even by its id", async () => {
    const mine = await newBrand();
    const theirs = await newBrand();
    const ref = await newConnection(theirs);
    await commit(ref, '2026-11-01', '2026-11-07', [fact('2026-11-02', 'secret', 500, 12)]);
    const spoofed = { tenantId: mine.tenantId, brandId: theirs.brandId };
    expect(await store.searchConsoleSyncedThrough(spoofed)).toBeNull();
    expect(
      await store.searchConsolePerformance(spoofed, {
        window: { start: d('2026-11-01'), end: d('2026-11-07') },
        minImpressions: 1,
        ...BAND,
      }),
    ).toEqual([]);
  });

  it('reports synced-through as the day every live Search Console connection has reached', async () => {
    const brand = await newBrand();
    expect(await store.searchConsoleSyncedThrough(brand)).toBeNull();

    const ahead = await newConnection(brand);
    const behind = await newConnection(brand);
    await newConnection(brand); // never synced: not counted
    const revoked = await newConnection(brand, { status: 'revoked' });
    const ga4 = await newConnection(brand, { provider: 'ga4', account: 'properties/1' });
    await commit(ahead, '2026-11-01', '2026-11-20', []);
    await commit(behind, '2026-11-01', '2026-11-14', []);
    await withClient(adminUrl, (client) =>
      client.query(
        "UPDATE analytics.connections SET synced_through = '2026-10-02' WHERE id = ANY($1)",
        [[revoked.connectionId, ga4.connectionId]],
      ),
    );
    expect(await store.searchConsoleSyncedThrough(brand)).toBe('2026-11-14');
  });
});
