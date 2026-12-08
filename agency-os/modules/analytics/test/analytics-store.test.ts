/** The analytics store and the agents' read path against PostgreSQL 17 with the real migrations. */
import { randomBytes } from 'node:crypto';
import { createDatabase, withAccessScope, type Database } from '@agency-os/db';
import { uuidV7Generator, type TenantId } from '@agency-os/kernel';
import { createLoginRole, withClient } from '@agency-os/testing';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { BrandId, ConnectionRef } from '../src/domain/connection.js';
import type { LocalDate } from '../src/domain/local-date.js';
import type { Ga4Fact } from '../src/domain/ga4.js';
import type { MetaAdsFact } from '../src/domain/meta-ads.js';
import type { SearchConsoleFact } from '../src/domain/search-console.js';
import { runAgentQuery } from '../src/infrastructure/agent-query-runner.js';
import { createAnalyticsStore } from '../src/infrastructure/kysely-analytics-store.js';
import { createMetaAdsReportStore } from '../src/infrastructure/kysely-meta-ads-report-store.js';

const { adminUrl, appUrl, relayUrl } = inject('postgres');
const ids = uuidV7Generator;
const d = (value: string) => value as LocalDate;

function database(connectionString: string, applicationName: string): Database {
  return createDatabase({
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
}

async function newConnection(status = 'active'): Promise<ConnectionRef> {
  const tenantId = ids.next<'TenantId'>();
  const brandId = ids.next<'BrandId'>();
  const connectionId = ids.next<'ConnectionId'>();
  const slug = `an-${randomBytes(5).toString('hex')}`;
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
    await client.query(
      `INSERT INTO analytics.connections (id, tenant_id, brand_id, provider, external_account, history_start, status, last_error)
       VALUES ($1, $2, $3, 'search_console', 'sc-domain:example.com', '2026-11-01', $4, $5)`,
      [connectionId, tenantId, brandId, status, status === 'needs_attention' ? 'x' : null],
    );
  });
  return { tenantId, connectionId };
}

const fact = (date: string, page: string, clicks = 1): SearchConsoleFact => ({
  date: d(date),
  page,
  query: 'sound healing กรุงเทพ',
  country: 'tha',
  device: 'MOBILE',
  clicks,
  impressions: 10,
  position: 2.5,
});

const ga4Fact = (date: string, landingPage: string, sessions = 4): Ga4Fact => ({
  date: d(date),
  channelGroup: 'Organic Search',
  source: 'google',
  medium: 'organic',
  campaign: '(organic)',
  landingPage,
  device: 'mobile',
  sessions,
  totalUsers: 3,
  newUsers: 2,
  engagedSessions: 2,
  keyEvents: 1,
  revenueMinor: 350_000,
  currency: 'THB',
});

const metaFact = (date: string, campaignId: string, spendMinor = 125_050): MetaAdsFact => ({
  date: d(date),
  campaignId,
  campaignName: `Campaign ${campaignId}`,
  impressions: 1_200,
  clicks: 40,
  spendMinor,
  currency: 'THB',
  leads: 3,
  purchases: 1,
  purchaseValueMinor: 450_000,
});

/** Turns a connection into a Meta one, with the vault row the schema requires (opaque bytes). */
async function asMetaConnection(ref: ConnectionRef, account = 'act_42'): Promise<void> {
  const credentialId = ids.next<'CredentialId'>();
  await withClient(adminUrl, async (client) => {
    await client.query(
      `INSERT INTO vault.credentials (id, tenant_id, provider, purpose, label, key_id, wrapped_key, iv,
                                      ciphertext, auth_tag, rotate_after, created_by_type, created_by_id)
       VALUES ($1, $2, 'meta_ads', 'read', 'test', 'k1', $3, $4, $5, $6, now() + interval '90 days',
               'system', 'test')`,
      [
        credentialId,
        ref.tenantId,
        randomBytes(384),
        randomBytes(12),
        randomBytes(32),
        randomBytes(16),
      ],
    );
    await client.query(
      "UPDATE analytics.connections SET provider = 'meta_ads', external_account = $3, credential_id = $2 WHERE id = $1",
      [ref.connectionId, credentialId, account],
    );
  });
}

const outcome = (start: string, end: string) => ({
  window: { start: d(start), end: d(end) },
  workflowId: 'analytics-sync-test',
  startedAt: new Date('2026-12-11T04:00:00Z'),
  finishedAt: new Date('2026-12-11T04:00:05Z'),
});

