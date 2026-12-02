import type {
  AnomalyId,
  AnomalyService,
  AnomalyView,
  BrandId,
  LocalDate,
  WeeklyReportService,
  WeeklySummary,
} from '@agency-os/analytics';
import { ok, type TenantId, type UserId } from '@agency-os/kernel';
import { describe, expect, it, vi } from 'vitest';
import { createAnalyticsAdapter, toAnomalyDto, toWeeklySummaryDto } from './analytics.js';

const d = (value: string) => value as LocalDate;
const SCOPE = {
  tenantId: '00000000-0000-7000-8000-00000000000a' as TenantId,
  userId: '00000000-0000-7000-8000-0000000000a1' as UserId,
};
const BRAND = '00000000-0000-7000-8000-0000000000b1';
const ANOMALY = '00000000-0000-7000-8000-0000000000e1';

const pair = (thisWeek: number, lastWeek: number, changePct: number | null) => ({
  thisWeek,
  lastWeek,
  changePct,
});

function summary(): WeeklySummary {
  return {
    week: { start: d('2026-11-23'), end: d('2026-11-29') },
    previousWeek: { start: d('2026-11-16'), end: d('2026-11-22') },
    averageWeeks: { start: d('2026-10-26'), end: d('2026-11-22') },
    complete: false,
    metrics: [
      {
        metric: 'sessions',
        currency: null,
        thisWeek: 0,
        lastWeek: 0,
        fourWeekAverage: 0,
        changeVsLastWeekPct: null,
        changeVsAveragePct: null,
      },
      {
        metric: 'revenue',
        currency: 'THB',
        thisWeek: 150,
        lastWeek: 100,
        fourWeekAverage: 50,
        changeVsLastWeekPct: 50,
        changeVsAveragePct: 200,
      },
    ],
    channels: [
      {
        channel: 'Direct',
        currency: 'THB',
        sessions: pair(2, 1, 100),
        keyEvents: pair(0, 0, null),
        revenueMinor: pair(0, 0, null),
      },
    ],
    campaigns: [
      {
        adAccount: 'act_1',
        campaignId: '9',
        campaignName: 'Workshops',
        currency: 'THB',
        spendMinor: pair(10, 0, null),
        leads: pair(1, 2, -50),
        purchases: pair(0, 0, null),
      },
    ],
    freshness: [
      {
        provider: 'ga4',
        account: 'properties/1',
        status: 'active',
        syncedThrough: d('2026-11-29'),
        lastSyncedAt: new Date('2026-11-30T01:00:00Z'),
        lagging: false,
      },
      {
        provider: 'meta_ads',
        account: 'act_1',
        status: 'needs_attention',
        syncedThrough: null,
        lastSyncedAt: null,
        lagging: true,
      },
    ],
  };
}

function anomaly(overrides: Partial<AnomalyView> = {}): AnomalyView {
  return {
    id: ANOMALY as AnomalyId,
    brandId: BRAND as BrandId,
    metric: 'meta_spend',
    date: d('2026-11-30'),
    value: 0,
    expected: 500_00,
    deviationPct: -100,
    zScore: null,
    baselineSize: 6,
    direction: 'down',
    severity: 'critical',
    currency: 'THB',
    status: 'open',
    acknowledgedBy: null,
    acknowledgedAt: null,
    createdAt: new Date('2026-12-01T02:00:00Z'),
    ...overrides,
  };
}

describe('toWeeklySummaryDto', () => {
  it('maps every section and leaves out what is null rather than sending null', () => {
    expect(toWeeklySummaryDto(summary())).toEqual({
      week: { start: '2026-11-23', end: '2026-11-29' },
      previousWeek: { start: '2026-11-16', end: '2026-11-22' },
      averageWeeks: { start: '2026-10-26', end: '2026-11-22' },
      complete: false,
      metrics: [
        { metric: 'sessions', thisWeek: 0, lastWeek: 0, fourWeekAverage: 0 },
        {
          metric: 'revenue',
          currency: 'THB',
          thisWeek: 150,
          lastWeek: 100,
          fourWeekAverage: 50,
          changeVsLastWeekPct: 50,
          changeVsAveragePct: 200,
        },
      ],
      channels: [
        {
          channel: 'Direct',
          currency: 'THB',
          sessions: { thisWeek: 2, lastWeek: 1, changePct: 100 },
          keyEvents: { thisWeek: 0, lastWeek: 0 },
          revenueMinor: { thisWeek: 0, lastWeek: 0 },
        },
      ],
      campaigns: [
        {
          adAccount: 'act_1',
          campaignId: '9',
          campaignName: 'Workshops',
          currency: 'THB',
          spendMinor: { thisWeek: 10, lastWeek: 0 },
          leads: { thisWeek: 1, lastWeek: 2, changePct: -50 },
          purchases: { thisWeek: 0, lastWeek: 0 },
        },
      ],
      freshness: [
        {
          provider: 'ga4',
          account: 'properties/1',
          status: 'active',
          syncedThrough: '2026-11-29',
          lastSyncedAt: '2026-11-30T01:00:00.000Z',
          lagging: false,
        },
        { provider: 'meta_ads', account: 'act_1', status: 'needs_attention', lagging: true },
      ],
    });
  });
});

