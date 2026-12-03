/** Owned-audience reads (ADR 0035 §2) against PostgreSQL 17 with the real migrations and RLS. */
import { randomBytes, randomUUID } from 'node:crypto';
import { createDatabase, type Database } from '@agency-os/db';
import { uuidV7Generator, type TenantId } from '@agency-os/kernel';
import { withClient } from '@agency-os/testing';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { BrandId } from '../src/domain/connection.js';
import type { LocalDate } from '../src/domain/local-date.js';
import { createAudienceDataStore } from '../src/infrastructure/kysely-audience-data-store.js';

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
  dims: { channel?: string; device?: string; page?: string } = {},
) {
  await admin((client) =>
    client.query(
      `INSERT INTO analytics.ga4_daily
         (tenant_id, connection_id, date, channel_group, source, medium, campaign, landing_page, device,
          sessions, total_users, new_users, engaged_sessions, key_events, revenue_minor, currency, sync_run_id)
       VALUES ($1, $2, $3, $10, 'instagram', 'social', $4, $5, $11, $6, 1, 1, 0, $7, $8, 'THB', $9)`,
      [
        brand.tenantId,
        connectionId,
        date,
        campaign,
        dims.page ?? `/${randomUUID()}`,
        values.sessions,
        values.keyEvents,
        values.revenue,
        randomUUID(),
        dims.channel ?? 'Organic Social',
        dims.device ?? 'mobile',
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

describe('audience data store (PostgreSQL)', () => {
  let db: Database;
  const range = { from: d('2026-11-01'), to: d('2026-11-30') };

  beforeAll(() => {
    db = createDatabase({
      connectionString: appUrl,
      applicationName: 'audience-data-tests',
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

  it('sums Search Console queries over the range, ignoring case, most impressions first', async () => {
    const brand = await newBrand();
    const connection = await newConnection(brand, 'search_console');
    await searchFact(brand, connection, '2026-11-01', 'Sound Bath ราคา', 60);
    await searchFact(brand, connection, '2026-11-30', 'sound bath ราคา', 40);
    await searchFact(brand, connection, '2026-11-15', 'ชามร้อง', 70);
    await searchFact(brand, connection, '2026-10-31', 'sound bath ราคา', 999); // before the range
    await searchFact(brand, connection, '2026-12-01', 'ชามร้อง', 999); // after the range
    const revoked = await newConnection(brand, 'search_console', { status: 'revoked' });
    await searchFact(brand, revoked, '2026-11-10', 'revoked query', 500);
    const other = await newBrand(brand.tenantId);
    await searchFact(other, await newConnection(other, 'search_console'), '2026-11-10', 'x', 900);

    const store = createAudienceDataStore({ db });
    expect(await store.searchQueries(brand, range, 10)).toEqual([
      { query: 'sound bath ราคา', impressions: 100, clicks: 10 },
      { query: 'ชามร้อง', impressions: 70, clicks: 7 },
    ]);
    expect(await store.searchQueries(brand, range, 1)).toHaveLength(1);
  });

  it('breaks GA4 sessions and key events down by channel, device and landing page', async () => {
    const brand = await newBrand();
    const connection = await newConnection(brand, 'ga4');
    const values = { sessions: 10, keyEvents: 2, revenue: 0 };
    await ga4Fact(brand, connection, '2026-11-02', '(organic)', values, {
      channel: 'Organic Search',
      device: 'desktop',
      page: '/b2b',
    });
    await ga4Fact(brand, connection, '2026-11-03', '(organic)', values, {
      channel: 'Organic Search',
      device: 'mobile',
      page: '/b2b',
    });
    await ga4Fact(brand, connection, '2026-11-04', 'ct-0123456789ab', values, {
      channel: 'Organic Social',
      device: 'mobile',
      page: '/home',
    });
    await ga4Fact(brand, connection, '2026-12-04', 'x', {
      sessions: 999,
      keyEvents: 9,
      revenue: 0,
    });

    const breakdown = await createAudienceDataStore({ db }).ga4Breakdown(brand, range, 10);
    expect(breakdown).toEqual({
      channels: [
        { value: 'Organic Search', sessions: 20, keyEvents: 4 },
        { value: 'Organic Social', sessions: 10, keyEvents: 2 },
      ],
      devices: [
        { value: 'mobile', sessions: 20, keyEvents: 4 },
        { value: 'desktop', sessions: 10, keyEvents: 2 },
      ],
      landingPages: [
        { value: '/b2b', sessions: 20, keyEvents: 4 },
        { value: '/home', sessions: 10, keyEvents: 2 },
      ],
    });
  });

  it('totals Meta campaigns by spend over the range', async () => {
    const brand = await newBrand();
    const connection = await newConnection(brand, 'meta_ads');
    await metaFact(brand, connection, '2026-11-05', 'Leads B2C', 3);
    await metaFact(brand, connection, '2026-11-06', 'Leads B2C', 2);
    await metaFact(brand, connection, '2026-11-06', 'Awareness', 0);
    await metaFact(brand, connection, '2026-12-06', 'Awareness', 50);

    const campaigns = await createAudienceDataStore({ db }).metaCampaigns(brand, range, 10);
    expect(campaigns).toEqual([
      {
        campaignName: 'Leads B2C',
        impressions: 200,
        clicks: 20,
        leads: 5,
        spendMinor: 10_000,
        currency: 'THB',
      },
      {
        campaignName: 'Awareness',
        impressions: 100,
        clicks: 10,
        leads: 0,
        spendMinor: 5_000,
        currency: 'THB',
      },
    ]);
  });

  it('never reads another tenant’s rows', async () => {
    const brand = await newBrand();
    const intruder = await newBrand();
    await searchFact(brand, await newConnection(brand, 'search_console'), '2026-11-10', 'q', 10);
    const store = createAudienceDataStore({ db });
    expect(
      await store.searchQueries({ tenantId: intruder.tenantId, brandId: brand.brandId }, range, 10),
    ).toEqual([]);
  });
});