describe('analytics store (PostgreSQL)', () => {
  let app: Database;
  let scheduler: Database;
  let store: ReturnType<typeof createAnalyticsStore>;

  beforeAll(() => {
    app = database(appUrl, 'analytics-tests');
    scheduler = database(relayUrl, 'analytics-scheduler-tests');
    store = createAnalyticsStore({ app, scheduler, ids });
  });

  afterAll(async () => {
    await app.destroy();
    await scheduler.destroy();
  });

  async function facts(ref: ConnectionRef) {
    return withAccessScope(app, { tenantId: ref.tenantId }, (trx) =>
      trx
        .selectFrom('analytics.search_console_daily')
        .select(['page', 'clicks'])
        .where('connection_id', '=', ref.connectionId)
        .orderBy('page')
        .execute(),
    );
  }

  it('loads a connection with its dates as calendar dates', async () => {
    const ref = await newConnection();
    expect(await store.loadConnection(ref)).toMatchObject({
      provider: 'search_console',
      externalAccount: 'sc-domain:example.com',
      status: 'active',
      historyStart: '2026-11-01',
      syncedThrough: null,
      hasData: false,
    });
  });

  it("never loads another tenant's connection", async () => {
    const mine = await newConnection();
    const theirs = await newConnection();
    expect(
      await store.loadConnection({ tenantId: mine.tenantId, connectionId: theirs.connectionId }),
    ).toBeUndefined();
  });

  it('commits a window: facts, a run record and progress, atomically', async () => {
    const ref = await newConnection();
    await store.commitSearchConsoleWindow(ref, {
      ...outcome('2026-11-01', '2026-11-07'),
      totals: [],
      facts: [
        fact('2026-11-01', 'https://example.com/a'),
        fact('2026-11-02', 'https://example.com/b'),
      ],
    });
    expect(await facts(ref)).toEqual([
      { page: 'https://example.com/a', clicks: '1' },
      { page: 'https://example.com/b', clicks: '1' },
    ]);
    expect(await store.loadConnection(ref)).toMatchObject({ syncedThrough: '2026-11-07' });
    const runs = await withClient(adminUrl, (client) =>
      client.query(
        'SELECT status, rows_written::int AS rows, window_start::text AS start FROM analytics.sync_runs WHERE connection_id = $1',
        [ref.connectionId],
      ),
    );
    expect(runs.rows).toEqual([{ status: 'succeeded', rows: 2, start: '2026-11-01' }]);
  });

  it('replaces a re-pulled window: revised rows change, vanished rows go, other days stay', async () => {
    const ref = await newConnection();
    await store.commitSearchConsoleWindow(ref, {
      ...outcome('2026-11-01', '2026-11-07'),
      totals: [],
      facts: [
        fact('2026-11-01', 'https://example.com/keep'),
        fact('2026-11-06', 'https://example.com/gone'),
        fact('2026-11-07', 'https://example.com/rev'),
      ],
    });
    await store.commitSearchConsoleWindow(ref, {
      ...outcome('2026-11-04', '2026-11-07'),
      totals: [],
      facts: [fact('2026-11-07', 'https://example.com/rev', 5)],
    });
    expect(await facts(ref)).toEqual([
      { page: 'https://example.com/keep', clicks: '1' },
      { page: 'https://example.com/rev', clicks: '5' },
    ]);
  });

  it('stores the site totals with the window and replaces them when it is re-pulled', async () => {
    const ref = await newConnection();
    const total = (date: string, impressions: number) => ({
      date: d(date),
      clicks: 1,
      impressions,
      position: 12.3,
    });
    await store.commitSearchConsoleWindow(ref, {
      ...outcome('2026-11-01', '2026-11-07'),
      facts: [fact('2026-11-01', 'https://example.com/a')],
      totals: [total('2026-11-01', 443), total('2026-11-06', 50), total('2026-11-07', 60)],
    });
    await store.commitSearchConsoleWindow(ref, {
      ...outcome('2026-11-04', '2026-11-07'),
      facts: [],
      totals: [total('2026-11-07', 61)],
    });
    const totals = await withAccessScope(app, { tenantId: ref.tenantId }, (trx) =>
      trx
        .selectFrom('analytics.search_console_site_daily')
        .select([sql<string>`date::text`.as('date'), 'impressions'])
        .where('connection_id', '=', ref.connectionId)
        .orderBy('date')
        .execute(),
    );
    expect(totals).toEqual([
      { date: '2026-11-01', impressions: '443' },
      { date: '2026-11-07', impressions: '61' },
    ]);
    const runs = await withClient(adminUrl, (client) =>
      client.query(
        'SELECT rows_written::int AS rows FROM analytics.sync_runs WHERE connection_id = $1 ORDER BY window_start',
        [ref.connectionId],
      ),
    );
    // Query rows and totals both count as written.
    expect(runs.rows).toEqual([{ rows: 4 }, { rows: 1 }]);
  });

  it('marks a connection as having data when only its totals have rows', async () => {
    const ref = await newConnection();
    await store.commitSearchConsoleWindow(ref, {
      ...outcome('2026-11-01', '2026-11-07'),
      facts: [],
      totals: [{ date: d('2026-11-02'), clicks: 0, impressions: 5, position: 30 }],
    });
    expect(await store.loadConnection(ref)).toMatchObject({ hasData: true });
  });

  it('never moves progress backwards when an older window is re-pulled', async () => {
    const ref = await newConnection();
    await store.commitSearchConsoleWindow(ref, {
      ...outcome('2026-11-01', '2026-11-07'),
      totals: [],
      facts: [],
    });
    await store.commitSearchConsoleWindow(ref, {
      ...outcome('2026-11-04', '2026-11-05'),
      totals: [],
      facts: [],
    });
    expect(await store.loadConnection(ref)).toMatchObject({ syncedThrough: '2026-11-07' });
  });

  it('marks a connection as having data at its first window with rows, and keeps it so', async () => {
    const ref = await newConnection();
    await store.commitSearchConsoleWindow(ref, {
      ...outcome('2026-11-01', '2026-11-07'),
      totals: [],
      facts: [],
    });
    expect(await store.loadConnection(ref)).toMatchObject({ hasData: false });

    await store.commitSearchConsoleWindow(ref, {
      ...outcome('2026-11-08', '2026-11-14'),
      totals: [],
      facts: [fact('2026-11-09', 'https://example.com/a')],
    });
    const seenAt = async () =>
      (
        await withClient(adminUrl, (client) =>
          client.query<{ seen: string | null }>(
            'SELECT data_seen_at::text AS seen FROM analytics.connections WHERE id = $1',
            [ref.connectionId],
          ),
        )
      ).rows[0]?.seen;
    const first = await seenAt();
    expect(first).not.toBeNull();
    expect(await store.loadConnection(ref)).toMatchObject({ hasData: true });

    // Later windows, empty or not, never move the first-data time.
    await store.commitSearchConsoleWindow(ref, {
      ...outcome('2026-11-15', '2026-11-21'),
      totals: [],
      facts: [],
    });
    await store.commitSearchConsoleWindow(ref, {
      ...outcome('2026-11-22', '2026-11-28'),
      totals: [],
      facts: [fact('2026-11-23', 'https://example.com/b')],
    });
    expect(await seenAt()).toBe(first);
    expect(await store.loadConnection(ref)).toMatchObject({ hasData: true });
  });

  it('restarts the backfill of a connection that has only had empty windows', async () => {
    const ref = await newConnection();
    await store.commitSearchConsoleWindow(ref, {
      ...outcome('2026-11-01', '2026-11-07'),
      totals: [],
      facts: [],
    });
    expect(await store.restartBackfill(ref)).toBe(true);
    expect(await store.loadConnection(ref)).toMatchObject({ syncedThrough: null, hasData: false });
    // Nothing left to restart.
    expect(await store.restartBackfill(ref)).toBe(false);
  });

  it('never restarts a connection that has data, or one in another tenant', async () => {
    const ref = await newConnection();
    await store.commitSearchConsoleWindow(ref, {
      ...outcome('2026-11-01', '2026-11-07'),
      totals: [],
      facts: [fact('2026-11-02', 'https://example.com/a')],
    });
    expect(await store.restartBackfill(ref)).toBe(false);
    expect(await store.loadConnection(ref)).toMatchObject({ syncedThrough: '2026-11-07' });

    const empty = await newConnection();
    await store.commitSearchConsoleWindow(empty, {
      ...outcome('2026-11-01', '2026-11-07'),
      totals: [],
      facts: [],
    });
    expect(
      await store.restartBackfill({ tenantId: ref.tenantId, connectionId: empty.connectionId }),
    ).toBe(false);
    expect(await store.loadConnection(empty)).toMatchObject({ syncedThrough: '2026-11-07' });
  });

  it('stores a large window in batches', async () => {
    const ref = await newConnection();
    const many = Array.from({ length: 2_500 }, (_, i) =>
      fact('2026-11-03', `https://example.com/p${String(i)}`),
    );
    await store.commitSearchConsoleWindow(ref, {
      ...outcome('2026-11-01', '2026-11-07'),
      totals: [],
      facts: many,
    });
    const count = await withClient(adminUrl, (client) =>
      client.query(
        'SELECT count(*)::int AS n FROM analytics.search_console_daily WHERE connection_id = $1',
        [ref.connectionId],
      ),
    );
    expect(count.rows[0]).toEqual({ n: 2_500 });
  });

  it('records a failure; one that needs a person stops the connection', async () => {
    const ref = await newConnection();
    await store.recordFailedRun(ref, {
      ...outcome('2026-11-01', '2026-11-07'),
      error: 'INTERNAL: contract',
      needsAttention: false,
    });
    expect(await store.loadConnection(ref)).toMatchObject({ status: 'active' });
    await store.recordFailedRun(ref, {
      ...outcome('2026-11-01', '2026-11-07'),
      error: 'FORBIDDEN: no access',
      needsAttention: true,
    });
    expect(await store.loadConnection(ref)).toMatchObject({ status: 'needs_attention' });
    const row = await withClient(adminUrl, (client) =>
      client.query('SELECT last_error FROM analytics.connections WHERE id = $1', [
        ref.connectionId,
      ]),
    );
    expect(row.rows[0]).toEqual({ last_error: 'FORBIDDEN: no access' });
  });

  it('keeps a paused connection paused when a late failure arrives', async () => {
    const ref = await newConnection('paused');
    await store.recordFailedRun(ref, {
      ...outcome('2026-11-01', '2026-11-07'),
      error: 'FORBIDDEN: x',
      needsAttention: true,
    });
    expect(await store.loadConnection(ref)).toMatchObject({ status: 'paused' });
  });

  it('clears the last error after a successful window', async () => {
    const ref = await newConnection();
    await store.recordFailedRun(ref, {
      ...outcome('2026-11-01', '2026-11-07'),
      error: 'INTERNAL: x',
      needsAttention: false,
    });
    await store.commitSearchConsoleWindow(ref, {
      ...outcome('2026-11-01', '2026-11-07'),
      totals: [],
      facts: [],
    });
    const row = await withClient(adminUrl, (client) =>
      client.query('SELECT last_error FROM analytics.connections WHERE id = $1', [
        ref.connectionId,
      ]),
    );
    expect(row.rows[0]).toEqual({ last_error: null });
  });

  it('commits a GA4 window and replaces it on re-pull, with progress', async () => {
    const ref = await newConnection();
    await withClient(adminUrl, (client) =>
      client.query(
        "UPDATE analytics.connections SET provider = 'ga4', external_account = 'properties/42' WHERE id = $1",
        [ref.connectionId],
      ),
    );
    await store.commitGa4Window(ref, {
      ...outcome('2026-11-01', '2026-11-07'),
      facts: [ga4Fact('2026-11-01', '/a'), ga4Fact('2026-11-06', '/gone')],
    });
    await store.commitGa4Window(ref, {
      ...outcome('2026-11-04', '2026-11-07'),
      facts: [ga4Fact('2026-11-06', '/b', 9)],
    });
    const rows = await withClient(adminUrl, (client) =>
      client.query(
        'SELECT landing_page, sessions::int AS sessions, revenue_minor::int AS revenue, currency FROM analytics.ga4_daily WHERE connection_id = $1 ORDER BY landing_page',
        [ref.connectionId],
      ),
    );
    expect(rows.rows).toEqual([
      { landing_page: '/a', sessions: 4, revenue: 350_000, currency: 'THB' },
      { landing_page: '/b', sessions: 9, revenue: 350_000, currency: 'THB' },
    ]);
    expect(await store.loadConnection(ref)).toMatchObject({ syncedThrough: '2026-11-07' });
  });

  it('refuses duplicate rows in one window rather than double counting', async () => {
    const ref = await newConnection();
    await expect(
      store.commitGa4Window(ref, {
        ...outcome('2026-11-01', '2026-11-07'),
        facts: [ga4Fact('2026-11-01', '/a'), ga4Fact('2026-11-01', '/a')],
      }),
    ).rejects.toThrow(/duplicate key/);
    expect(await store.loadConnection(ref)).toMatchObject({ syncedThrough: null });
  });

  it('commits a Meta Ads window and replaces it on re-pull (revised attribution), with progress', async () => {
    const ref = await newConnection();
    await asMetaConnection(ref);
    await store.commitMetaAdsWindow(ref, {
      ...outcome('2026-11-01', '2026-11-07'),
      facts: [metaFact('2026-11-01', '111'), metaFact('2026-11-06', '222')],
    });
    // Meta revised 2026-11-06 inside its attribution window; campaign 222 lost its row.
    await store.commitMetaAdsWindow(ref, {
      ...outcome('2026-11-04', '2026-11-07'),
      facts: [metaFact('2026-11-06', '333', 99_000)],
    });
    const rows = await withClient(adminUrl, (client) =>
      client.query(
        `SELECT date::text AS date, campaign_id, spend_minor::int AS spend, leads::int AS leads,
                purchase_value_minor::int AS value, currency
           FROM analytics.meta_ads_daily WHERE connection_id = $1 ORDER BY date, campaign_id`,
        [ref.connectionId],
      ),
    );
    expect(rows.rows).toEqual([
      {
        date: '2026-11-01',
        campaign_id: '111',
        spend: 125_050,
        leads: 3,
        value: 450_000,
        currency: 'THB',
      },
      {
        date: '2026-11-06',
        campaign_id: '333',
        spend: 99_000,
        leads: 3,
        value: 450_000,
        currency: 'THB',
      },
    ]);
    expect(await store.loadConnection(ref)).toMatchObject({
      syncedThrough: '2026-11-07',
      hasData: true,
    });
  });

  it('refuses a Meta row outside the table constraints and keeps progress where it was', async () => {
    const ref = await newConnection();
    await asMetaConnection(ref);
    await expect(
      store.commitMetaAdsWindow(ref, {
        ...outcome('2026-11-01', '2026-11-07'),
        facts: [{ ...metaFact('2026-11-01', '111'), currency: 'thb' }],
      }),
    ).rejects.toThrow(/meta_ads_daily_currency_format/);
    expect(await store.loadConnection(ref)).toMatchObject({ syncedThrough: null });
  });

  describe('Meta Ads report (agency_app, RLS)', () => {
    async function brandOf(ref: ConnectionRef): Promise<BrandId> {
      const found = await withClient(adminUrl, (client) =>
        client.query<{ brand_id: string }>(
          'SELECT brand_id FROM analytics.connections WHERE id = $1',
          [ref.connectionId],
        ),
      );
      return found.rows[0]?.brand_id as BrandId;
    }

    /** A second connection of the same brand, as another Meta ad account. */
    async function secondAdAccount(ref: ConnectionRef, brandId: BrandId): Promise<ConnectionRef> {
      const second = { tenantId: ref.tenantId, connectionId: ids.next<'ConnectionId'>() };
      await withClient(adminUrl, (client) =>
        client.query(
          `INSERT INTO analytics.connections (id, tenant_id, brand_id, provider, external_account, history_start)
           VALUES ($1, $2, $3, 'search_console', 'sc-domain:second.example', '2026-11-01')`,
          [second.connectionId, ref.tenantId, brandId],
        ),
      );
      await asMetaConnection(second, 'act_77');
      return second;
    }

    const named = (date: string, campaignId: string, campaignName: string) => ({
      ...metaFact(date, campaignId),
      campaignName,
    });

    it('lists campaign days of the brand in the range, by date then campaign, with the ad account', async () => {
      const ref = await newConnection();
      await asMetaConnection(ref);
      const brandId = await brandOf(ref);
      const second = await secondAdAccount(ref, brandId);
      await store.commitMetaAdsWindow(ref, {
        ...outcome('2026-10-31', '2026-11-09'),
        facts: [
          named('2026-11-03', '300', 'Retargeting'),
          named('2026-11-02', '200', 'Sound bath — Bangkok'),
          named('2026-11-02', '100', 'Corporate workshops'),
          named('2026-10-31', '100', 'Corporate workshops'),
          named('2026-11-09', '100', 'Corporate workshops'),
        ],
      });
      await store.commitMetaAdsWindow(second, {
        ...outcome('2026-11-01', '2026-11-07'),
        facts: [named('2026-11-02', '900', 'Awareness')],
      });

      const report = createMetaAdsReportStore({ db: app });
      const rows = await report.metaAdsDaily(
        { tenantId: ref.tenantId, brandId },
        { from: d('2026-11-01'), to: d('2026-11-08') },
        100,
      );
      expect(rows.map((row) => [row.date, row.campaignName, row.adAccount])).toEqual([
        ['2026-11-02', 'Awareness', 'act_77'],
        ['2026-11-02', 'Corporate workshops', 'act_42'],
        ['2026-11-02', 'Sound bath — Bangkok', 'act_42'],
        ['2026-11-03', 'Retargeting', 'act_42'],
      ]);
      expect(rows[1]).toEqual({
        date: '2026-11-02',
        adAccount: 'act_42',
        campaignId: '100',
        campaignName: 'Corporate workshops',
        impressions: 1_200,
        clicks: 40,
        spendMinor: 125_050,
        currency: 'THB',
        leads: 3,
        purchases: 1,
        purchaseValueMinor: 450_000,
      });

      // The range is inclusive at both ends, and the cap keeps the first rows in order.
      expect(
        await report.metaAdsDaily(
          { tenantId: ref.tenantId, brandId },
          { from: d('2026-10-31'), to: d('2026-11-09') },
          2,
        ),
      ).toMatchObject([
        { date: '2026-10-31', campaignId: '100' },
        { date: '2026-11-02', campaignId: '900' },
      ]);
    });

    it("never shows a brand's campaigns to another tenant", async () => {
      const ref = await newConnection();
      await asMetaConnection(ref);
      const brandId = await brandOf(ref);
      await store.commitMetaAdsWindow(ref, {
        ...outcome('2026-11-01', '2026-11-07'),
        facts: [metaFact('2026-11-02', '111')],
      });
      const other = await newConnection();
      const report = createMetaAdsReportStore({ db: app });
      const range = { from: d('2026-11-01'), to: d('2026-11-07') };
      expect(
        await report.metaAdsDaily({ tenantId: ref.tenantId, brandId }, range, 100),
      ).toHaveLength(1);
      expect(await report.metaAdsDaily({ tenantId: other.tenantId, brandId }, range, 100)).toEqual(
        [],
      );
    });
  });

  it('lists due connections across tenants for the scheduler, active ones only', async () => {
    const due = await newConnection();
    const paused = await newConnection('paused');
    const fresh = await newConnection();
    await store.commitSearchConsoleWindow(fresh, {
      ...outcome('2026-11-01', '2026-11-07'),
      totals: [],
      facts: [],
    });
    const listed = await store.listDueConnections({
      syncedBefore: new Date('2026-12-11T03:00:00Z'),
      limit: 10_000,
    });
    const ids = listed.map((ref) => ref.connectionId);
    expect(ids).toContain(due.connectionId);
    expect(ids).not.toContain(paused.connectionId);
    expect(ids).not.toContain(fresh.connectionId);
    expect(listed.find((ref) => ref.connectionId === due.connectionId)?.tenantId).toBe(
      due.tenantId,
    );
  });

  it('gives the scheduler role nothing but the four scheduling columns', async () => {
    await expect(
      scheduler.selectFrom('analytics.connections').select('external_account').execute(),
    ).rejects.toThrow(/permission denied/);
    await expect(
      scheduler.selectFrom('analytics.search_console_daily').select('page').execute(),
    ).rejects.toThrow(/permission denied/);
  });

  describe('the agents read path (agency_agent_reader)', () => {
    let reader: Database;
    let mine: ConnectionRef;
    let theirs: ConnectionRef;

    beforeAll(async () => {
      const readerUrl = await createLoginRole(adminUrl, {
        name: 'agent_reader_test',
        password: 'agent_reader_test_only',
        memberOf: 'agency_agent_reader',
      });
      reader = database(readerUrl, 'agent-reader-tests');
      mine = await newConnection();
      theirs = await newConnection();
      await store.commitSearchConsoleWindow(mine, {
        ...outcome('2026-11-01', '2026-11-07'),
        totals: [{ date: d('2026-11-01'), clicks: 4, impressions: 44, position: 9 }],
        facts: [fact('2026-11-01', 'https://mine.example/', 3)],
      });
      await store.commitSearchConsoleWindow(theirs, {
        ...outcome('2026-11-01', '2026-11-07'),
        totals: [{ date: d('2026-11-01'), clicks: 90, impressions: 900, position: 2 }],
        facts: [fact('2026-11-01', 'https://theirs.example/', 9)],
      });
    });

    afterAll(async () => {
      await reader.destroy();
    });

    /** The reader sealed to one tenant, as runAgentQuery starts (migration 0024). */
    const asReader = <T>(tenantId: TenantId, fn: Parameters<typeof withAccessScope<T>>[2]) =>
      reader.transaction().execute(async (trx) => {
        await sql`SELECT analytics.enter_agent_scope(${tenantId})`.execute(trx);
        return fn(trx);
      });

    it("reads its own tenant's rows through the view, with CTR computed", async () => {
      const rows = await asReader(mine.tenantId, (trx) =>
        trx
          .selectFrom('analytics_read.search_console_daily')
          .select(['page', 'clicks', 'impressions', 'ctr', 'property'])
          .execute(),
      );
      expect(rows).toEqual([
        {
          page: 'https://mine.example/',
          clicks: '3',
          impressions: '10',
          ctr: 0.3,
          property: 'sc-domain:example.com',
        },
      ]);
    });

    it("reads its own tenant's site totals through marketing_daily", async () => {
      const rows = await asReader(mine.tenantId, (trx) =>
        trx
          .selectFrom('analytics_read.marketing_daily')
          .select(['search_clicks', 'search_impressions'])
          .where(sql<boolean>`date = '2026-11-01'`)
          .execute(),
      );
      expect(rows).toEqual([{ search_clicks: '4', search_impressions: '44' }]);
    });

    it("never reads another tenant's site totals directly", async () => {
      const rows = await asReader(mine.tenantId, (trx) =>
        trx.selectFrom('analytics.search_console_site_daily').select('impressions').execute(),
      );
      expect(rows).toEqual([{ impressions: '44' }]);
    });

    it('sees nothing without a tenant scope', async () => {
      const rows = await reader
        .selectFrom('analytics_read.search_console_daily')
        .select('page')
        .execute();
      expect(rows).toEqual([]);
    });

    it('cannot write, even to tables it can read', async () => {
      await expect(
        asReader(mine.tenantId, (trx) =>
          trx
            .deleteFrom('analytics.search_console_daily')
            .where('connection_id', '=', mine.connectionId)
            .execute(),
        ),
      ).rejects.toThrow(/read-only transaction|permission denied/);
    });

    it.each([
      ['the vault', 'vault.credentials', 'id'],
      ['sync history', 'analytics.sync_runs', 'error'],
      ['tenants', 'core.tenants', 'name'],
      ['Brand Brain', 'brand_brain.documents', 'title'],
    ] as const)('cannot read %s', async (_name, table, column) => {
      await expect(
        asReader(mine.tenantId, (trx) =>
          trx
            .selectFrom(table as 'vault.credentials')
            .select(column as 'id')
            .execute(),
        ),
      ).rejects.toThrow(/permission denied/);
    });

    it('cannot read a connection’s credential or error columns', async () => {
      await expect(
        asReader(mine.tenantId, (trx) =>
          trx.selectFrom('analytics.connections').select('credential_id').execute(),
        ),
      ).rejects.toThrow(/permission denied/);
    });

    it('reads Meta Ads campaigns of its own tenant only, through analytics_read', async () => {
      await asMetaConnection(theirs);
      await store.commitMetaAdsWindow(theirs, {
        ...outcome('2026-11-01', '2026-11-07'),
        facts: [metaFact('2026-11-02', '999')],
      });
      const metaMine = await newConnection();
      await asMetaConnection(metaMine);
      await store.commitMetaAdsWindow(metaMine, {
        ...outcome('2026-11-01', '2026-11-07'),
        facts: [metaFact('2026-11-02', '111')],
      });
      expect(
        await runAgentQuery(
          reader,
          metaMine.tenantId,
          'SELECT ad_account, campaign_id, spend_minor::int AS spend FROM analytics_read.meta_ads_daily',
        ),
      ).toEqual({
        ok: true,
        value: {
          truncated: false,
          rows: [{ ad_account: 'act_42', campaign_id: '111', spend: 125_050 }],
        },
      });
    });

    it('joins Search Console and GA4 per brand and day in marketing_daily', async () => {
      const brandRow = await withClient(adminUrl, (client) =>
        client.query<{ brand_id: string }>(
          'SELECT brand_id FROM analytics.connections WHERE id = $1',
          [mine.connectionId],
        ),
      );
      const brandId = brandRow.rows[0]?.brand_id ?? '';
      const ga4Id = ids.next<'ConnectionId'>();
      await withClient(adminUrl, (client) =>
        client.query(
          `INSERT INTO analytics.connections (id, tenant_id, brand_id, provider, external_account, history_start)
           VALUES ($1, $2, $3, 'ga4', 'properties/7', '2026-11-01')`,
          [ga4Id, mine.tenantId, brandId],
        ),
      );
      await store.commitGa4Window(
        { tenantId: mine.tenantId, connectionId: ga4Id },
        {
          ...outcome('2026-11-01', '2026-11-07'),
          facts: [ga4Fact('2026-11-01', '/a', 4), ga4Fact('2026-11-02', '/a', 6)],
        },
      );
      const result = await runAgentQuery(
        reader,
        mine.tenantId,
        'SELECT date::text AS date, search_clicks::int AS clicks, sessions::int AS sessions, key_events::int AS key_events, revenue_minor::int AS revenue, currency FROM analytics_read.marketing_daily ORDER BY date',
      );
      expect(result).toEqual({
        ok: true,
        value: {
          truncated: false,
          rows: [
            {
              date: '2026-11-01',
              // The site total (4), not the query rows' 3: anonymised queries count too.
              clicks: 4,
              sessions: 4,
              key_events: 1,
              revenue: 350_000,
              currency: 'THB',
            },
            {
              date: '2026-11-02',
              clicks: 0,
              sessions: 6,
              key_events: 1,
              revenue: 350_000,
              currency: 'THB',
            },
          ],
        },
      });
    });

    describe('runAgentQuery', () => {
      it('answers a question for the tenant only', async () => {
        const result = await runAgentQuery(
          reader,
          mine.tenantId,
          'SELECT page, sum(clicks)::int AS clicks FROM analytics_read.search_console_daily GROUP BY page',
        );
        expect(result).toEqual({
          ok: true,
          value: { rows: [{ page: 'https://mine.example/', clicks: 3 }], truncated: false },
        });
      });

      // Agent SQL may come from a planted search term. set_config is open to every role, so
      // before migration 0024 this query read the other tenant's rows.
      it('cannot be steered to another tenant with set_config', async () => {
        const result = await runAgentQuery(
          reader,
          mine.tenantId,
          `WITH moved AS MATERIALIZED (SELECT set_config('app.tenant_id', '${theirs.tenantId}', true) AS t)
           SELECT DISTINCT f.page FROM moved
             CROSS JOIN LATERAL (SELECT page FROM analytics_read.search_console_daily WHERE moved.t IS NOT NULL) f`,
        );
        expect(result).toEqual({
          ok: true,
          value: { rows: [{ page: 'https://mine.example/' }], truncated: false },
        });
      });

      it('cannot re-enter its scope as another tenant', async () => {
        const result = await runAgentQuery(
          reader,
          mine.tenantId,
          `SELECT analytics.enter_agent_scope('${theirs.tenantId}') AS entered`,
        );
        expect(result).toMatchObject({ ok: false });
      });

      it('caps the rows and says so', async () => {
        const result = await runAgentQuery(
          reader,
          mine.tenantId,
          'SELECT generate_series(1, 50) AS n',
          {
            maxRows: 10,
          },
        );
        expect(result.ok && result.value.rows).toHaveLength(10);
        expect(result.ok && result.value.truncated).toBe(true);
      });

      it('stops a slow query and explains why', async () => {
        const result = await runAgentQuery(reader, mine.tenantId, 'SELECT pg_sleep(2)', {
          timeoutMs: 200,
        });
        expect(result).toMatchObject({
          ok: false,
          error: { code: 'VALIDATION_FAILED', details: { sqlstate: '57014' } },
        });
      });

      it('refuses a write hidden in a CTE, which the SQL check lets through', async () => {
        const result = await runAgentQuery(
          reader,
          mine.tenantId,
          'WITH gone AS (DELETE FROM analytics.search_console_daily RETURNING 1) SELECT count(*) FROM gone',
        );
        expect(result).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
        expect(await facts(mine)).toHaveLength(1);
      });

      it('explains a forbidden read', async () => {
        const result = await runAgentQuery(
          reader,
          mine.tenantId,
          'SELECT id FROM vault.credentials',
        );
        expect(result).toMatchObject({ ok: false, error: { details: { sqlstate: '42501' } } });
      });

      it.each([
        ['an unknown table', 'SELECT * FROM analytics_read.nope', '42P01'],
        ['an unknown column', 'SELECT nope FROM analytics_read.search_console_daily', '42703'],
        ['a syntax error', 'SELECT FROM WHERE', '42601'],
      ])('explains %s', async (_case, text, sqlstate) => {
        expect(await runAgentQuery(reader, mine.tenantId, text)).toMatchObject({
          ok: false,
          error: { details: { sqlstate } },
        });
      });

      it('rejects a non-query before touching the database', async () => {
        expect(await runAgentQuery(reader, mine.tenantId, 'DROP TABLE x')).toMatchObject({
          ok: false,
          error: { code: 'VALIDATION_FAILED' },
        });
      });

      it('reports other failures as internal', async () => {
        expect(await runAgentQuery(reader, mine.tenantId, 'SELECT 1/0 AS x')).toMatchObject({
          ok: false,
          error: { code: 'INTERNAL' },
        });
      });
    });
  });
});
