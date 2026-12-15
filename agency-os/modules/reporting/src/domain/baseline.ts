import { AppError, err, ok, type Result } from '@agency-os/kernel';
import { METRICS, isMetricKey, type MetricKey } from './catalogue.js';
import type { FigureStatus } from './progress.js';
import { addDays, daysBetween, parseLocalDate, type DateRange, type LocalDate } from './period.js';
import type { Amount, FlowReading, LevelReading, Readings } from './readings.js';

/**
 * A brand's baseline (ADR 0052 §1): its numbers over the days just before marketing started,
 * frozen when captured, so later syncs and corrections never move the yardstick results are
 * measured against.
 */

/** Days a baseline looks back from the marketing start. */
export const BASELINE_WINDOW_DAYS = [28, 56, 90] as const;
export type BaselineWindowDays = (typeof BASELINE_WINDOW_DAYS)[number];
export const DEFAULT_BASELINE_WINDOW_DAYS: BaselineWindowDays = 28;
/** How far back a marketing start may be set. */
export const MAX_START_AGE_DAYS = 365;
export const MAX_BASELINE_NOTE_CHARS = 1_000;
export const MAX_REPLACE_REASON_CHARS = 500;

export const BASELINE_STATUSES = ['current', 'superseded'] as const;
export type BaselineStatus = (typeof BASELINE_STATUSES)[number];

/** The days a baseline covers: the `windowDays` days before the marketing start. */
export function baselineWindow(marketingStart: LocalDate, windowDays: number): DateRange {
  return { from: addDays(marketingStart, -windowDays), to: addDays(marketingStart, -1) };
}

export interface BaselineRequest {
  readonly marketingStart: string;
  readonly windowDays?: number | undefined;
  readonly note?: string | undefined;
  /** Required to replace the brand's current baseline, and refused when there is none. */
  readonly replaceReason?: string | undefined;
}

export interface ValidBaselineRequest {
  readonly marketingStart: LocalDate;
  readonly windowDays: BaselineWindowDays;
  readonly window: DateRange;
  readonly note: string | null;
  readonly replaceReason: string | null;
}

const invalid = (message: string, field: string) =>
  err(new AppError('VALIDATION_FAILED', message, { details: { field } }));

const isWindowDays = (value: number): value is BaselineWindowDays =>
  (BASELINE_WINDOW_DAYS as readonly number[]).includes(value);

/** Text that is not blank after trimming, within `max` characters; null when absent or blank. */
function text(value: string | undefined, max: number): string | null | undefined {
  if (value === undefined) return null;
  const trimmed = value.trim();
  if (trimmed === '') return null;
  return Array.from(trimmed).length <= max ? trimmed : undefined;
}

export function validateBaselineRequest(
  request: BaselineRequest,
  today: LocalDate,
): Result<ValidBaselineRequest, AppError> {
  const marketingStart = parseLocalDate(request.marketingStart);
  if (marketingStart === undefined) {
    return invalid('marketingStart must be a date (YYYY-MM-DD)', 'marketingStart');
  }
  if (marketingStart > today) {
    // The window must be days that have happened, or the baseline would freeze missing data.
    return invalid('marketingStart cannot be after today (Bangkok)', 'marketingStart');
  }
  if (daysBetween(marketingStart, today) > MAX_START_AGE_DAYS) {
    return invalid(
      `marketingStart must be within the last ${String(MAX_START_AGE_DAYS)} days`,
      'marketingStart',
    );
  }
  const windowDays = request.windowDays ?? DEFAULT_BASELINE_WINDOW_DAYS;
  if (!isWindowDays(windowDays)) {
    return invalid(`windowDays must be one of ${BASELINE_WINDOW_DAYS.join(', ')}`, 'windowDays');
  }
  const note = text(request.note, MAX_BASELINE_NOTE_CHARS);
  if (note === undefined) {
    return invalid(`note must be at most ${String(MAX_BASELINE_NOTE_CHARS)} characters`, 'note');
  }
  const replaceReason = text(request.replaceReason, MAX_REPLACE_REASON_CHARS);
  if (replaceReason === undefined) {
    return invalid(
      `replaceReason must be at most ${String(MAX_REPLACE_REASON_CHARS)} characters`,
      'replaceReason',
    );
  }
  return ok({
    marketingStart,
    windowDays,
    window: baselineWindow(marketingStart, windowDays),
    note,
    replaceReason,
  });
}

