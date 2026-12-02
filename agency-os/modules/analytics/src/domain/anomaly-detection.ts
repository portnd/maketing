import type { BrandId } from './connection.js';
import { addDays, type LocalDate } from './local-date.js';
import {
  METRICS,
  minVolumeOf,
  valueOn,
  weeksFrom,
  type MarketingMetric,
  type MetricSeries,
} from './marketing-metrics.js';

/**
 * Anomaly detection on settled daily metrics (ADR 0033 §2), deterministic and explainable: a day
 * is compared with the same weekday over the previous weeks (marketing traffic has a strong
 * weekly rhythm), using the median as the expected value and the median absolute deviation (MAD)
 * as the spread, both robust to the occasional odd day in the baseline itself.
 */

export const SEVERITIES = ['info', 'warning', 'critical'] as const;
export type Severity = (typeof SEVERITIES)[number];
export type Direction = 'up' | 'down';

export interface SeverityLevel {
  readonly severity: Severity;
  /** The robust z-score the day must reach, in either direction. */
  readonly minZ: number;
  /** The relative change from the expected value it must reach (0.25 = 25 %). */
  readonly minDeviation: number;
}

export interface AnomalyPolicy {
  /** Same-weekday days looked back over: 8 weeks is two months of history. */
  readonly baselineWeeks: number;
  /** Fewer baseline days than this (a new connection) and nothing is judged. */
  readonly minBaseline: number;
  /**
   * The spread never counts as smaller than this share of the expected value. A perfectly steady
   * baseline has a MAD of zero, which would make any change infinitely surprising.
   */
  readonly sigmaFloorRatio: number;
  /** Most severe first: the first level a day reaches is its severity. */
  readonly levels: readonly SeverityLevel[];
}

export const ANOMALY_POLICY: AnomalyPolicy = {
  baselineWeeks: 8,
  minBaseline: 4,
  sigmaFloorRatio: 0.05,
  levels: [
    { severity: 'critical', minZ: 6, minDeviation: 0.6 },
    { severity: 'warning', minZ: 4, minDeviation: 0.4 },
    { severity: 'info', minZ: 3, minDeviation: 0.25 },
  ],
};

/** Settled days judged on every run, so a run missed (or a provider late) is caught up. */
export const ANOMALY_LOOKBACK_DAYS = 7;

/**
 * Days of data loaded for a run: the lookback, the baseline, the longest evaluation lag and room
 * for a connection whose sync is up to about three weeks behind.
 */
export const ANOMALY_WINDOW_DAYS = 90;

/** MAD times this estimates the standard deviation of normally distributed data. */
const MAD_TO_SIGMA = 1.4826;

/** The median of the values; undefined for none. */
export function median(values: readonly number[]): number | undefined {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle] ?? 0;
  return sorted.length % 2 === 1 ? upper : ((sorted[middle - 1] ?? 0) + upper) / 2;
}

/** Rounds half away from zero, as money is rounded elsewhere (ga4.ts). */
function roundHalfAway(value: number, decimals = 0): number {
  const factor = 10 ** decimals;
  return (Math.sign(value) * Math.round(Math.abs(value) * factor)) / factor;
}

export interface Detection {
  readonly value: number;
  /** The baseline median, rounded to a whole unit (minor units for money). */
  readonly expected: number;
  /** Percent change from the expected value, one decimal; null when the expected value is 0. */
  readonly deviationPct: number | null;
  /** Robust z-score, two decimals; null when the baseline has no spread at all. */
  readonly zScore: number | null;
  readonly baselineSize: number;
  readonly direction: Direction;
  readonly severity: Severity;
}

/**
 * Judges one day against its baseline. Nothing is flagged when:
 * - the baseline is shorter than `minBaseline` (too little history to know what is normal);
 * - both the day and the expected value are below `minVolume` in absolute terms (noise);
 * - the change misses every level's z-score or relative change.
 *
 * Both a z-score and a relative change are required: the z-score alone flags tiny changes on very
 * steady series, the relative change alone flags normal swings on noisy ones. When the expected
 * value is 0, a relative change does not exist; such a day is at most `info` ("activity where
 * there usually is none").
 */
export function detectAnomaly(
  value: number,
  baseline: readonly number[],
  minVolume: number,
  policy: AnomalyPolicy = ANOMALY_POLICY,
): Detection | undefined {
  if (baseline.length < policy.minBaseline) return undefined;
  const expected = median(baseline) ?? 0;
  if (Math.max(Math.abs(value), Math.abs(expected)) < minVolume) return undefined;
  const difference = value - expected;
  if (difference === 0) return undefined;

  const mad = median(baseline.map((point) => Math.abs(point - expected))) ?? 0;
  const sigma = Math.max(MAD_TO_SIGMA * mad, policy.sigmaFloorRatio * Math.abs(expected));
  const z = sigma === 0 ? Math.sign(difference) * Infinity : difference / sigma;
  const deviation = expected === 0 ? null : difference / Math.abs(expected);

  const level = policy.levels.find(
    (candidate) =>
      Math.abs(z) >= candidate.minZ &&
      (deviation === null || Math.abs(deviation) >= candidate.minDeviation),
  );
  if (level === undefined) return undefined;
  const severity: Severity = deviation === null ? 'info' : level.severity;

  return {
    value,
    expected: roundHalfAway(expected),
    deviationPct: deviation === null ? null : roundHalfAway(deviation * 100, 1),
    zScore: Number.isFinite(z) ? roundHalfAway(z, 2) : null,
    baselineSize: baseline.length,
    direction: difference > 0 ? 'up' : 'down',
    severity,
  };
}

/** The same weekday in each of the previous `weeks` weeks that the series has data for. */
export function baselineOf(series: MetricSeries, date: LocalDate, weeks: number): number[] {
  const baseline: number[] = [];
  for (let week = 1; week <= weeks; week += 1) {
    const value = valueOn(series, weeksFrom(date, -week));
    if (value !== undefined) baseline.push(value);
  }
  return baseline;
}

/** A detection for one brand, metric and day: what the anomaly table stores. */
export interface DetectedAnomaly extends Detection {
  readonly brandId: BrandId;
  readonly metric: MarketingMetric;
  readonly date: LocalDate;
  readonly currency: string | null;
}

/**
 * Judges the last {@link ANOMALY_LOOKBACK_DAYS} settled days of each series (after the metric's
 * evaluation lag), oldest first. Running it again over the same data finds the same anomalies,
 * which the store records once.
 */
export function detectAnomalies(
  series: readonly MetricSeries[],
  policy: AnomalyPolicy = ANOMALY_POLICY,
  lookbackDays: number = ANOMALY_LOOKBACK_DAYS,
): readonly DetectedAnomaly[] {
  const found: DetectedAnomaly[] = [];
  for (const one of series) {
    const last = addDays(one.through, -METRICS[one.metric].evaluationLagDays);
    const minVolume = minVolumeOf(one.metric, one.currency);
    for (let back = lookbackDays - 1; back >= 0; back -= 1) {
      const date = addDays(last, -back);
      const value = valueOn(one, date);
      if (value === undefined) continue;
      const detection = detectAnomaly(
        value,
        baselineOf(one, date, policy.baselineWeeks),
        minVolume,
        policy,
      );
      if (detection === undefined) continue;
      found.push({
        ...detection,
        brandId: one.brandId,
        metric: one.metric,
        date,
        currency: one.currency,
      });
    }
  }
  return found;
}
