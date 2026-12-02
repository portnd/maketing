import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  ANOMALY_LOOKBACK_DAYS,
  ANOMALY_POLICY,
  baselineOf,
  detectAnomalies,
  detectAnomaly,
  median,
  SEVERITIES,
} from './anomaly-detection.js';
import type { BrandId } from './connection.js';
import { addDays, type LocalDate } from './local-date.js';
import { METRICS, type MarketingMetric, type MetricSeries } from './marketing-metrics.js';

const d = (value: string) => value as LocalDate;
const BRAND = '01938f3e-0000-7000-8000-0000000000b1' as BrandId;

/** A series of `values` ending on `through`. */
function series(
  values: readonly number[],
  options: { metric?: MarketingMetric; through?: string; currency?: string | null } = {},
): MetricSeries {
  const through = d(options.through ?? '2026-11-30');
  return {
    brandId: BRAND,
    metric: options.metric ?? 'sessions',
    currency: options.currency ?? null,
    from: addDays(through, -(values.length - 1)),
    through,
    values,
  };
}

describe('median', () => {
  it.each([
    [[], undefined],
    [[5], 5],
    [[3, 1, 2], 2],
    [[4, 1, 3, 2], 2.5],
    [[-4, 10], 3],
  ])('median(%j) = %s', (values, expected) => {
    expect(median(values)).toBe(expected);
  });

  it('does not reorder its input', () => {
    const values = [3, 1, 2];
    median(values);
    expect(values).toEqual([3, 1, 2]);
  });
});

