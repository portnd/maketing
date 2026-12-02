import type { TenantId } from '@agency-os/kernel';
import { ManualClock } from '@agency-os/testing';
import { describe, expect, it } from 'vitest';
import type { BrandId } from '../domain/connection.js';
import type { LocalDate } from '../domain/local-date.js';
import type { MetricPoint } from '../domain/marketing-metrics.js';
import {
  createWeeklyReportService,
  type CampaignWeeks,
  type ChannelWeeks,
  type ConnectionFreshness,
  type WeeklyReportStore,
} from './weekly-report.js';

const REF = {
  tenantId: '01938f3e-0000-7000-8000-000000000001' as TenantId,
  brandId: '01938f3e-0000-7000-8000-000000000003' as BrandId,
};
const d = (value: string) => value as LocalDate;

class FakeStore implements WeeklyReportStore {
  connectionRows: ConnectionFreshness[] = [];
  points: MetricPoint[] = [];
  channels: ChannelWeeks[] = [];
  campaigns: CampaignWeeks[] = [];
  readonly calls: unknown[] = [];

  connections(ref: unknown) {
    this.calls.push(['connections', ref]);
    return Promise.resolve(this.connectionRows);
  }
  dailyTotals(tenantId: TenantId, query: unknown) {
    this.calls.push(['dailyTotals', tenantId, query]);
    return Promise.resolve(this.points);
  }
  channelWeeks(ref: unknown, weeks: unknown) {
    this.calls.push(['channelWeeks', ref, weeks]);
    return Promise.resolve(this.channels);
  }
  campaignWeeks(ref: unknown, weeks: unknown) {
    this.calls.push(['campaignWeeks', ref, weeks]);
    return Promise.resolve(this.campaigns);
  }
}

const connection = (overrides: Partial<ConnectionFreshness> = {}): ConnectionFreshness => ({
  provider: 'ga4',
  externalAccount: 'properties/1',
  status: 'active',
  syncedThrough: d('2026-11-30'),
  lastSyncedAt: new Date('2026-12-01T00:00:00Z'),
  ...overrides,
});

function setup() {
  const store = new FakeStore();
  // Wednesday 2026-12-02 in Bangkok.
  const clock = new ManualClock('2026-12-02T02:00:00Z');
  return { store, service: createWeeklyReportService({ store, clock }) };
}

describe('weekly summary', () => {
  it('defaults to the last complete week and reads five weeks of totals for the brand', async () => {
    const { store, service } = setup();
    store.connectionRows = [connection()];
    const result = await service.weeklySummary(REF);
    expect(result).toMatchObject({
      ok: true,
      value: {
        week: { start: '2026-11-23', end: '2026-11-29' },
        previousWeek: { start: '2026-11-16', end: '2026-11-22' },
        averageWeeks: { start: '2026-10-26', end: '2026-11-22' },
        complete: true,
      },
    });
    expect(store.calls).toContainEqual([
      'dailyTotals',
      REF.tenantId,
      { brandId: REF.brandId, activeOnly: false, range: { from: '2026-10-26', to: '2026-11-29' } },
    ]);
    const weeks = {
      week: { start: '2026-11-23', end: '2026-11-29' },
      previousWeek: { start: '2026-11-16', end: '2026-11-22' },
    };
    expect(store.calls).toContainEqual(['channelWeeks', REF, expect.objectContaining(weeks)]);
    expect(store.calls).toContainEqual(['campaignWeeks', REF, expect.objectContaining(weeks)]);
  });

  it('summarises metrics, top movers and freshness', async () => {
    const { store, service } = setup();
    store.connectionRows = [
      connection(),
      connection({
        provider: 'meta_ads',
        externalAccount: 'act_1',
        syncedThrough: d('2026-11-27'),
      }),
      connection({ provider: 'search_console', status: 'paused', syncedThrough: null }),
    ];
    store.points = [
      {
        brandId: REF.brandId,
        metric: 'sessions',
        date: d('2026-11-24'),
        value: 30,
        currency: null,
      },
    ];
    store.channels = [
      {
        channel: 'Organic Search',
        currency: 'THB',
        sessions: { thisWeek: 20, lastWeek: 10 },
        keyEvents: { thisWeek: 2, lastWeek: 0 },
        revenueMinor: { thisWeek: 0, lastWeek: 0 },
      },
      {
        channel: 'Direct',
        currency: 'THB',
        sessions: { thisWeek: 5, lastWeek: 5 },
        keyEvents: { thisWeek: 0, lastWeek: 0 },
        revenueMinor: { thisWeek: 0, lastWeek: 0 },
      },
    ];
    store.campaigns = [
      {
        adAccount: 'act_1',
        campaignId: '1',
        campaignName: 'Sound bath',
        currency: 'THB',
        spendMinor: { thisWeek: 0, lastWeek: 500_00 },
        leads: { thisWeek: 0, lastWeek: 4 },
        purchases: { thisWeek: 0, lastWeek: 0 },
      },
    ];
    const result = await service.weeklySummary({ ...REF, weekStart: '2026-11-23' });
    if (!result.ok) throw result.error;
    const summary = result.value;
    // Meta lags behind the week's end, so the week is not complete; the paused source is ignored.
    expect(summary.complete).toBe(false);
    expect(summary.freshness.map((source) => [source.provider, source.lagging])).toEqual([
      ['ga4', false],
      ['meta_ads', true],
      ['search_console', true],
    ]);
    expect(summary.metrics.map((metric) => metric.metric)).toEqual([
      'search_clicks',
      'search_impressions',
      'sessions',
      'key_events',
      'revenue',
      'meta_spend',
      'meta_leads',
      'meta_purchases',
    ]);
    expect(summary.metrics.find((metric) => metric.metric === 'sessions')).toMatchObject({
      thisWeek: 30,
      lastWeek: 0,
    });
    expect(summary.channels).toEqual([
      {
        channel: 'Organic Search',
        currency: 'THB',
        sessions: { thisWeek: 20, lastWeek: 10, changePct: 100 },
        keyEvents: { thisWeek: 2, lastWeek: 0, changePct: null },
        revenueMinor: { thisWeek: 0, lastWeek: 0, changePct: null },
      },
    ]);
    expect(summary.campaigns).toEqual([
      {
        adAccount: 'act_1',
        campaignId: '1',
        campaignName: 'Sound bath',
        currency: 'THB',
        spendMinor: { thisWeek: 0, lastWeek: 500_00, changePct: -100 },
        leads: { thisWeek: 0, lastWeek: 4, changePct: -100 },
        purchases: { thisWeek: 0, lastWeek: 0, changePct: null },
      },
    ]);
  });

  it('is never complete without an active connection', async () => {
    const { service } = setup();
    const result = await service.weeklySummary(REF);
    expect(result).toMatchObject({ ok: true, value: { complete: false, metrics: [] } });
  });

  it('accepts the current, partial week', async () => {
    const { store, service } = setup();
    store.connectionRows = [connection()];
    const result = await service.weeklySummary({ ...REF, weekStart: '2026-11-30' });
    expect(result).toMatchObject({ ok: true, value: { complete: false } });
  });

  it.each(['2026-12-01', '2026-12-07', '2026-02-30', 'last week'])(
    'refuses weekStart %s before reading anything',
    async (weekStart) => {
      const { store, service } = setup();
      const result = await service.weeklySummary({ ...REF, weekStart });
      expect(result).toMatchObject({
        ok: false,
        error: { code: 'VALIDATION_FAILED', details: { field: 'weekStart' } },
      });
      expect(store.calls).toEqual([]);
    },
  );
});
