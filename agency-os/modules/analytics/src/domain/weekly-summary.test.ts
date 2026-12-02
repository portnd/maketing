import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { BrandId } from './connection.js';
import { addDays, type LocalDate } from './local-date.js';
import type { MetricPoint } from './marketing-metrics.js';
import {
  changePct,
  freshnessOf,
  lastCompleteWeek,
  parseWeekStart,
  reportWeeks,
  summariseMetrics,
  topMovers,
  weekPair,
  weekStartOf,
} from './weekly-summary.js';

const d = (value: string) => value as LocalDate;
const BRAND = '01938f3e-0000-7000-8000-0000000000a1' as BrandId;
const point = (
  overrides: Partial<MetricPoint> & Pick<MetricPoint, 'date' | 'value'>,
): MetricPoint => ({
  brandId: BRAND,
  metric: 'sessions',
  currency: null,
  ...overrides,
});

describe('weeks', () => {
  it.each([
    ['2026-11-30', '2026-11-30'],
    ['2026-12-02', '2026-11-30'],
    ['2026-12-06', '2026-11-30'],
    ['2026-12-07', '2026-12-07'],
    ['1970-01-01', '1969-12-29'],
  ])('the week of %s starts on %s', (date, monday) => {
    expect(weekStartOf(d(date))).toBe(monday);
  });

  it('starts every week on a Monday, at most six days back', () => {
    fc.assert(
      fc.property(fc.integer({ min: -20_000, max: 40_000 }), (offset) => {
        const date = addDays(d('2000-01-01'), offset);
        const start = weekStartOf(date);
        expect(new Date(`${start}T00:00:00Z`).getUTCDay()).toBe(1);
        expect(start <= date && addDays(start, 6) >= date).toBe(true);
      }),
    );
  });

  it.each([
    ['2026-11-30', '2026-11-30'],
    ['2026-12-01', undefined],
    ['2026-02-30', undefined],
    ['30/11/2026', undefined],
  ])('parseWeekStart(%s) = %s', (value, expected) => {
    expect(parseWeekStart(value)).toBe(expected);
  });

  it('defaults to the last week that has ended', () => {
    expect(lastCompleteWeek(d('2026-12-02'))).toBe('2026-11-23');
    expect(lastCompleteWeek(d('2026-11-30'))).toBe('2026-11-23');
    expect(lastCompleteWeek(d('2026-11-29'))).toBe('2026-11-16');
  });

  it('compares a week with the one before and the four before it', () => {
    expect(reportWeeks(d('2026-11-23'))).toEqual({
      week: { start: '2026-11-23', end: '2026-11-29' },
      previousWeek: { start: '2026-11-16', end: '2026-11-22' },
      averageWeeks: { start: '2026-10-26', end: '2026-11-22' },
    });
  });
});

describe('changePct', () => {
  it.each([
    [150, 100, 50],
    [50, 100, -50],
    [100, 100, 0],
    [1, 3, -66.7],
    [2, 3, -33.3],
    [-50, -100, 50],
    [5, 0, null],
  ])('%s against %s is %s %', (current, previous, expected) => {
    expect(changePct(current, previous)).toBe(expected);
  });
});

describe('summariseMetrics', () => {
  const weeks = reportWeeks(d('2026-11-23'));

  it('totals this week, last week and the four-week average for connected providers only', () => {
    const points = [
      point({ date: d('2026-11-23'), value: 60 }),
      point({ date: d('2026-11-29'), value: 60 }),
      point({ date: d('2026-11-30'), value: 999 }),
      point({ date: d('2026-11-16'), value: 100 }),
      point({ date: d('2026-11-01'), value: 101 }),
      point({ date: d('2026-10-25'), value: 999 }),
      point({ metric: 'revenue', currency: 'THB', date: d('2026-11-24'), value: 150_00 }),
    ];
    const summary = summariseMetrics(points, weeks, new Set(['ga4']));
    expect(summary).toEqual([
      {
        metric: 'sessions',
        currency: null,
        thisWeek: 120,
        lastWeek: 100,
        // (100 + 101) / 4 = 50.25
        fourWeekAverage: 50,
        changeVsLastWeekPct: 20,
        changeVsAveragePct: 140,
      },
      {
        metric: 'key_events',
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
        thisWeek: 15_000,
        lastWeek: 0,
        fourWeekAverage: 0,
        changeVsLastWeekPct: null,
        changeVsAveragePct: null,
      },
    ]);
  });

  it('lists a money metric once per currency and rounds negative averages away from zero', () => {
    const points = [
      point({ metric: 'meta_spend', currency: 'USD', date: d('2026-11-16'), value: 6 }),
      point({ metric: 'meta_spend', currency: 'THB', date: d('2026-11-16'), value: 2 }),
      point({ metric: 'revenue', currency: 'THB', date: d('2026-11-16'), value: -6 }),
    ];
    const summary = summariseMetrics(points, weeks, new Set(['meta_ads', 'ga4']));
    expect(
      summary
        .filter((row) => row.metric === 'meta_spend' || row.metric === 'revenue')
        .map((row) => [row.metric, row.currency, row.fourWeekAverage]),
    ).toEqual([
      ['revenue', 'THB', -2],
      ['meta_spend', 'THB', 1],
      ['meta_spend', 'USD', 2],
    ]);
  });

  it('lists nothing for a brand without connections', () => {
    expect(
      summariseMetrics([point({ date: d('2026-11-23'), value: 1 })], weeks, new Set()),
    ).toEqual([]);
  });
});

describe('topMovers', () => {
  const rows = [
    { key: 'a', pair: weekPair(10, 0) },
    { key: 'b', pair: weekPair(0, 30) },
    { key: 'c', pair: weekPair(5, 5) },
    { key: 'd', pair: weekPair(20, 10) },
    { key: 'e', pair: weekPair(0, 10) },
  ];

  it('orders by absolute change, leaves out rows that did not move and keeps ties stable', () => {
    expect(
      topMovers(
        rows,
        (row) => row.pair,
        (row) => row.key,
      ).map((row) => row.key),
    ).toEqual(['b', 'a', 'd', 'e']);
  });

  it('keeps at most the limit', () => {
    expect(
      topMovers(
        rows,
        (row) => row.pair,
        (row) => row.key,
        2,
      ),
    ).toHaveLength(2);
  });

  it('pairs a measure with its change', () => {
    expect(weekPair(15, 10)).toEqual({ thisWeek: 15, lastWeek: 10, changePct: 50 });
  });
});

describe('freshnessOf', () => {
  const weeks = reportWeeks(d('2026-11-23'));
  const base = {
    provider: 'ga4' as const,
    account: 'properties/1',
    status: 'active' as const,
    lastSyncedAt: null,
  };

  it.each([
    ['2026-11-29', false],
    ['2026-12-01', false],
    ['2026-11-28', true],
    [null, true],
  ])('a source synced through %s is lagging: %s', (syncedThrough, lagging) => {
    expect(
      freshnessOf({ ...base, syncedThrough: syncedThrough as LocalDate | null }, weeks).lagging,
    ).toBe(lagging);
  });
});
