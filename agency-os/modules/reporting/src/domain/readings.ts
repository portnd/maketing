import { METRICS, type MetricKey } from './catalogue.js';
import {
  addDays,
  maxDate,
  minDate,
  overlapDays,
  rangeDays,
  type DateRange,
  type LocalDate,
} from './period.js';

/**
 * What a brand's numbers were over a range of days (ADR 0052). Every figure says how much of the
 * range it covers: a day the system has no data for is unknown, never a zero.
 */

/** A level reading (followers, rating) older than this on the day it is read for is unknown. */
export const MAX_LEVEL_AGE_DAYS = 35;

/** The days a level reading for `date` may come from. */
export function levelWindow(date: LocalDate): DateRange {
  return { from: addDays(date, -MAX_LEVEL_AGE_DAYS), to: date };
}

export interface Amount {
  /** ISO 4217 for money metrics; null for counts. */
  readonly currency: string | null;
  readonly value: number;
}

/**
 * A flow metric over a range: the days of the range the source covers and what it counted on
 * them. For a money metric with no amount on covered days, `amounts` is empty (a zero in every
 * currency).
 */
export interface FlowReading {
  readonly metric: MetricKey;
  readonly coveredDays: number;
  readonly amounts: readonly Amount[];
}

export interface LevelValue {
  readonly value: number;
  readonly observedOn: LocalDate;
}

/** A level metric on a day; null when nothing was read within {@link MAX_LEVEL_AGE_DAYS}. */
export interface LevelReading {
  readonly metric: MetricKey;
  readonly reading: LevelValue | null;
}

/** Every metric of the catalogue over one range. */
export interface Readings {
  readonly range: DateRange;
  readonly days: number;
  readonly flows: readonly FlowReading[];
  readonly levels: readonly LevelReading[];
}

/** The part of `range` a source with complete data over `tracked` covers; null when none. */
export function clipRange(range: DateRange, tracked: DateRange | null): DateRange | null {
  if (tracked === null) return null;
  const clipped = { from: maxDate(range.from, tracked.from), to: minDate(range.to, tracked.to) };
  return clipped.from <= clipped.to ? clipped : null;
}

/** One total a source counted over the covered part of a range. */
export interface SourceTotal {
  readonly metric: MetricKey;
  readonly currency: string | null;
  readonly value: number;
}

/**
 * Flow readings for `metrics` from one source that has complete data over `tracked` and counted
 * `totals` over `range` ∩ `tracked`. Counts the source did not mention are zero on covered days;
 * nothing is known on days it does not cover.
 */
export function flowReadings(
  range: DateRange,
  metrics: readonly MetricKey[],
  tracked: DateRange | null,
  totals: readonly SourceTotal[],
): readonly FlowReading[] {
  const coveredDays = tracked === null ? 0 : overlapDays(range, tracked);
  return metrics.map((metric) => {
    if (coveredDays === 0) return { metric, coveredDays: 0, amounts: [] };
    const sums = new Map<string | null, number>();
    for (const total of totals) {
      if (total.metric !== metric) continue;
      const currency = METRICS[metric].unit === 'money' ? total.currency : null;
      sums.set(currency, (sums.get(currency) ?? 0) + total.value);
    }
    if (METRICS[metric].unit !== 'money' && sums.size === 0) sums.set(null, 0);
    const amounts = [...sums]
      .filter(
        ([currency, value]) =>
          METRICS[metric].unit !== 'money' || (currency !== null && value !== 0),
      )
      .map(([currency, value]) => ({ currency, value }))
      .sort((a, b) => (a.currency ?? '').localeCompare(b.currency ?? ''));
    return { metric, coveredDays, amounts };
  });
}

/** A manual flow count recorded for an inclusive range of days. */
export interface FlowObservation {
  readonly metric: MetricKey;
  readonly range: DateRange;
  readonly value: number;
}

/**
 * Flow readings from counts people recorded (ADR 0052 §3): an observation counts only when its
 * whole range lies inside `range` (spreading a monthly count over weeks would invent numbers),
 * and it covers its own days. Observations of one metric never overlap (a database constraint).
 */
export function observedFlowReadings(
  range: DateRange,
  metrics: readonly MetricKey[],
  observations: readonly FlowObservation[],
): readonly FlowReading[] {
  return metrics.map((metric) => {
    let coveredDays = 0;
    let value = 0;
    for (const observation of observations) {
      if (observation.metric !== metric) continue;
      if (observation.range.from < range.from || observation.range.to > range.to) continue;
      coveredDays += rangeDays(observation.range);
      value += observation.value;
    }
    return { metric, coveredDays, amounts: coveredDays === 0 ? [] : [{ currency: null, value }] };
  });
}

/** Assembles a full {@link Readings} in catalogue order; a metric no source read is unknown. */
export function assembleReadings(
  range: DateRange,
  flows: readonly FlowReading[],
  levels: readonly LevelReading[],
  order: readonly MetricKey[],
): Readings {
  const flowOf = new Map(flows.map((reading) => [reading.metric, reading]));
  const levelOf = new Map(levels.map((reading) => [reading.metric, reading]));
  return {
    range,
    days: rangeDays(range),
    flows: order
      .filter((metric) => METRICS[metric].kind === 'flow')
      .map((metric) => flowOf.get(metric) ?? { metric, coveredDays: 0, amounts: [] }),
    levels: order
      .filter((metric) => METRICS[metric].kind === 'level')
      .map((metric) => levelOf.get(metric) ?? { metric, reading: null }),
  };
}