describe('detectAnomaly', () => {
  const steady = [100, 100, 100, 100, 100, 100, 100, 100];

  it('flags a drop to zero on a steady series as critical', () => {
    expect(detectAnomaly(0, steady, 20)).toEqual({
      value: 0,
      expected: 100,
      deviationPct: -100,
      zScore: -20,
      baselineSize: 8,
      direction: 'down',
      severity: 'critical',
    });
  });

  it.each([
    [124, undefined],
    [125, 'info'],
    [139, 'info'],
    [140, 'warning'],
    [159, 'warning'],
    [160, 'critical'],
    [75, 'info'],
    [60, 'warning'],
    [40, 'critical'],
  ])('rates %s against a steady 100 as %s', (value, severity) => {
    expect(detectAnomaly(value, steady, 20)?.severity).toBe(severity);
  });

  it('needs the z-score too: a 40 % swing on a noisy series is normal', () => {
    // Median 100, MAD 30 → σ ≈ 44.5; 140 is only z ≈ 0.9.
    const noisy = [70, 130, 100, 60, 140, 100, 70, 130];
    expect(detectAnomaly(140, noisy, 20)).toBeUndefined();
    expect(detectAnomaly(400, noisy, 20)).toMatchObject({ direction: 'up', severity: 'critical' });
  });

  it('needs the relative change too: a high z-score on a tiny change is not an anomaly', () => {
    // MAD 1 → σ = 1.4826 but the floor is 5 % of 1000 = 50; +200 is z 4 yet only +20 %.
    const tight = [1000, 1001, 999, 1000, 1001, 999, 1000, 1000];
    expect(detectAnomaly(1200, tight, 20)).toBeUndefined();
  });

  it('caps severity at info when the expected value is 0 and leaves the change percent out', () => {
    expect(detectAnomaly(30, [0, 0, 0, 0, 0], 20)).toEqual({
      value: 30,
      expected: 0,
      deviationPct: null,
      zScore: null,
      baselineSize: 5,
      direction: 'up',
      severity: 'info',
    });
  });

  it('gives a z-score around a zero median only when the baseline has spread', () => {
    // [0, 0, 0, 10, 10]: median 0 and MAD 0, so the z-score is infinite and left out.
    const result = detectAnomaly(200, [0, 0, 0, 10, 10], 20);
    expect(result).toMatchObject({ expected: 0, deviationPct: null, severity: 'info' });
    expect(result?.zScore).toBeNull();
    const spread = detectAnomaly(200, [-10, -10, 0, 10, 10], 20);
    expect(spread?.zScore).toBeCloseTo(200 / (1.4826 * 10), 2);
  });

  it('handles negative values (refunds) by absolute size', () => {
    expect(detectAnomaly(-500, [100, 100, 100, 100], 50)).toMatchObject({
      direction: 'down',
      deviationPct: -600,
    });
  });

  it('needs the minimum baseline', () => {
    expect(detectAnomaly(0, [100, 100, 100], 20)).toBeUndefined();
    expect(detectAnomaly(0, [100, 100, 100, 100], 20)).toBeDefined();
  });

  it('ignores days below the volume floor on both sides', () => {
    expect(detectAnomaly(19, [1, 1, 1, 1], 20)).toBeUndefined();
    expect(detectAnomaly(20, [1, 1, 1, 1], 20)).toMatchObject({ direction: 'up' });
    expect(detectAnomaly(0, [20, 20, 20, 20], 20)).toMatchObject({ direction: 'down' });
  });

  it('rounds the expected value half away from zero and keeps one decimal of change', () => {
    const result = detectAnomaly(30, [10, 11, 10, 11], 5);
    expect(result?.expected).toBe(11);
    expect(result?.deviationPct).toBe(185.7);
    expect(detectAnomaly(-30, [-10, -11, -10, -11], 5)?.expected).toBe(-11);
  });

  it('orders the policy levels most severe first', () => {
    expect(ANOMALY_POLICY.levels.map((level) => level.severity)).toEqual([...SEVERITIES].reverse());
  });

  describe('properties', () => {
    const volume = 20;
    const baselineArb = fc.array(fc.integer({ min: volume, max: 1_000_000 }), {
      minLength: ANOMALY_POLICY.minBaseline,
      maxLength: ANOMALY_POLICY.baselineWeeks,
    });

    it('never flags a constant series', () => {
      fc.assert(
        fc.property(
          fc.integer({ min: -1_000_000, max: 1_000_000 }),
          fc.integer({ min: 0, max: 8 }),
          (value, extra) => {
            const baseline = Array.from({ length: 4 + extra }, () => value);
            expect(detectAnomaly(value, baseline, volume)).toBeUndefined();
          },
        ),
      );
    });

    it('is scale invariant above the volume floor', () => {
      fc.assert(
        fc.property(
          baselineArb,
          fc.integer({ min: 0, max: 5_000_000 }),
          fc.integer({ min: 1, max: 10 }),
          (baseline, value, power) => {
            // Powers of two scale IEEE doubles exactly, so the comparison is exact too.
            const k = 2 ** power;
            const plain = detectAnomaly(value, baseline, volume);
            const scaled = detectAnomaly(
              value * k,
              baseline.map((point) => point * k),
              volume,
            );
            expect(scaled?.severity).toBe(plain?.severity);
            expect(scaled?.direction).toBe(plain?.direction);
            expect(scaled?.deviationPct).toBe(plain?.deviationPct);
            expect(scaled?.zScore).toBe(plain?.zScore);
          },
        ),
      );
    });

    it('always flags a large spike', () => {
      fc.assert(
        fc.property(
          fc.integer({ min: volume, max: 1_000_000 }),
          fc.array(fc.double({ min: 1, max: 2, noNaN: true }), {
            minLength: ANOMALY_POLICY.minBaseline,
            maxLength: ANOMALY_POLICY.baselineWeeks,
          }),
          fc.integer({ min: 10, max: 100 }),
          (level, factors, spike) => {
            const baseline = factors.map((factor) => Math.round(level * factor));
            const highest = Math.max(...baseline);
            const result = detectAnomaly(highest * spike, baseline, volume);
            expect(result?.direction).toBe('up');
            expect(result?.severity).toBe('critical');
          },
        ),
      );
    });

    it('always flags a collapse to zero on a series that is never near zero', () => {
      fc.assert(
        fc.property(
          fc.integer({ min: volume, max: 1_000_000 }),
          fc.array(fc.double({ min: 1, max: 1.2, noNaN: true }), {
            minLength: ANOMALY_POLICY.minBaseline,
            maxLength: ANOMALY_POLICY.baselineWeeks,
          }),
          (level, factors) => {
            const baseline = factors.map((factor) => Math.round(level * factor));
            expect(detectAnomaly(0, baseline, volume)).toMatchObject({
              direction: 'down',
              deviationPct: -100,
            });
          },
        ),
      );
    });

    it('never flags low volume', () => {
      fc.assert(
        fc.property(
          fc.array(fc.integer({ min: -(volume - 1), max: volume - 1 }), {
            minLength: 0,
            maxLength: 12,
          }),
          fc.integer({ min: -(volume - 1), max: volume - 1 }),
          (baseline, value) => {
            expect(detectAnomaly(value, baseline, volume)).toBeUndefined();
          },
        ),
      );
    });

    it('keeps the stored invariants: direction matches the values, change only when expected ≠ 0', () => {
      fc.assert(
        fc.property(
          fc.array(fc.integer({ min: -10_000, max: 10_000 }), { minLength: 4, maxLength: 8 }),
          fc.integer({ min: -100_000, max: 100_000 }),
          (baseline, value) => {
            const result = detectAnomaly(value, baseline, 3);
            if (result === undefined) return;
            expect(
              result.direction === 'up' ? value > result.expected : value < result.expected,
            ).toBe(true);
            expect(result.deviationPct === null).toBe(result.expected === 0);
          },
        ),
      );
    });
  });
});

