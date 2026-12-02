import { describe, expect, it } from 'vitest';
import type { BrandId } from './connection.js';
import type { LocalDate } from './local-date.js';
import {
  buildSeries,
  coverageOf,
  isMarketingMetric,
  MARKETING_METRICS,
  METRICS,
  minVolumeOf,
  valueOn,
  weeksFrom,
  type MetricPoint,
} from './marketing-metrics.js';

const d = (value: string) => value as LocalDate;
const A = '01938f3e-0000-7000-8000-0000000000a1' as BrandId;
const B = '01938f3e-0000-7000-8000-0000000000b2' as BrandId;

const point = (
  overrides: Partial<MetricPoint> & Pick<MetricPoint, 'date' | 'value'>,
): MetricPoint => ({
  brandId: A,
  metric: 'sessions',
  currency: null,
  ...overrides,
});

describe('metric definitions', () => {
  it('lists eight metrics across the three providers', () => {
    expect(MARKETING_METRICS).toEqual([
      'search_clicks',
      'search_impressions',
      'sessions',
      'key_events',
      'revenue',
      'meta_spend',
      'meta_leads',
      'meta_purchases',
    ]);
    expect(new Set(MARKETING_METRICS.map((metric) => METRICS[metric].provider))).toEqual(
      new Set(['search_console', 'ga4', 'meta_ads']),
    );
  });

  it('keeps every volume floor at 3 or more, which the stored direction check relies on', () => {
    for (const metric of MARKETING_METRICS) {
      expect(METRICS[metric].minVolume).toBeGreaterThanOrEqual(3);
    }
  });

  it.each([
    ['sessions', true],
    ['meta_spend', true],
    ['toString', false],
    ['bookings', false],
  ])('isMarketingMetric(%s) = %s', (value, expected) => {
    expect(isMarketingMetric(value)).toBe(expected);
  });

  it.each([
    ['sessions', null, 20],
    ['revenue', 'THB', 100_000],
    ['meta_spend', 'USD', 30_000],
    ['revenue', 'JPY', 1_000],
    ['revenue', null, 1_000],
  ] as const)('the floor of %s in %s is %s', (metric, currency, expected) => {
    expect(minVolumeOf(metric, currency)).toBe(expected);
  });
});

describe('coverageOf', () => {
  const connection = (overrides: Partial<Parameters<typeof coverageOf>[0][number]> = {}) => ({
    brandId: A,
    provider: 'ga4' as const,
    historyStart: d('2026-01-01'),
    syncedThrough: d('2026-11-30') as LocalDate | null,
    ...overrides,
  });

  it('runs from the latest history start to the earliest synced day per brand and provider', () => {
    expect(
      coverageOf([
        connection(),
        connection({ historyStart: d('2026-03-01'), syncedThrough: d('2026-11-28') }),
        connection({ provider: 'meta_ads', syncedThrough: d('2026-11-29') }),
        connection({ brandId: B }),
      ]),
    ).toEqual([
      { brandId: A, provider: 'ga4', from: '2026-03-01', through: '2026-11-28' },
      { brandId: A, provider: 'meta_ads', from: '2026-01-01', through: '2026-11-29' },
      { brandId: B, provider: 'ga4', from: '2026-01-01', through: '2026-11-30' },
    ]);
  });

  it('has none while any connection of the provider has not synced', () => {
    expect(coverageOf([connection(), connection({ syncedThrough: null })])).toEqual([]);
    expect(coverageOf([connection({ syncedThrough: null }), connection()])).toEqual([]);
  });

  it('has none when the synced days end before the history starts', () => {
    expect(
      coverageOf([
        connection({ syncedThrough: d('2026-05-01') }),
        connection({ historyStart: d('2026-06-01') }),
      ]),
    ).toEqual([]);
  });
});

describe('buildSeries', () => {
  const coverage = [
    { brandId: A, provider: 'ga4' as const, from: d('2026-11-01'), through: d('2026-11-05') },
  ];

  it('zero-fills missing days and sums several rows of a day', () => {
    const series = buildSeries(
      [
        point({ date: d('2026-11-02'), value: 10 }),
        point({ date: d('2026-11-02'), value: 5 }),
        point({ date: d('2026-11-05'), value: 7 }),
        point({ date: d('2026-11-06'), value: 99 }),
        point({ date: d('2026-10-31'), value: 99 }),
        point({ brandId: B, date: d('2026-11-03'), value: 99 }),
      ],
      coverage,
      d('2026-10-01'),
    );
    const sessions = series.find((one) => one.metric === 'sessions');
    expect(sessions).toEqual({
      brandId: A,
      metric: 'sessions',
      currency: null,
      from: '2026-11-01',
      through: '2026-11-05',
      values: [0, 15, 0, 0, 7],
    });
    // Every GA4 metric gets a series, even an all-zero one.
    expect(series.map((one) => one.metric)).toEqual(['sessions', 'key_events', 'revenue']);
  });

  it('starts at the window when the coverage starts earlier, and skips coverage before it', () => {
    const [first] = buildSeries([], coverage, d('2026-11-04'));
    expect(first).toMatchObject({ from: '2026-11-04', values: [0, 0] });
    expect(buildSeries([], coverage, d('2026-11-06'))).toEqual([]);
  });

  it('keeps the currency of money metrics and leaves out a metric in two currencies', () => {
    const series = buildSeries(
      [
        point({ metric: 'revenue', currency: 'THB', date: d('2026-11-01'), value: 100 }),
        point({ metric: 'key_events', date: d('2026-11-01'), value: 1 }),
      ],
      coverage,
      d('2026-11-01'),
    );
    expect(series.find((one) => one.metric === 'revenue')?.currency).toBe('THB');
    const mixed = buildSeries(
      [
        point({ metric: 'revenue', currency: 'THB', date: d('2026-11-01'), value: 100 }),
        point({ metric: 'revenue', currency: 'USD', date: d('2026-11-02'), value: 100 }),
      ],
      coverage,
      d('2026-11-01'),
    );
    expect(mixed.map((one) => one.metric)).toEqual(['sessions', 'key_events']);
  });
});

describe('valueOn and weeksFrom', () => {
  const [series] = buildSeries(
    [point({ date: d('2026-11-03'), value: 4 })],
    [{ brandId: A, provider: 'ga4', from: d('2026-11-01'), through: d('2026-11-05') }],
    d('2026-11-01'),
  );

  it('reads a day inside the series and nothing outside it', () => {
    if (series === undefined) throw new Error('no series');
    expect(valueOn(series, d('2026-11-03'))).toBe(4);
    expect(valueOn(series, d('2026-11-01'))).toBe(0);
    expect(valueOn(series, d('2026-11-05'))).toBe(0);
    expect(valueOn(series, d('2026-10-31'))).toBeUndefined();
    expect(valueOn(series, d('2026-11-06'))).toBeUndefined();
  });

  it('moves by whole weeks', () => {
    expect(weeksFrom(d('2026-11-30'), -2)).toBe('2026-11-16');
    expect(weeksFrom(d('2026-11-30'), 1)).toBe('2026-12-07');
  });
});
