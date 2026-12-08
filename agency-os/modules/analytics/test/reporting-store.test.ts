/** Reporting Engine stores against PostgreSQL 17 with the real migrations and RLS (ADR 0034). */
import { randomBytes, randomUUID } from 'node:crypto';
import { createDatabase, type Database } from '@agency-os/db';
import { uuidV7Generator, type TenantId, type UserId } from '@agency-os/kernel';
import { withClient } from '@agency-os/testing';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { DetectedAnomaly } from '../src/domain/anomaly-detection.js';
import type { BrandId } from '../src/domain/connection.js';
import type { LocalDate } from '../src/domain/local-date.js';
import {
  ANOMALY_DETECTED_EVENT,
  createAnomalyStore,
  createWeeklyReportStore,
} from '../src/infrastructure/kysely-reporting-store.js';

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

const admin = <T>(work: Parameters<typeof withClient<T>>[1]) => withClient(adminUrl, work);

async function newTenant(): Promise<TenantId> {
  const tenantId = ids.next<'TenantId'>();
  await admin((client) =>
    client.query('INSERT INTO core.tenants (id, slug, name) VALUES ($1, $2, $2)', [
      tenantId,
      `rep-${randomBytes(5).toString('hex')}`,
    ]),
  );
  return tenantId;
}

async function newBrand(tenantId?: TenantId): Promise<Brand> {
  const tenant = tenantId ?? (await newTenant());
  const brandId = ids.next<'BrandId'>();
  await admin((client) =>
    client.query('INSERT INTO brand_brain.brands (id, tenant_id, name) VALUES ($1, $2, $3)', [
      brandId,
      tenant,
      `Brand ${randomBytes(3).toString('hex')}`,
    ]),
  );
  return { tenantId: tenant, brandId };
}

async function newUser(): Promise<UserId> {
  const userId = ids.next<'UserId'>();
  const tag = randomBytes(5).toString('hex');
  await admin((client) =>
    client.query(
      'INSERT INTO core.users (id, idp_subject, email, display_name) VALUES ($1, $2, $3, $4)',
      [userId, `idp|${tag}`, `${tag}@example.com`, 'Strategist'],
    ),
  );
  return userId;
}

