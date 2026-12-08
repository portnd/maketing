/** Query rankings against PostgreSQL 17 with the real migrations and RLS. */
import { randomBytes } from 'node:crypto';
import { createDatabase, type Database } from '@agency-os/db';
import { uuidV7Generator, type TenantId } from '@agency-os/kernel';
import { withClient } from '@agency-os/testing';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { MAX_RANKING_ROWS } from '../src/application/search-ranking.js';
import type { BrandId, ConnectionRef } from '../src/domain/connection.js';
import type { LocalDate } from '../src/domain/local-date.js';
import type { SearchConsoleFact } from '../src/domain/search-console.js';
import { createAnalyticsStore } from '../src/infrastructure/kysely-analytics-store.js';
import { createSearchRankingStore } from '../src/infrastructure/kysely-search-ranking-store.js';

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
      `rank-${randomBytes(5).toString('hex')}`,
    ]);
    await client.query('INSERT INTO brand_brain.brands (id, tenant_id, name) VALUES ($1, $2, $3)', [
      brandId,
      tenantId,
      'Brand',
    ]);
  });
  return { tenantId, brandId };
}

async function newConnection(brand: Brand, status = 'active'): Promise<ConnectionRef> {
  const connectionId = ids.next<'ConnectionId'>();
  await withClient(adminUrl, (client) =>
    client.query(
      `INSERT INTO analytics.connections (id, tenant_id, brand_id, provider, external_account, history_start, status)
       VALUES ($1, $2, $3, 'search_console', $4, '2026-10-01', $5)`,
      [
        connectionId,
        brand.tenantId,
        brand.brandId,
        `sc-domain:${randomBytes(4).toString('hex')}.co.th`,
        status,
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
  page: 'https://brand.example/',
  query,
  country: 'tha',
  device: 'MOBILE',
  clicks: 1,
  impressions,
  position,
  ...overrides,
});

describe('search ranking store (PostgreSQL)', () => {
  let app: Database;
  let scheduler: Database;
  let analytics: ReturnType<typeof createAnalyticsStore>;
  const store = () => createSearchRankingStore({ db: app });

  beforeAll(() => {
    app = database(appUrl, 'ranking-tests');
    scheduler = database(relayUrl, 'ranking-scheduler-tests');
    analytics = createAnalyticsStore({ app, scheduler, ids });
  });

  afterAll(async () => {
    await app.destroy();
    await scheduler.destroy();
  });

  const commit = (ref: ConnectionRef, facts: SearchConsoleFact[]) =>
    analytics.commitSearchConsoleWindow(ref, {
      window: { start: d('2026-11-01'), end: d('2026-11-07') },
      workflowId: 'ranking-test',
      startedAt: new Date('2026-12-01T00:00:00Z'),
      finishedAt: new Date('2026-12-01T00:00:01Z'),
      totals: [],
      facts,
    });

  const range = { from: d('2026-11-01'), to: d('2026-11-07') };

  it('ranks lower-cased queries by impressions, weighting position by them', async () => {
    const brand = await newBrand();
    await commit(await newConnection(brand), [
      fact('2026-11-02', 'Sound Bath', 100, 10),
      fact('2026-11-03', 'sound bath', 300, 14, { page: 'https://brand.example/a', clicks: 2 }),
      fact('2026-11-03', 'gong bath', 50, 3),
      fact('2026-11-03', 'zero', 0, 50, { clicks: 0 }),
    ]);
    expect(await store().queryRankings(brand, range, { limit: 10 })).toEqual([
      { query: 'sound bath', clicks: 3, impressions: 400, position: 13 },
      { query: 'gong bath', clicks: 1, impressions: 50, position: 3 },
    ]);
  });

  it('keeps only the asked queries, the window, active connections and the brand', async () => {
    const brand = await newBrand();
    const other = await newBrand();
    await commit(await newConnection(brand), [
      fact('2026-11-02', 'sound bath', 100, 5),
      fact('2026-11-02', 'gong bath', 100, 7),
    ]);
    await commit(await newConnection(brand, 'revoked'), [fact('2026-11-02', 'sound bath', 900, 1)]);
    await commit(await newConnection(other), [fact('2026-11-02', 'sound bath', 900, 1)]);
    expect(
      await store().queryRankings(brand, range, { queries: ['SOUND BATH', 'missing'], limit: 10 }),
    ).toEqual([{ query: 'sound bath', clicks: 1, impressions: 100, position: 5 }]);
    expect(
      await store().queryRankings(
        brand,
        { from: d('2026-11-03'), to: d('2026-11-07') },
        { limit: 10 },
      ),
    ).toEqual([]);
    expect(await store().queryRankings(brand, range, { queries: [], limit: 10 })).toEqual([]);
    expect(await store().queryRankings(brand, range, { limit: 0 })).toEqual([]);
    expect(await store().queryRankings(brand, range, { limit: 1 })).toHaveLength(1);
    expect(MAX_RANKING_ROWS).toBe(5_000);
  });
});
