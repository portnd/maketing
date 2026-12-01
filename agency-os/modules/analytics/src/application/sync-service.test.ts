import { AppError, err, ok, type Result, type TenantId } from '@agency-os/kernel';
import { ManualClock } from '@agency-os/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Connection, ConnectionId, ConnectionRef } from '../domain/connection.js';
import type { LocalDate } from '../domain/local-date.js';
import type { Ga4Fact } from '../domain/ga4.js';
import type { SearchConsoleFact } from '../domain/search-console.js';
import type {
  AnalyticsStore,
  Ga4ReportRequest,
  Ga4Source,
  SearchConsoleQuery,
  SearchConsoleSource,
  WindowOutcome,
} from './ports.js';
import { GA4_DIMENSIONS, GA4_METRICS } from '../domain/ga4.js';
import { createSyncService } from './sync-service.js';

const REF: ConnectionRef = {
  tenantId: '01938f3e-0000-7000-8000-000000000001' as TenantId,
  connectionId: '01938f3e-0000-7000-8000-000000000002' as ConnectionId,
};
const WINDOW = { start: '2026-11-01' as LocalDate, end: '2026-11-07' as LocalDate };

const connection = (overrides: Partial<Connection> = {}): Connection => ({
  id: REF.connectionId,
  tenantId: REF.tenantId,
  brandId: '01938f3e-0000-7000-8000-000000000003' as Connection['brandId'],
  provider: 'search_console',
  externalAccount: 'sc-domain:example.com',
  status: 'active',
  historyStart: '2026-11-01' as LocalDate,
  syncedThrough: null,
  hasData: false,
  ...overrides,
});

const gscRow = (date: string, page: string) => ({
  keys: [date, page, 'sound healing', 'tha', 'MOBILE'],
  clicks: 1,
  impressions: 10,
  position: 3,
});

class MemoryStore implements AnalyticsStore {
  current: Connection | undefined = connection();
  commits: (WindowOutcome & { facts: readonly SearchConsoleFact[] })[] = [];
  failures: (WindowOutcome & { error: string; needsAttention: boolean })[] = [];
  dueQueries: { syncedBefore: Date; limit: number }[] = [];

  loadConnection(): Promise<Connection | undefined> {
    return Promise.resolve(this.current);
  }
  commitSearchConsoleWindow(
    _ref: ConnectionRef,
    outcome: WindowOutcome & { facts: readonly SearchConsoleFact[] },
  ) {
    this.commits.push(outcome);
    return Promise.resolve();
  }
  ga4Commits: (WindowOutcome & { facts: readonly Ga4Fact[] })[] = [];
  commitGa4Window(_ref: ConnectionRef, outcome: WindowOutcome & { facts: readonly Ga4Fact[] }) {
    this.ga4Commits.push(outcome);
    return Promise.resolve();
  }
  recordFailedRun(
    _ref: ConnectionRef,
    outcome: WindowOutcome & { error: string; needsAttention: boolean },
  ) {
    this.failures.push(outcome);
    return Promise.resolve();
  }
  restarts = 0;
  restartBackfill() {
    this.restarts += 1;
    if (this.current?.syncedThrough === null || this.current?.hasData !== false) {
      return Promise.resolve(false);
    }
    this.current = { ...this.current, syncedThrough: null };
    return Promise.resolve(true);
  }
  listDueConnections(input: { syncedBefore: Date; limit: number }) {
    this.dueQueries.push(input);
    return Promise.resolve([REF]);
  }
}

