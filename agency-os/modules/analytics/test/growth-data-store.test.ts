/** Growth Content Loop reads against PostgreSQL 17 with the real migrations and RLS (ADR 0040). */
import { randomBytes, randomUUID } from 'node:crypto';
import { createDatabase, type Database } from '@agency-os/db';
import { uuidV7Generator, type TenantId } from '@agency-os/kernel';
import { withClient } from '@agency-os/testing';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { BrandId } from '../src/domain/connection.js';
import type { LocalDate } from '../src/domain/local-date.js';
import { createGrowthDataStore } from '../src/infrastructure/kysely-growth-data-store.js';

const { adminUrl, appUrl } = inject('postgres');
const ids = uuidV7Generator;
const d = (value: string) => value as LocalDate;

interface Brand {
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
}

const admin = <T>(work: Parameters<typeof withClient<T>>[1]) => withClient(adminUrl, work);

async function newBrand(tenantId?: TenantId): Promise<Brand> {
  const tenant = tenantId ?? ids.next<'TenantId'>();
  const brandId = ids.next<'BrandId'>();
  await admin(async (client) => {
    if (tenantId === undefined) {
      await client.query('INSERT INTO core.tenants (id, slug, name) VALUES ($1, $2, $2)', [
        tenant,
        `gr-${randomBytes(5).toString('hex')}`,
      ]);
    }
    await client.query('INSERT INTO brand_brain.brands (id, tenant_id, name) VALUES ($1, $2, $3)', [
      brandId,
      tenant,
      `Brand ${randomBytes(3).toString('hex')}`,
    ]);
  });
  return { tenantId: tenant, brandId };
}

async function newConnection(
  brand: Brand,
  provider: 'search_console' | 'ga4' | 'meta_ads',
  options: { status?: string; syncedThrough?: string | null } = {},
): Promise<string> {
  const connectionId = ids.next();
  await admin(async (client) => {
    let credentialId: string | null = null;
    if (provider === 'meta_ads') {
      credentialId = ids.next();
      await client.query(
        `INSERT INTO vault.credentials (id, tenant_id, provider, purpose, label, key_id, wrapped_key, iv,
                                        ciphertext, auth_tag, rotate_after, created_by_type, created_by_id)
         VALUES ($1, $2, 'meta_ads', 'read', 'test', 'k1', $3, $4, $5, $6, now() + interval '90 days',
                 'system', 'test')`,
        [
          credentialId,
          brand.tenantId,
          randomBytes(384),
          randomBytes(12),
          randomBytes(32),
          randomBytes(16),
        ],
      );
    }
    const account =
      provider === 'search_console'
        ? `sc-domain:${randomBytes(4).toString('hex')}.co.th`
        : provider === 'ga4'
          ? `properties/${String(randomBytes(3).readUIntBE(0, 3))}`
          : `act_${String(randomBytes(3).readUIntBE(0, 3))}`;
    await client.query(
      `INSERT INTO analytics.connections
         (id, tenant_id, brand_id, provider, external_account, history_start, status, synced_through,
          credential_id)
       VALUES ($1, $2, $3, $4, $5, '2026-01-01', $6, $7, $8)`,
      [
        connectionId,
        brand.tenantId,
        brand.brandId,
        provider,
        account,
        options.status ?? 'active',
        options.syncedThrough === undefined ? '2026-11-30' : options.syncedThrough,
        credentialId,
      ],
    );
  });
  return connectionId;
}

async function searchFact(
  brand: Brand,
  connectionId: string,
  date: string,
  query: string,
  impressions: number,
) {
  await admin((client) =>
    client.query(
      `INSERT INTO analytics.search_console_daily
         (tenant_id, connection_id, date, page, query, country, device, clicks, impressions, position, sync_run_id)
       VALUES ($1, $2, $3, $4, $5, 'tha', 'MOBILE', $6, $7, 3, $8)`,
      [
        brand.tenantId,
        connectionId,
        date,
        `https://a.co/${randomUUID()}`,
        query,
        Math.floor(impressions / 10),
        impressions,
        randomUUID(),
      ],
    ),
  );
}

async function ga4Fact(
  brand: Brand,
  connectionId: string,
  date: string,
  campaign: string,
  values: { sessions: number; keyEvents: number; revenue: number },
) {
  await admin((client) =>
    client.query(
      `INSERT INTO analytics.ga4_daily
         (tenant_id, connection_id, date, channel_group, source, medium, campaign, landing_page, device,
          sessions, total_users, new_users, engaged_sessions, key_events, revenue_minor, currency, sync_run_id)
       VALUES ($1, $2, $3, 'Organic Social', 'instagram', 'social', $4, $5, 'mobile', $6, 1, 1, 0, $7, $8, 'THB', $9)`,
      [
        brand.tenantId,
        connectionId,
        date,
        campaign,
        `/${randomUUID()}`,
        values.sessions,
        values.keyEvents,
        values.revenue,
        randomUUID(),
      ],
    ),
  );
}

async function metaFact(
  brand: Brand,
  connectionId: string,
  date: string,
  name: string,
  leads: number,
) {
  await admin((client) =>
    client.query(
      `INSERT INTO analytics.meta_ads_daily
         (tenant_id, connection_id, date, campaign_id, campaign_name, impressions, clicks, spend_minor,
          currency, leads, purchases, purchase_value_minor, sync_run_id)
       VALUES ($1, $2, $3, $4, $5, 100, 10, 5000, 'THB', $6, 0, 0, $7)`,
      [
        brand.tenantId,
        connectionId,
        date,
        String(randomBytes(4).readUInt32BE(0)),
        name,
        leads,
        randomUUID(),
      ],
    ),
  );
}