async function newConnection(
  brand: Brand,
  provider: 'search_console' | 'ga4' | 'meta_ads',
  options: { status?: string; syncedThrough?: string | null } = {},
): Promise<string> {
  const connectionId = ids.next<'ConnectionId'>();
  const account =
    provider === 'search_console'
      ? `sc-domain:${randomBytes(4).toString('hex')}.co.th`
      : provider === 'ga4'
        ? `properties/${String(Math.floor(Math.random() * 1e9))}`
        : `act_${String(Math.floor(Math.random() * 1e9))}`;
  await admin(async (client) => {
    // Meta connections need their vault row (opaque bytes here).
    let credentialId: string | null = null;
    if (provider === 'meta_ads') {
      credentialId = ids.next<'CredentialId'>();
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

async function searchFact(brand: Brand, connectionId: string, date: string, clicks: number) {
  await admin((client) =>
    client.query(
      `INSERT INTO analytics.search_console_daily
         (tenant_id, connection_id, date, page, query, country, device, clicks, impressions, position, sync_run_id)
       VALUES ($1, $2, $3, 'https://a.co/', $4, 'tha', 'MOBILE', $5, $6, 3, $7)`,
      [brand.tenantId, connectionId, date, randomUUID(), clicks, clicks * 10, randomUUID()],
    ),
  );
}

/** A Search Console site total for the day (anonymised queries included). */
async function searchTotal(
  brand: Brand,
  connectionId: string,
  date: string,
  clicks: number,
  impressions: number,
) {
  await admin((client) =>
    client.query(
      `INSERT INTO analytics.search_console_site_daily
         (tenant_id, connection_id, date, clicks, impressions, position, sync_run_id)
       VALUES ($1, $2, $3, $4, $5, 12.3, $6)`,
      [brand.tenantId, connectionId, date, clicks, impressions, randomUUID()],
    ),
  );
}

async function ga4Fact(
  brand: Brand,
  connectionId: string,
  date: string,
  values: {
    channel?: string;
    sessions: number;
    keyEvents?: number;
    revenue?: number;
    currency?: string;
  },
) {
  await admin((client) =>
    client.query(
      `INSERT INTO analytics.ga4_daily
         (tenant_id, connection_id, date, channel_group, source, medium, campaign, landing_page, device,
          sessions, total_users, new_users, engaged_sessions, key_events, revenue_minor, currency, sync_run_id)
       VALUES ($1, $2, $3, $4, 'google', 'organic', '(not set)', $5, 'mobile', $6, 1, 1, 0, $7, $8, $9, $10)`,
      [
        brand.tenantId,
        connectionId,
        date,
        values.channel ?? 'Organic Search',
        `/${randomUUID()}`,
        values.sessions,
        values.keyEvents ?? 0,
        values.revenue ?? 0,
        values.currency ?? 'THB',
        randomUUID(),
      ],
    ),
  );
}

async function metaFact(
  brand: Brand,
  connectionId: string,
  date: string,
  values: { campaignId: string; name: string; spend: number; leads?: number; purchases?: number },
) {
  await admin((client) =>
    client.query(
      `INSERT INTO analytics.meta_ads_daily
         (tenant_id, connection_id, date, campaign_id, campaign_name, impressions, clicks, spend_minor,
          currency, leads, purchases, purchase_value_minor, sync_run_id)
       VALUES ($1, $2, $3, $4, $5, 100, 10, $6, 'THB', $7, $8, 0, $9)`,
      [
        brand.tenantId,
        connectionId,
        date,
        values.campaignId,
        values.name,
        values.spend,
        values.leads ?? 0,
        values.purchases ?? 0,
        randomUUID(),
      ],
    ),
  );
}

function anomaly(brand: Brand, overrides: Partial<DetectedAnomaly> = {}): DetectedAnomaly {
  return {
    brandId: brand.brandId,
    metric: 'sessions',
    date: d('2026-11-30'),
    value: 0,
    expected: 100,
    deviationPct: -100,
    zScore: -20,
    baselineSize: 8,
    direction: 'down',
    severity: 'critical',
    currency: null,
    ...overrides,
  };
}

const RUN = {
  workflowId: 'reporting-anomaly-scan-test',
  detectedAt: new Date('2026-12-02T02:00:00Z'),
};

describe('reporting stores (PostgreSQL)', () => {
  let app: Database;
  let scheduler: Database;
  let anomalies: ReturnType<typeof createAnomalyStore>;
  let weekly: ReturnType<typeof createWeeklyReportStore>;

  beforeAll(() => {
    app = database(appUrl, 'reporting-store-tests');
    scheduler = database(relayUrl, 'reporting-scheduler-tests');
    anomalies = createAnomalyStore({ db: app, scheduler, ids });
    weekly = createWeeklyReportStore({ db: app });
  });

  afterAll(async () => {
    await app.destroy();
    await scheduler.destroy();
  });

  describe('daily totals', () => {
    it('sums each metric per brand and day across connections, with money in its currency', async () => {
      const brand = await newBrand();
      const sc = await newConnection(brand, 'search_console');
      const ga4 = await newConnection(brand, 'ga4');
      const meta = await newConnection(brand, 'meta_ads');
      const other = await newBrand(brand.tenantId);
      const otherGa4 = await newConnection(other, 'ga4');
      await searchFact(brand, sc, '2026-11-02', 3);
      await searchFact(brand, sc, '2026-11-02', 4);
      await ga4Fact(brand, ga4, '2026-11-02', { sessions: 10, keyEvents: 1, revenue: 150_00 });
      await ga4Fact(brand, ga4, '2026-11-02', { sessions: 5, revenue: -50_00 });
      await ga4Fact(other, otherGa4, '2026-11-02', { sessions: 999 });
      await metaFact(brand, meta, '2026-11-02', {
        campaignId: '1',
        name: 'A',
        spend: 300_00,
        leads: 2,
      });
      await ga4Fact(brand, ga4, '2026-12-05', { sessions: 999 });

      const points = await weekly.dailyTotals(brand.tenantId, {
        brandId: brand.brandId,
        activeOnly: false,
        range: { from: d('2026-11-01'), to: d('2026-11-30') },
      });
      const byMetric = Object.fromEntries(points.map((point) => [point.metric, point]));
      expect(byMetric).toMatchObject({
        search_clicks: {
          brandId: brand.brandId,
          metric: 'search_clicks',
          date: '2026-11-02',
          value: 7,
          currency: null,
        },
        search_impressions: { value: 70, currency: null },
        sessions: { value: 15, currency: null },
        key_events: { value: 1 },
        revenue: { value: 100_00, currency: 'THB' },
        meta_spend: { value: 300_00, currency: 'THB' },
        meta_leads: { value: 2, currency: null },
        meta_purchases: { value: 0 },
      });
      expect(Object.keys(byMetric)).toHaveLength(8);

      const tenantWide = await anomalies.dailyTotals(brand.tenantId, {
        activeOnly: true,
        range: { from: d('2026-11-01'), to: d('2026-11-30') },
      });
      expect(
        tenantWide
          .filter((point) => point.metric === 'sessions')
          .map((point) => point.value)
          .sort((a, b) => a - b),
      ).toEqual([15, 999]);
    });

    it('counts search from the site totals, else the query rows on a day without one', async () => {
      const brand = await newBrand();
      const sc = await newConnection(brand, 'search_console');
      const paused = await newConnection(brand, 'search_console', { status: 'paused' });
      // Nov 2: the query rows (7 clicks, 70 impressions) leave out anonymised queries.
      await searchFact(brand, sc, '2026-11-02', 3);
      await searchFact(brand, sc, '2026-11-02', 4);
      await searchTotal(brand, sc, '2026-11-02', 9, 443);
      // Nov 3: not synced with totals yet.
      await searchFact(brand, sc, '2026-11-03', 2);
      // Nov 4: anonymised queries only.
      await searchTotal(brand, sc, '2026-11-04', 1, 30);
      await searchTotal(brand, paused, '2026-11-02', 100, 1_000);

      const series = async (metric: string, activeOnly: boolean) =>
        (
          await anomalies.dailyTotals(brand.tenantId, {
            brandId: brand.brandId,
            activeOnly,
            range: { from: d('2026-11-01'), to: d('2026-11-30') },
          })
        )
          .filter((point) => point.metric === metric)
          .map((point) => [point.date, point.value])
          .sort(([a], [b]) => String(a).localeCompare(String(b)));
      expect(await series('search_impressions', true)).toEqual([
        ['2026-11-02', 443],
        ['2026-11-03', 20],
        ['2026-11-04', 30],
      ]);
      expect(await series('search_clicks', true)).toEqual([
        ['2026-11-02', 9],
        ['2026-11-03', 2],
        ['2026-11-04', 1],
      ]);
      // The paused connection counts when asked for every connection.
      expect((await series('search_impressions', false))[0]).toEqual(['2026-11-02', 1_443]);
    });

    it("never reads another tenant's site totals, even by its brand id", async () => {
      const mine = await newBrand();
      const theirs = await newBrand();
      const connection = await newConnection(theirs, 'search_console');
      await searchTotal(theirs, connection, '2026-11-02', 3, 443);
      const points = await anomalies.dailyTotals(mine.tenantId, {
        brandId: theirs.brandId,
        activeOnly: false,
        range: { from: d('2026-11-01'), to: d('2026-11-30') },
      });
      expect(points).toEqual([]);
    });

    it('leaves out paused connections when asked for active ones only', async () => {
      const brand = await newBrand();
      const active = await newConnection(brand, 'ga4');
      const paused = await newConnection(brand, 'ga4', { status: 'paused' });
      await ga4Fact(brand, active, '2026-11-02', { sessions: 10 });
      await ga4Fact(brand, paused, '2026-11-02', { sessions: 5 });
      const query = {
        brandId: brand.brandId,
        range: { from: d('2026-11-01'), to: d('2026-11-30') },
      };
      const sessions = async (activeOnly: boolean) =>
        (await anomalies.dailyTotals(brand.tenantId, { ...query, activeOnly })).find(
          (point) => point.metric === 'sessions',
        )?.value;
      expect(await sessions(true)).toBe(10);
      expect(await sessions(false)).toBe(15);
    });

    it("never reads another tenant's facts, even by its brand id", async () => {
      const mine = await newBrand();
      const theirs = await newBrand();
      const connection = await newConnection(theirs, 'ga4');
      await ga4Fact(theirs, connection, '2026-11-02', { sessions: 10 });
      const points = await anomalies.dailyTotals(mine.tenantId, {
        brandId: theirs.brandId,
        activeOnly: false,
        range: { from: d('2026-11-01'), to: d('2026-11-30') },
      });
      expect(points).toEqual([]);
    });
  });

  describe('scan inputs', () => {
    it('lists only active connections with their progress', async () => {
      const brand = await newBrand();
      await newConnection(brand, 'ga4', { syncedThrough: null });
      await newConnection(brand, 'meta_ads', { status: 'paused' });
      expect(await anomalies.activeConnections(brand.tenantId)).toEqual([
        {
          brandId: brand.brandId,
          provider: 'ga4',
          historyStart: '2026-01-01',
          syncedThrough: null,
        },
      ]);
    });

    it('pages through the tenants that have active connections, as the scheduler role', async () => {
      const withActive = await newBrand();
      await newConnection(withActive, 'ga4');
      await newConnection(withActive, 'search_console');
      const onlyPaused = await newBrand();
      await newConnection(onlyPaused, 'ga4', { status: 'paused' });
      const all: TenantId[] = [];
      let after: TenantId | undefined;
      for (;;) {
        const page = await anomalies.listScanTenants({
          ...(after !== undefined && { after }),
          limit: 2,
        });
        all.push(...page);
        if (page.length < 2) break;
        after = page.at(-1);
      }
      expect(all).toContain(withActive.tenantId);
      expect(all).not.toContain(onlyPaused.tenantId);
      expect(new Set(all).size).toBe(all.length);
      expect([...all].sort()).toEqual(all);
    });

    it('fails closed without the scheduler connection (the API has none)', async () => {
      const apiStore = createAnomalyStore({ db: app, ids });
      await expect(apiStore.listScanTenants({ limit: 1 })).rejects.toMatchObject({
        code: 'CONFIG_INVALID',
      });
    });
  });

  describe('anomalies', () => {
    it('records each anomaly once with one outbox event of ids only', async () => {
      const brand = await newBrand();
      const first = await anomalies.recordAnomalies(
        brand.tenantId,
        [
          anomaly(brand),
          anomaly(brand, {
            metric: 'revenue',
            currency: 'THB',
            value: 900_000,
            expected: 300_000,
            deviationPct: 200,
            direction: 'up',
          }),
        ],
        RUN,
      );
      expect(first).toHaveLength(2);
      const again = await anomalies.recordAnomalies(
        brand.tenantId,
        [anomaly(brand), anomaly(brand, { date: d('2026-11-29') })],
        RUN,
      );
      expect(again).toHaveLength(1);

      const events = await admin((client) =>
        client.query<{ aggregate_id: string; event_type: string; payload: unknown }>(
          'SELECT aggregate_id, event_type, payload FROM core.outbox_events WHERE tenant_id = $1 ORDER BY id',
          [brand.tenantId],
        ),
      );
      expect(events.rows.map((row) => row.aggregate_id)).toEqual([...first, ...again]);
      expect(events.rows[0]).toEqual({
        aggregate_id: first[0],
        event_type: ANOMALY_DETECTED_EVENT,
        payload: { anomalyId: first[0], brandId: brand.brandId },
      });
      const stored = await anomalies.listAnomalies(brand, { limit: 10 });
      expect(stored.map((row) => [row.metric, row.date])).toEqual([
        ['sessions', '2026-11-29'],
        ['revenue', '2026-11-30'],
        ['sessions', '2026-11-30'],
      ]);
      expect(stored[1]).toMatchObject({
        brandId: brand.brandId,
        value: 900_000,
        expected: 300_000,
        deviationPct: 200,
        zScore: -20,
        baselineSize: 8,
        direction: 'up',
        severity: 'critical',
        currency: 'THB',
        status: 'open',
        acknowledgedBy: null,
        acknowledgedAt: null,
        createdAt: RUN.detectedAt,
      });
    });

    it("refuses an anomaly for another tenant's brand", async () => {
      const mine = await newBrand();
      const theirs = await newBrand();
      await expect(
        anomalies.recordAnomalies(mine.tenantId, [anomaly(theirs)], RUN),
      ).rejects.toMatchObject({ code: '23503' });
    });

    it.each([
      ['a money metric without currency', { metric: 'revenue' as const, currency: null }],
      ['a direction against the values', { direction: 'up' as const }],
      [
        'a change percent with nothing expected',
        { expected: 0, value: 30, direction: 'up' as const },
      ],
      ['an infinite z-score', { zScore: Number.POSITIVE_INFINITY }],
    ])('rejects %s at the database', async (_case, overrides) => {
      const brand = await newBrand();
      await expect(
        anomalies.recordAnomalies(brand.tenantId, [anomaly(brand, overrides)], RUN),
      ).rejects.toBeDefined();
    });

    it('lists newest first, filters by status and pages by id', async () => {
      const brand = await newBrand();
      const user = await newUser();
      const recorded = await anomalies.recordAnomalies(
        brand.tenantId,
        ['2026-11-24', '2026-11-25', '2026-11-26'].map((date) => anomaly(brand, { date: d(date) })),
        RUN,
      );
      const [oldest, middle, newest] = recorded;
      if (oldest === undefined || middle === undefined || newest === undefined) throw new Error();
      await anomalies.acknowledge(
        { ...brand, anomalyId: middle },
        { userId: user, at: new Date() },
      );

      const open = await anomalies.listAnomalies(brand, { status: 'open', limit: 10 });
      expect(open.map((row) => row.id)).toEqual([newest, oldest]);
      const acknowledged = await anomalies.listAnomalies(brand, {
        status: 'acknowledged',
        limit: 10,
      });
      expect(acknowledged.map((row) => row.id)).toEqual([middle]);
      const page = await anomalies.listAnomalies(brand, { limit: 1, after: newest });
      expect(page.map((row) => row.id)).toEqual([middle]);
    });

    it('acknowledges once, audits it in the same transaction, and returns it unchanged after', async () => {
      const brand = await newBrand();
      const user = await newUser();
      const [id] = await anomalies.recordAnomalies(brand.tenantId, [anomaly(brand)], RUN);
      if (id === undefined) throw new Error('nothing recorded');
      const at = new Date('2026-12-02T03:00:00Z');
      const first = await anomalies.acknowledge({ ...brand, anomalyId: id }, { userId: user, at });
      expect(first).toMatchObject({
        status: 'acknowledged',
        acknowledgedBy: user,
        acknowledgedAt: at,
      });
      const second = await anomalies.acknowledge(
        { ...brand, anomalyId: id },
        { userId: user, at: new Date('2026-12-03T00:00:00Z') },
      );
      expect(second).toEqual(first);
      const audit = await admin((client) =>
        client.query<{ action: string; actor_id: string; target_id: string; metadata: unknown }>(
          'SELECT action, actor_id, target_id, metadata FROM core.audit_events WHERE tenant_id = $1',
          [brand.tenantId],
        ),
      );
      expect(audit.rows).toEqual([
        {
          action: 'analytics.anomaly_acknowledged',
          actor_id: user,
          target_id: id,
          metadata: { brand_id: brand.brandId, metric: 'sessions', date: '2026-11-30' },
        },
      ]);
    });

    it('finds nothing to acknowledge in another brand or tenant, or by an unknown id', async () => {
      const mine = await newBrand();
      const sibling = await newBrand(mine.tenantId);
      const theirs = await newBrand();
      const user = await newUser();
      const [id] = await anomalies.recordAnomalies(theirs.tenantId, [anomaly(theirs)], RUN);
      if (id === undefined) throw new Error('nothing recorded');
      const by = { userId: user, at: new Date() };
      expect(
        await anomalies.acknowledge({ ...mine, brandId: theirs.brandId, anomalyId: id }, by),
      ).toBeUndefined();
      expect(await anomalies.acknowledge({ ...sibling, anomalyId: id }, by)).toBeUndefined();
      expect(
        await anomalies.acknowledge({ ...theirs, anomalyId: ids.next<'AnomalyId'>() }, by),
      ).toBeUndefined();
      expect(
        await anomalies.listAnomalies({ ...mine, brandId: theirs.brandId }, { limit: 10 }),
      ).toEqual([]);
      const still = await anomalies.listAnomalies(theirs, { limit: 10 });
      expect(still[0]?.status).toBe('open');
    });

    it('is invisible without a tenant scope and cannot be moved to another tenant', async () => {
      const brand = await newBrand();
      const other = await newTenant();
      await anomalies.recordAnomalies(brand.tenantId, [anomaly(brand)], RUN);
      await withClient(appUrl, async (client) => {
        await client.query('BEGIN');
        try {
          const unscoped = await client.query('SELECT count(*)::int AS n FROM analytics.anomalies');
          expect(unscoped.rows[0]).toEqual({ n: 0 });
          await client.query("SELECT set_config('app.tenant_id', $1, true)", [brand.tenantId]);
          await expect(
            client.query('UPDATE analytics.anomalies SET tenant_id = $1 WHERE tenant_id = $2', [
              other,
              brand.tenantId,
            ]),
          ).rejects.toMatchObject({ code: '42501' });
        } finally {
          await client.query('ROLLBACK');
        }
      });
    });
  });

  describe('weekly report reads', () => {
    const weeks = {
      week: { start: d('2026-11-23'), end: d('2026-11-29') },
      previousWeek: { start: d('2026-11-16'), end: d('2026-11-22') },
    };

    it("lists the brand's connections with their progress", async () => {
      const brand = await newBrand();
      await newConnection(brand, 'ga4');
      await newConnection(brand, 'meta_ads', { status: 'paused', syncedThrough: null });
      const rows = await weekly.connections(brand);
      expect(rows.map((row) => [row.provider, row.status, row.syncedThrough])).toEqual([
        ['ga4', 'active', '2026-11-30'],
        ['meta_ads', 'paused', null],
      ]);
      expect(rows[0]?.externalAccount).toMatch(/^properties\//);
    });

    it('sums GA4 channels over this week and last week', async () => {
      const brand = await newBrand();
      const ga4 = await newConnection(brand, 'ga4');
      await ga4Fact(brand, ga4, '2026-11-23', { sessions: 10, keyEvents: 1, revenue: 100 });
      await ga4Fact(brand, ga4, '2026-11-29', { sessions: 5 });
      await ga4Fact(brand, ga4, '2026-11-16', { sessions: 4 });
      await ga4Fact(brand, ga4, '2026-11-15', { sessions: 999 });
      await ga4Fact(brand, ga4, '2026-11-24', { channel: 'Direct', sessions: 2 });
      expect(await weekly.channelWeeks(brand, weeks)).toEqual([
        {
          channel: 'Direct',
          currency: 'THB',
          sessions: { thisWeek: 2, lastWeek: 0 },
          keyEvents: { thisWeek: 0, lastWeek: 0 },
          revenueMinor: { thisWeek: 0, lastWeek: 0 },
        },
        {
          channel: 'Organic Search',
          currency: 'THB',
          sessions: { thisWeek: 15, lastWeek: 4 },
          keyEvents: { thisWeek: 1, lastWeek: 0 },
          revenueMinor: { thisWeek: 100, lastWeek: 0 },
        },
      ]);
    });

    it('sums Meta campaigns over both weeks under their latest name', async () => {
      const brand = await newBrand();
      const meta = await newConnection(brand, 'meta_ads');
      await metaFact(brand, meta, '2026-11-17', {
        campaignId: '7',
        name: 'Old name',
        spend: 100,
        leads: 1,
      });
      await metaFact(brand, meta, '2026-11-25', {
        campaignId: '7',
        name: 'New name',
        spend: 300,
        purchases: 2,
      });
      const rows = await weekly.campaignWeeks(brand, weeks);
      expect(rows).toEqual([
        {
          adAccount: expect.stringMatching(/^act_/) as string,
          campaignId: '7',
          campaignName: 'New name',
          currency: 'THB',
          spendMinor: { thisWeek: 300, lastWeek: 100 },
          leads: { thisWeek: 0, lastWeek: 1 },
          purchases: { thisWeek: 2, lastWeek: 0 },
        },
      ]);
    });

    it("never reads another tenant's breakdowns", async () => {
      const mine = await newBrand();
      const theirs = await newBrand();
      const ga4 = await newConnection(theirs, 'ga4');
      await ga4Fact(theirs, ga4, '2026-11-23', { sessions: 10 });
      const spoofed = { tenantId: mine.tenantId, brandId: theirs.brandId };
      expect(await weekly.channelWeeks(spoofed, weeks)).toEqual([]);
      expect(await weekly.campaignWeeks(spoofed, weeks)).toEqual([]);
      expect(await weekly.connections(spoofed)).toEqual([]);
    });
  });
});