class ScriptedSource implements SearchConsoleSource {
  readonly requests: SearchConsoleQuery[] = [];
  readonly #pages: Result<readonly unknown[], AppError>[];
  constructor(pages: Result<readonly unknown[], AppError>[]) {
    this.#pages = pages;
  }
  query(request: SearchConsoleQuery) {
    this.requests.push(request);
    return Promise.resolve(this.#pages.shift() ?? ok([]));
  }
}

describe('sync service', () => {
  let clock: ManualClock;
  let store: MemoryStore;

  beforeEach(() => {
    clock = new ManualClock('2026-12-11T04:00:00Z');
    store = new MemoryStore();
  });

  const service = (
    source: SearchConsoleSource | undefined,
    ga4?: Ga4Source,
    maxPagesPerWindow?: number,
    pageSizes?: { searchConsole?: number; ga4?: number },
  ) =>
    createSyncService({
      store,
      searchConsole: source,
      ga4,
      clock,
      maxWindowsPerRun: 3,
      syncIntervalMs: 55 * 60_000,
      ...(maxPagesPerWindow !== undefined && { maxPagesPerWindow }),
      ...(pageSizes !== undefined && { pageSizes }),
    });
  // Small pages keep the paging tests fast on slow CI runners; the defaults are checked once.
  const SMALL = { searchConsole: 3, ga4: 4 };

  describe('planSync', () => {
    it('plans the oldest windows first for an active connection', async () => {
      const plan = await service(undefined).planSync(REF);
      expect(plan.ok && plan.value).toEqual([
        { start: '2026-11-01', end: '2026-11-07' },
        { start: '2026-11-08', end: '2026-11-14' },
        { start: '2026-11-15', end: '2026-11-21' },
      ]);
    });

    it.each(['paused', 'needs_attention', 'revoked'] as const)(
      'plans nothing for a %s connection',
      async (status) => {
        store.current = connection({ status });
        expect(await service(undefined).planSync(REF)).toEqual({ ok: true, value: [] });
      },
    );

    it('reports a missing connection', async () => {
      store.current = undefined;
      expect(await service(undefined).planSync(REF)).toMatchObject({
        ok: false,
        error: { code: 'NOT_FOUND' },
      });
    });

    it('plans GA4 with its own policy (UTC days, 2 days to settle)', async () => {
      store.current = connection({
        provider: 'ga4',
        externalAccount: 'properties/1',
        historyStart: '2026-12-01' as LocalDate,
      });
      const plan = await service(undefined).planSync(REF);
      expect(plan.ok && plan.value).toEqual([
        { start: '2026-12-01', end: '2026-12-07' },
        { start: '2026-12-08', end: '2026-12-09' },
      ]);
    });

    it('refuses providers it cannot sync yet', async () => {
      store.current = connection({ provider: 'meta_ads', externalAccount: 'act_1' });
      expect(await service(undefined).planSync(REF)).toMatchObject({
        ok: false,
        error: { code: 'CONFIG_INVALID' },
      });
    });
  });

  describe('planSync for a connection whose history was empty (provider filled it in later)', () => {
    // Synced through 2026-11-14 with no row at all, as for a newly verified property.
    const emptySoFar = (overrides: Partial<Connection> = {}) =>
      connection({ syncedThrough: '2026-11-14' as LocalDate, ...overrides });

    it('starts the backfill again when the synced days now have rows', async () => {
      store.current = emptySoFar();
      const source = new ScriptedSource([ok([gscRow('2026-11-03', 'https://example.com/')])]);
      const plan = await service(source).planSync(REF);
      expect(source.requests).toEqual([
        {
          property: 'sc-domain:example.com',
          window: { start: '2026-11-01', end: '2026-11-14' },
          startRow: 0,
          rowLimit: 1,
        },
      ]);
      expect(store.restarts).toBe(1);
      expect(plan.ok && plan.value[0]).toEqual({ start: '2026-11-01', end: '2026-11-07' });
    });

    it('carries on from where it was while the synced days are still empty', async () => {
      store.current = emptySoFar();
      const source = new ScriptedSource([ok([])]);
      const plan = await service(source).planSync(REF);
      expect(source.requests).toHaveLength(1);
      expect(store.restarts).toBe(0);
      // syncedThrough 2026-11-14 minus the 4 re-pull days.
      expect(plan.ok && plan.value[0]).toEqual({ start: '2026-11-11', end: '2026-11-17' });
    });

    it('does not check once the connection has data', async () => {
      store.current = emptySoFar({ hasData: true });
      const source = new ScriptedSource([]);
      const plan = await service(source).planSync(REF);
      expect(source.requests).toEqual([]);
      expect(plan.ok && plan.value[0]).toEqual({ start: '2026-11-11', end: '2026-11-17' });
    });

    it('does not check before the first sync (the backfill covers everything anyway)', async () => {
      const source = new ScriptedSource([]);
      await service(source).planSync(REF);
      expect(source.requests).toEqual([]);
    });

    it('does not check a connection synced through the day before its history starts', async () => {
      store.current = emptySoFar({ syncedThrough: '2026-10-31' as LocalDate });
      const source = new ScriptedSource([]);
      await service(source).planSync(REF);
      expect(source.requests).toEqual([]);
    });

    it('plans as usual when the check fails: the windows report any real problem', async () => {
      store.current = emptySoFar();
      const source = new ScriptedSource([err(new AppError('FORBIDDEN', 'no access'))]);
      const plan = await service(source).planSync(REF);
      expect(store.restarts).toBe(0);
      expect(plan.ok && plan.value[0]).toEqual({ start: '2026-11-11', end: '2026-11-17' });
    });

    it('plans as usual without the Google service account', async () => {
      store.current = emptySoFar();
      const plan = await service(undefined).planSync(REF);
      expect(plan.ok && plan.value[0]).toEqual({ start: '2026-11-11', end: '2026-11-17' });
    });

    it('keeps the plan when the store declines to restart (data arrived meanwhile)', async () => {
      store.current = emptySoFar();
      store.restartBackfill = () => Promise.resolve(false);
      const source = new ScriptedSource([ok([gscRow('2026-11-03', 'https://example.com/')])]);
      const plan = await service(source).planSync(REF);
      expect(plan.ok && plan.value[0]).toEqual({ start: '2026-11-11', end: '2026-11-17' });
    });
  });

  describe('syncWindow', () => {
    it('asks for the largest page Search Console allows by default', async () => {
      const source = new ScriptedSource([ok([gscRow('2026-11-02', 'https://example.com/')])]);
      await service(source).syncWindow(REF, WINDOW, 'w');
      expect(source.requests).toEqual([
        { property: 'sc-domain:example.com', window: WINDOW, startRow: 0, rowLimit: 25_000 },
      ]);
    });

    it('fetches every page and commits the window once', async () => {
      const fullPage = Array.from({ length: 3 }, (_, i) =>
        gscRow('2026-11-01', `https://example.com/${String(i)}`),
      );
      const source = new ScriptedSource([
        ok(fullPage),
        ok([gscRow('2026-11-02', 'https://example.com/last')]),
      ]);
      clock.advance(0);
      const result = await service(source, undefined, undefined, SMALL).syncWindow(
        REF,
        WINDOW,
        'analytics-sync-x',
      );
      expect(result).toEqual({ ok: true, value: { rowsWritten: 4, skipped: false } });
      expect(source.requests.map((request) => request.startRow)).toEqual([0, 3]);
      expect(source.requests[0]).toMatchObject({
        property: 'sc-domain:example.com',
        window: WINDOW,
        rowLimit: 3,
      });
      expect(store.commits).toHaveLength(1);
      expect(store.commits[0]).toMatchObject({ window: WINDOW, workflowId: 'analytics-sync-x' });
      expect(store.failures).toEqual([]);
    });

    it('commits an empty window (a quiet week is still synced)', async () => {
      const result = await service(new ScriptedSource([ok([])])).syncWindow(REF, WINDOW, 'w');
      expect(result).toEqual({ ok: true, value: { rowsWritten: 0, skipped: false } });
      expect(store.commits[0]?.facts).toEqual([]);
    });

    it('skips a connection that stopped being active since it was planned', async () => {
      store.current = connection({ status: 'paused' });
      const source = new ScriptedSource([]);
      expect(await service(source).syncWindow(REF, WINDOW, 'w')).toEqual({
        ok: true,
        value: { rowsWritten: 0, skipped: true },
      });
      expect(source.requests).toEqual([]);
    });

    it('fails loudly on rows outside the contract, storing nothing', async () => {
      const source = new ScriptedSource([
        ok([gscRow('2026-11-01', 'https://example.com/'), { keys: ['bad'] }]),
      ]);
      const result = await service(source).syncWindow(REF, WINDOW, 'w');
      expect(result).toMatchObject({
        ok: false,
        error: {
          code: 'INTERNAL',
          message: expect.stringContaining('outside the contract (1 row(s)') as string,
        },
      });
      expect(store.commits).toEqual([]);
      expect(store.failures[0]).toMatchObject({
        needsAttention: false,
        error: expect.stringContaining('INTERNAL') as string,
      });
    });

    it('flags the connection when Google refuses our access', async () => {
      const source = new ScriptedSource([
        err(new AppError('FORBIDDEN', 'add the service account')),
      ]);
      const result = await service(source).syncWindow(REF, WINDOW, 'w');
      expect(result).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
      expect(store.failures[0]).toMatchObject({
        needsAttention: true,
        error: 'FORBIDDEN: add the service account',
      });
    });

    it.each(['RATE_LIMITED', 'DEPENDENCY_UNAVAILABLE'] as const)(
      'leaves %s to Temporal retries without recording a failure',
      async (code) => {
        const result = await service(
          new ScriptedSource([err(new AppError(code, 'later'))]),
        ).syncWindow(REF, WINDOW, 'w');
        expect(result).toMatchObject({ ok: false, error: { code } });
        expect(store.failures).toEqual([]);
      },
    );

    it('fails closed when the Google service account is not configured', async () => {
      const result = await service(undefined).syncWindow(REF, WINDOW, 'w');
      expect(result).toMatchObject({ ok: false, error: { code: 'CONFIG_INVALID' } });
      expect(store.failures[0]).toMatchObject({ needsAttention: false });
    });

    it('refuses to page forever', async () => {
      const fullPage = Array.from({ length: 3 }, (_, i) =>
        gscRow('2026-11-01', `https://example.com/${String(i)}`),
      );
      let requests = 0;
      const source: SearchConsoleSource = {
        query: () => {
          requests += 1;
          return Promise.resolve(ok(fullPage));
        },
      };
      const result = await service(source, undefined, 3, SMALL).syncWindow(REF, WINDOW, 'w');
      expect(result).toMatchObject({
        ok: false,
        error: {
          code: 'INTERNAL',
          message: expect.stringContaining('More than 3 pages') as string,
        },
      });
      expect(requests).toBe(3);
      expect(store.commits).toEqual([]);
    });

    it('reports a missing connection without fetching', async () => {
      store.current = undefined;
      expect(await service(new ScriptedSource([])).syncWindow(REF, WINDOW, 'w')).toMatchObject({
        ok: false,
        error: { code: 'NOT_FOUND' },
      });
    });

    it('refuses providers it cannot sync yet', async () => {
      store.current = connection({ provider: 'meta_ads' });
      expect(await service(new ScriptedSource([])).syncWindow(REF, WINDOW, 'w')).toMatchObject({
        ok: false,
        error: { code: 'CONFIG_INVALID' },
      });
    });
  });

  describe('syncWindow for GA4', () => {
    const report = (rows: number, rowCount: number) => ({
      dimensionHeaders: GA4_DIMENSIONS.map((name) => ({ name })),
      metricHeaders: GA4_METRICS.map((name) => ({ name })),
      rows: Array.from({ length: rows }, (_, i) => ({
        dimensionValues: [
          '20261201',
          'Organic Search',
          'google',
          'organic',
          '(organic)',
          `/p${String(i)}`,
          'mobile',
        ].map((value) => ({ value })),
        metricValues: ['10', '8', '5', '6', '1', '1500.5'].map((value) => ({ value })),
      })),
      rowCount,
      metadata: { currencyCode: 'THB', timeZone: 'Asia/Bangkok' },
    });

    class ScriptedGa4 implements Ga4Source {
      readonly requests: Ga4ReportRequest[] = [];
      readonly #pages: Result<unknown, AppError>[];
      constructor(pages: Result<unknown, AppError>[]) {
        this.#pages = pages;
      }
      runReport(request: Ga4ReportRequest) {
        this.requests.push(request);
        return Promise.resolve(this.#pages.shift() ?? ok(report(0, 0)));
      }
    }

    beforeEach(() => {
      store.current = connection({ provider: 'ga4', externalAccount: 'properties/42' });
    });

    it('asks for the largest page GA4 allows by default', async () => {
      const ga4 = new ScriptedGa4([ok(report(1, 1))]);
      await service(undefined, ga4).syncWindow(REF, WINDOW, 'w');
      expect(ga4.requests).toEqual([
        { property: 'properties/42', window: WINDOW, offset: 0, limit: 100_000 },
      ]);
    });

    it('pages by offset until it has every row the report counts', async () => {
      const ga4 = new ScriptedGa4([ok(report(4, 6)), ok(report(2, 6))]);
      const result = await service(undefined, ga4, undefined, SMALL).syncWindow(REF, WINDOW, 'w');
      expect(result).toEqual({ ok: true, value: { rowsWritten: 6, skipped: false } });
      expect(ga4.requests.map((request) => request.offset)).toEqual([0, 4]);
      expect(ga4.requests[0]).toMatchObject({ property: 'properties/42', limit: 4 });
      expect(store.ga4Commits[0]?.facts[0]).toMatchObject({
        revenueMinor: 150_050,
        currency: 'THB',
        landingPage: '/p0',
      });
    });

    it('stops at a full last page when the count says so', async () => {
      const ga4 = new ScriptedGa4([ok(report(4, 4))]);
      expect(
        await service(undefined, ga4, undefined, SMALL).syncWindow(REF, WINDOW, 'w'),
      ).toMatchObject({ ok: true, value: { rowsWritten: 4 } });
      expect(ga4.requests).toHaveLength(1);
    });

    it('fails loudly on a report outside the contract', async () => {
      const ga4 = new ScriptedGa4([ok({ ...report(1, 1), metricHeaders: [{ name: 'sessions' }] })]);
      const result = await service(undefined, ga4).syncWindow(REF, WINDOW, 'w');
      expect(result).toMatchObject({
        ok: false,
        error: {
          code: 'INTERNAL',
          message: expect.stringContaining('GA4 returned data outside the contract') as string,
        },
      });
      expect(store.failures[0]).toMatchObject({ needsAttention: false });
    });

    it('flags the connection when GA4 refuses our access', async () => {
      const ga4 = new ScriptedGa4([err(new AppError('FORBIDDEN', 'add the service account'))]);
      await service(undefined, ga4).syncWindow(REF, WINDOW, 'w');
      expect(store.failures[0]).toMatchObject({ needsAttention: true });
    });

    it('fails closed without the Google service account', async () => {
      expect(await service(undefined, undefined).syncWindow(REF, WINDOW, 'w')).toMatchObject({
        ok: false,
        error: { code: 'CONFIG_INVALID' },
      });
    });

    it('refuses to page forever', async () => {
      const ga4 = new ScriptedGa4([]);
      ga4.runReport = (request) => {
        ga4.requests.push(request);
        return Promise.resolve(ok(report(4, 10_000_000)));
      };
      expect(await service(undefined, ga4, 2, SMALL).syncWindow(REF, WINDOW, 'w')).toMatchObject({
        ok: false,
        error: { message: expect.stringContaining('More than 2 pages') as string },
      });
      expect(ga4.requests.map((request) => request.offset)).toEqual([0, 4]);
      expect(store.ga4Commits).toEqual([]);
    });

    describe('planSync when the history was empty', () => {
      beforeEach(() => {
        store.current = connection({
          provider: 'ga4',
          externalAccount: 'properties/42',
          syncedThrough: '2026-11-14' as LocalDate,
        });
      });

      it('asks GA4 for one row over the synced days and restarts when there is one', async () => {
        const ga4 = new ScriptedGa4([ok(report(1, 40))]);
        await service(undefined, ga4).planSync(REF);
        expect(ga4.requests).toEqual([
          {
            property: 'properties/42',
            window: { start: '2026-11-01', end: '2026-11-14' },
            offset: 0,
            limit: 1,
          },
        ]);
        expect(store.restarts).toBe(1);
      });

      it('carries on while GA4 still has nothing', async () => {
        await service(undefined, new ScriptedGa4([ok(report(0, 0))])).planSync(REF);
        expect(store.restarts).toBe(0);
      });

      it('ignores a report outside the contract and plans as usual', async () => {
        const plan = await service(undefined, new ScriptedGa4([ok({ rows: 'nope' })])).planSync(
          REF,
        );
        expect(store.restarts).toBe(0);
        expect(plan.ok).toBe(true);
      });

      it('ignores a failed request and plans as usual', async () => {
        const ga4 = new ScriptedGa4([err(new AppError('RATE_LIMITED', 'slow down'))]);
        expect((await service(undefined, ga4).planSync(REF)).ok).toBe(true);
        expect(store.restarts).toBe(0);
      });

      it('plans as usual without the Google service account', async () => {
        expect((await service(undefined, undefined).planSync(REF)).ok).toBe(true);
        expect(store.restarts).toBe(0);
      });
    });
  });

  it('lists connections not synced within the interval', async () => {
    expect(await service(undefined).listDueConnections(25)).toEqual([REF]);
    expect(store.dueQueries).toEqual([
      { syncedBefore: new Date('2026-12-11T03:05:00Z'), limit: 25 },
    ]);
  });
});