describe('growth data store (PostgreSQL)', () => {
  let db: Database;

  beforeAll(() => {
    db = createDatabase({
      connectionString: appUrl,
      applicationName: 'growth-data-tests',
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

  it('lists brands with an active, synced Search Console connection at their earliest synced day', async () => {
    const brand = await newBrand();
    const second = await newBrand(brand.tenantId);
    const third = await newBrand(brand.tenantId);
    await newConnection(brand, 'search_console', { syncedThrough: '2026-11-30' });
    await newConnection(brand, 'search_console', { syncedThrough: '2026-11-28' });
    await newConnection(second, 'search_console', { status: 'paused' });
    await newConnection(third, 'search_console', { syncedThrough: null });
    await newConnection(third, 'ga4');
    const store = createGrowthDataStore({ db });
    expect(await store.searchConsoleBrands(brand.tenantId)).toEqual([
      { brandId: brand.brandId, syncedThrough: '2026-11-28' },
    ]);
  });

  it('sums each query over the last 7 days and the 28 before, ignoring case', async () => {
    const brand = await newBrand();
    const connection = await newConnection(brand, 'search_console');
    // Recent window for end 2026-11-30: 11-24..11-30; baseline: 10-27..11-23.
    await searchFact(brand, connection, '2026-11-30', 'Sound Bath', 60);
    await searchFact(brand, connection, '2026-11-24', 'sound bath', 40);
    await searchFact(brand, connection, '2026-11-23', 'sound bath', 20);
    await searchFact(brand, connection, '2026-10-27', 'sound bath', 20);
    await searchFact(brand, connection, '2026-10-26', 'sound bath', 999); // before the baseline
    await searchFact(brand, connection, '2026-12-01', 'sound bath', 999); // after the end
    await searchFact(brand, connection, '2026-11-29', 'ชามร้อง', 5);
    await searchFact(brand, connection, '2026-11-10', 'old topic', 300);
    const other = await newBrand(brand.tenantId);
    const otherConnection = await newConnection(other, 'search_console');
    await searchFact(other, otherConnection, '2026-11-30', 'sound bath', 500);

    const store = createGrowthDataStore({ db });
    const end = d('2026-11-30');
    expect(
      await store.searchQueryWindows(brand, { end, minRecentImpressions: 10, limit: 10 }),
    ).toEqual([
      {
        query: 'sound bath',
        recentImpressions: 100,
        recentClicks: 10,
        baselineImpressions: 40,
        baselineClicks: 4,
      },
    ]);
    expect(
      await store.searchQueryWindows(brand, {
        end,
        minRecentImpressions: 10,
        queries: ['old topic', 'ชามร้อง'],
        limit: 10,
      }),
    ).toEqual([
      {
        query: 'ชามร้อง',
        recentImpressions: 5,
        recentClicks: 0,
        baselineImpressions: 0,
        baselineClicks: 0,
      },
      {
        query: 'old topic',
        recentImpressions: 0,
        recentClicks: 0,
        baselineImpressions: 300,
        baselineClicks: 30,
      },
    ]);
  });

  it('reads GA4 days of content campaigns and Meta days of campaigns naming one', async () => {
    const brand = await newBrand();
    const ga4 = await newConnection(brand, 'ga4');
    const meta = await newConnection(brand, 'meta_ads');
    await ga4Fact(brand, ga4, '2026-11-20', 'CT-0123456789ab', {
      sessions: 10,
      keyEvents: 2,
      revenue: 50_000,
    });
    await ga4Fact(brand, ga4, '2026-11-20', 'ct-0123456789ab', {
      sessions: 5,
      keyEvents: 1,
      revenue: 0,
    });
    await ga4Fact(brand, ga4, '2026-11-21', 'summer_sale', {
      sessions: 99,
      keyEvents: 9,
      revenue: 0,
    });
    await ga4Fact(brand, ga4, '2026-12-05', 'ct-0123456789ab', {
      sessions: 7,
      keyEvents: 7,
      revenue: 0,
    });
    await metaFact(brand, meta, '2026-11-22', 'Boost ct-0123456789ab', 3);
    await metaFact(brand, meta, '2026-11-22', 'Brand awareness', 8);
    const store = createGrowthDataStore({ db });
    const range = { from: d('2026-11-01'), to: d('2026-11-30') };
    expect(await store.contentCampaignDays(brand, range, 100)).toEqual([
      {
        date: '2026-11-20',
        campaign: 'ct-0123456789ab',
        sessions: 15,
        keyEvents: 3,
        revenueMinor: 50_000,
        currency: 'THB',
      },
    ]);
    expect(await store.metaCampaignDays(brand, range, 100)).toEqual([
      {
        date: '2026-11-22',
        campaignName: 'Boost ct-0123456789ab',
        leads: 3,
        spendMinor: 5000,
        currency: 'THB',
      },
    ]);
    const stranger = await newBrand();
    expect(await store.contentCampaignDays({ ...stranger }, range, 100)).toEqual([]);
  });
});