describe('toAnomalyDto', () => {
  it('maps an open anomaly without the absent fields', () => {
    expect(toAnomalyDto(anomaly())).toEqual({
      id: ANOMALY,
      brandId: BRAND,
      metric: 'meta_spend',
      date: '2026-11-30',
      value: 0,
      expected: 500_00,
      deviationPct: -100,
      baselineSize: 6,
      direction: 'down',
      severity: 'critical',
      currency: 'THB',
      status: 'open',
      detectedAt: '2026-12-01T02:00:00.000Z',
    });
  });

  it('includes who acknowledged it and when', () => {
    const dto = toAnomalyDto(
      anomaly({
        deviationPct: null,
        zScore: 3.5,
        currency: null,
        status: 'acknowledged',
        acknowledgedBy: SCOPE.userId,
        acknowledgedAt: new Date('2026-12-01T03:00:00Z'),
      }),
    );
    expect(dto).toMatchObject({
      zScore: 3.5,
      acknowledgedBy: SCOPE.userId,
      acknowledgedAt: '2026-12-01T03:00:00.000Z',
    });
    expect(dto).not.toHaveProperty('deviationPct');
    expect(dto).not.toHaveProperty('currency');
  });
});

describe('createAnalyticsAdapter (reporting)', () => {
  function adapter() {
    const weeklySummary = vi.fn<WeeklyReportService['weeklySummary']>(() =>
      Promise.resolve(ok(summary())),
    );
    const listAnomalies = vi.fn<AnomalyService['listAnomalies']>(() =>
      Promise.resolve(ok({ items: [anomaly()], nextAfter: ANOMALY as AnomalyId })),
    );
    const acknowledge = vi.fn<AnomalyService['acknowledge']>(() =>
      Promise.resolve(ok(anomaly({ status: 'acknowledged' }))),
    );
    const anomalies: AnomalyService = {
      listScanTenants: vi.fn(),
      scanTenant: vi.fn(),
      listAnomalies,
      acknowledge,
    };
    const unused = {} as never;
    return {
      weeklySummary,
      listAnomalies,
      acknowledge,
      port: createAnalyticsAdapter(unused, unused, unused, unused, {
        weekly: { weeklySummary },
        anomalies,
      }),
    };
  }

  it('asks for the weekly summary of the brand in the caller tenant', async () => {
    const { weeklySummary, port } = adapter();
    const result = await port.weeklySummary(SCOPE, BRAND, { weekStart: '2026-11-23' });
    expect(result.ok).toBe(true);
    expect(weeklySummary).toHaveBeenCalledWith({
      tenantId: SCOPE.tenantId,
      brandId: BRAND,
      weekStart: '2026-11-23',
    });
  });

  it('lists anomalies with the filters given and passes the next page on', async () => {
    const { listAnomalies, port } = adapter();
    const result = await port.listAnomalies(SCOPE, BRAND, {
      status: 'open',
      limit: 10,
      after: ANOMALY,
    });
    expect(result).toEqual(ok({ items: [toAnomalyDto(anomaly())], nextAfter: ANOMALY }));
    expect(listAnomalies).toHaveBeenCalledWith({
      tenantId: SCOPE.tenantId,
      brandId: BRAND,
      status: 'open',
      limit: 10,
      after: ANOMALY,
    });
    await port.listAnomalies(SCOPE, BRAND, { limit: 5 });
    expect(listAnomalies).toHaveBeenLastCalledWith({
      tenantId: SCOPE.tenantId,
      brandId: BRAND,
      limit: 5,
    });
  });

  it('lists the last page without a next marker', async () => {
    const { listAnomalies, port } = adapter();
    listAnomalies.mockResolvedValueOnce(ok({ items: [] }));
    expect(await port.listAnomalies(SCOPE, BRAND, { limit: 5 })).toEqual(ok({ items: [] }));
  });

  it('acknowledges as the caller', async () => {
    const { acknowledge, port } = adapter();
    const result = await port.acknowledgeAnomaly(SCOPE, BRAND, ANOMALY);
    expect(result).toMatchObject({ ok: true, value: { status: 'acknowledged' } });
    expect(acknowledge).toHaveBeenCalledWith({
      tenantId: SCOPE.tenantId,
      brandId: BRAND,
      anomalyId: ANOMALY,
      userId: SCOPE.userId,
    });
  });
});