/** One stored baseline figure: a flow per currency, or a level. */
export interface BaselineMetric {
  readonly metric: MetricKey;
  /** Money flows only; null otherwise (and for a money flow that was zero in every currency). */
  readonly currency: string | null;
  readonly status: FigureStatus;
  readonly value: number | null;
  /** Flows only. */
  readonly coveredDays: number | null;
  /** Levels only. */
  readonly observedOn: LocalDate | null;
}

/** Flattens readings into the rows a baseline stores. */
export function toBaselineMetrics(readings: Readings): readonly BaselineMetric[] {
  const flows = readings.flows.flatMap((reading): BaselineMetric[] => {
    if (reading.coveredDays === 0) {
      return [
        {
          metric: reading.metric,
          currency: null,
          status: 'not_tracked',
          value: null,
          coveredDays: null,
          observedOn: null,
        },
      ];
    }
    const status: FigureStatus = reading.coveredDays < readings.days ? 'partial' : 'measured';
    const amounts: readonly Amount[] =
      reading.amounts.length === 0 ? [{ currency: null, value: 0 }] : reading.amounts;
    return amounts.map((amount) => ({
      metric: reading.metric,
      currency: amount.currency,
      status,
      value: amount.value,
      coveredDays: reading.coveredDays,
      observedOn: null,
    }));
  });
  const levels = readings.levels.map((reading): BaselineMetric =>
    reading.reading === null
      ? {
          metric: reading.metric,
          currency: null,
          status: 'not_tracked',
          value: null,
          coveredDays: null,
          observedOn: null,
        }
      : {
          metric: reading.metric,
          currency: null,
          status: 'measured',
          value: reading.reading.value,
          coveredDays: null,
          observedOn: reading.reading.observedOn,
        },
  );
  return [...flows, ...levels];
}

/**
 * Rebuilds readings from stored rows. Rows of metrics the catalogue no longer has are ignored;
 * catalogue metrics the baseline predates are unknown.
 */
export function fromBaselineMetrics(window: DateRange, rows: readonly BaselineMetric[]): Readings {
  const days = daysBetween(window.from, window.to) + 1;
  const flows: FlowReading[] = [];
  const levels: LevelReading[] = [];
  const byMetric = new Map<MetricKey, BaselineMetric[]>();
  for (const row of rows) {
    if (!isMetricKey(row.metric)) continue;
    byMetric.set(row.metric, [...(byMetric.get(row.metric) ?? []), row]);
  }
  for (const [metric, metricRows] of byMetric) {
    const definition = METRICS[metric];
    const tracked = metricRows.filter((row) => row.status !== 'not_tracked' && row.value !== null);
    if (definition.kind === 'level') {
      const value = tracked[0]?.value ?? null;
      const observedOn = tracked[0]?.observedOn ?? null;
      levels.push({
        metric,
        reading: value !== null && observedOn !== null ? { value, observedOn } : null,
      });
      continue;
    }
    const coveredDays = tracked[0]?.coveredDays ?? 0;
    const amounts = tracked
      .filter((row) => definition.unit !== 'money' || row.currency !== null)
      .map((row) => ({ currency: row.currency, value: row.value ?? 0 }));
    flows.push({ metric, coveredDays, amounts: coveredDays === 0 ? [] : amounts });
  }
  return { range: window, days, flows, levels };
}