describe('baselineOf', () => {
  it('takes the same weekday of earlier weeks that the series covers, newest first', () => {
    const values = Array.from({ length: 22 }, (_, index) => index);
    const one = series(values, { through: '2026-11-30' });
    // 2026-11-30 is index 21; one week back is 14, two weeks 7, three 0, four is outside.
    expect(baselineOf(one, d('2026-11-30'), 8)).toEqual([14, 7, 0]);
    expect(baselineOf(one, d('2026-11-30'), 2)).toEqual([14, 7]);
  });
});

describe('detectAnomalies', () => {
  const weeks = (days: number, value = 100) => Array.from({ length: days }, () => value);

  it('judges the last seven days of each series with their brand, metric and currency', () => {
    const values = [...weeks(63), 100, 100, 0, 100, 100, 100, 300];
    const found = detectAnomalies([series(values, { metric: 'revenue', currency: 'THB' })], {
      ...ANOMALY_POLICY,
    });
    // Revenue's floor is 1,000.00 THB = 100,000 satang: these values are all too small.
    expect(found).toEqual([]);
    const big = values.map((value) => value * 10_000);
    const flagged = detectAnomalies([series(big, { metric: 'revenue', currency: 'THB' })]);
    expect(flagged.map((anomaly) => [anomaly.date, anomaly.direction, anomaly.currency])).toEqual([
      ['2026-11-26', 'down', 'THB'],
      ['2026-11-30', 'up', 'THB'],
    ]);
    expect(flagged[0]).toMatchObject({ brandId: BRAND, metric: 'revenue', expected: 1_000_000 });
  });

  it('skips the days still inside a metric evaluation lag', () => {
    const values = [...weeks(70), 0];
    expect(detectAnomalies([series(values, { metric: 'meta_leads' })])).toEqual([]);
    expect(METRICS.meta_leads.evaluationLagDays).toBe(2);
    const lagged = [...weeks(68), 0, 100, 100];
    expect(detectAnomalies([series(lagged, { metric: 'meta_leads' })])).toEqual([
      expect.objectContaining({ date: '2026-11-28', direction: 'down' }),
    ]);
  });

  it('does not judge days before the series starts or without enough history', () => {
    expect(detectAnomalies([series([100, 100, 100, 0])])).toEqual([]);
    expect(ANOMALY_LOOKBACK_DAYS).toBe(7);
  });

  it('finds nothing new when run again over the same data', () => {
    const values = [...weeks(70), 0];
    const once = detectAnomalies([series(values)]);
    expect(detectAnomalies([series(values)])).toEqual(once);
    expect(once).toHaveLength(1);
  });

  it('honours a custom lookback', () => {
    const values = [...weeks(63), 0, 100, 100, 100];
    expect(detectAnomalies([series(values)], ANOMALY_POLICY, 3)).toEqual([]);
    expect(detectAnomalies([series(values)], ANOMALY_POLICY, 4)).toHaveLength(1);
  });
});
