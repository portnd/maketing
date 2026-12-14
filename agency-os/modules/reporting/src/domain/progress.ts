import {
  METRIC_KEYS,
  METRICS,
  minVolumeOf,
  type MetricArea,
  type MetricDirection,
  type MetricKey,
  type MetricKind,
  type MetricUnit,
} from './catalogue.js';
import type { LocalDate } from './period.js';
import type { FlowReading, LevelReading, Readings } from './readings.js';

/**
 * A progress report's rows (ADR 0052 §4): each metric this period, the period before and the
 * baseline, with the changes worked out here so the chat quotes them and never derives them.
 */

export const FIGURE_STATUSES = ['measured', 'partial', 'not_tracked'] as const;
export type FigureStatus = (typeof FIGURE_STATUSES)[number];

/**
 * One side of a comparison. Flows carry their total, the covered days and the rate per covered
 * day; levels carry the value and the day it was read. Nothing but the status when not tracked.
 */
export interface Figure {
  readonly status: FigureStatus;
  readonly value?: number;
  readonly coveredDays?: number;
  readonly perDay?: number;
  readonly observedOn?: LocalDate;
}

export interface Comparison {
  /** Flows: per-day rate now minus then; levels: value now minus then. */
  readonly difference: number;
  /** Percent change, one decimal; absent when the earlier figure is 0. */
  readonly changePct?: number;
}

export const VERDICTS = [
  'improved',
  'declined',
  'steady',
  'low_volume',
  'neutral',
  'no_comparison',
] as const;
export type Verdict = (typeof VERDICTS)[number];

/** Changes smaller than this (percent) are steady, not a win or a drop. */
export const STEADY_PCT = 5;
/** A rating moves by at least 0.1★ (10 in stars × 100) before it is a change. */
export const RATING_STEP_X100 = 10;
/** Highlights per side (improved, declined). */
export const TOP_HIGHLIGHTS = 3;

export interface ProgressRow {
  readonly metric: MetricKey;
  readonly label: string;
  readonly area: MetricArea;
  readonly kind: MetricKind;
  readonly unit: MetricUnit;
  readonly direction: MetricDirection;
  /** ISO 4217 for money; null otherwise. */
  readonly currency: string | null;
  readonly current: Figure;
  readonly previous: Figure;
  /** Null when the brand has no baseline. */
  readonly baseline: Figure | null;
  readonly vsPrevious?: Comparison;
  readonly vsBaseline?: Comparison;
  /** Flows: the baseline's rate per day × this period's days, rounded ("at the old pace"). */
  readonly baselinePace?: number;
  /** Judged against the baseline when it is tracked, else against the previous period. */
  readonly comparedWith: 'baseline' | 'previous' | null;
  readonly verdict: Verdict;
}

export interface ProgressRows {
  readonly rows: readonly ProgressRow[];
  /** Metrics no side has data for: what the brand does not measure yet. */
  readonly untracked: readonly MetricKey[];
  readonly improved: readonly MetricKey[];
  readonly declined: readonly MetricKey[];
}

const round1 = (value: number): number => Math.round(value * 10) / 10;
const round4 = (value: number): number => Math.round(value * 10_000) / 10_000;

function flowFigure(
  reading: FlowReading | undefined,
  days: number,
  currency: string | null,
): Figure {
  if (reading === undefined || reading.coveredDays === 0) return { status: 'not_tracked' };
  const value = reading.amounts.find((amount) => amount.currency === currency)?.value ?? 0;
  return {
    status: reading.coveredDays < days ? 'partial' : 'measured',
    value,
    coveredDays: reading.coveredDays,
    perDay: round4(value / reading.coveredDays),
  };
}

function levelFigure(reading: LevelReading | undefined): Figure {
  if (reading === undefined || reading.reading === null) return { status: 'not_tracked' };
  return {
    status: 'measured',
    value: reading.reading.value,
    observedOn: reading.reading.observedOn,
  };
}

/** The number a comparison uses: the per-day rate of a flow, the value of a level. */
const comparable = (kind: MetricKind, figure: Figure): number | undefined =>
  kind === 'flow' ? figure.perDay : figure.value;

export function compare(kind: MetricKind, now: Figure, then: Figure): Comparison | undefined {
  const a = comparable(kind, now);
  const b = comparable(kind, then);
  if (a === undefined || b === undefined) return undefined;
  return {
    difference: round4(a - b),
    ...(b !== 0 && { changePct: round1(((a - b) / Math.abs(b)) * 100) }),
  };
}

/** Whether a change counts, and which way, given the metric's direction and volume floor. */
export function judge(
  metric: MetricKey,
  currency: string | null,
  comparison: Comparison | undefined,
  volumes: { readonly now: number; readonly then: number },
): Verdict {
  const definition = METRICS[metric];
  if (comparison === undefined) return 'no_comparison';
  if (definition.direction === 'neutral') return 'neutral';
  const floor = minVolumeOf(metric, currency);
  if (volumes.now < floor && volumes.then < floor) return 'low_volume';
  let moved: number;
  if (definition.unit === 'rating') {
    if (Math.abs(comparison.difference) < RATING_STEP_X100) return 'steady';
    moved = comparison.difference;
  } else if (comparison.changePct === undefined) {
    // From nothing to something: a change in the direction of the difference.
    if (comparison.difference === 0) return 'steady';
    moved = comparison.difference;
  } else {
    if (Math.abs(comparison.changePct) < STEADY_PCT) return 'steady';
    moved = comparison.changePct;
  }
  const better = definition.direction === 'up' ? moved > 0 : moved < 0;
  return better ? 'improved' : 'declined';
}

/** The currencies a money metric's row is split by; one row (null) for every other metric. */
function currenciesOf(
  metric: MetricKey,
  sides: readonly (FlowReading | undefined)[],
): (string | null)[] {
  if (METRICS[metric].unit !== 'money') return [null];
  const seen = new Set<string>();
  for (const side of sides) {
    for (const amount of side?.amounts ?? [])
      if (amount.currency !== null) seen.add(amount.currency);
  }
  return seen.size === 0 ? [null] : [...seen].sort();
}

/**
 * Rows for every catalogue metric some side has data for. `periodDays` is the full length of
 * the current period (a period still in progress is judged on its rate so far).
 */
export function progressRows(
  current: Readings,
  previous: Readings,
  baseline: Readings | null,
  periodDays: number,
): ProgressRows {
  const flow = (readings: Readings | null, metric: MetricKey) =>
    readings?.flows.find((reading) => reading.metric === metric);
  const level = (readings: Readings | null, metric: MetricKey) =>
    readings?.levels.find((reading) => reading.metric === metric);
  const rows: ProgressRow[] = [];
  const untracked: MetricKey[] = [];
  for (const metric of METRIC_KEYS) {
    const definition = METRICS[metric];
    const currencies =
      definition.kind === 'flow'
        ? currenciesOf(metric, [
            flow(current, metric),
            flow(previous, metric),
            flow(baseline, metric),
          ])
        : [null];
    let anyTracked = false;
    for (const currency of currencies) {
      const figures =
        definition.kind === 'flow'
          ? {
              current: flowFigure(flow(current, metric), current.days, currency),
              previous: flowFigure(flow(previous, metric), previous.days, currency),
              baseline:
                baseline === null
                  ? null
                  : flowFigure(flow(baseline, metric), baseline.days, currency),
            }
          : {
              current: levelFigure(level(current, metric)),
              previous: levelFigure(level(previous, metric)),
              baseline: baseline === null ? null : levelFigure(level(baseline, metric)),
            };
      const tracked = [figures.current, figures.previous, figures.baseline].some(
        (figure) => figure !== null && figure.status !== 'not_tracked',
      );
      if (!tracked) continue;
      anyTracked = true;
      const vsPrevious = compare(definition.kind, figures.current, figures.previous);
      const vsBaseline =
        figures.baseline === null
          ? undefined
          : compare(definition.kind, figures.current, figures.baseline);
      const comparedWith =
        vsBaseline !== undefined ? 'baseline' : vsPrevious !== undefined ? 'previous' : null;
      const against = comparedWith === 'baseline' ? figures.baseline : figures.previous;
      // Volumes on the same footing: a period's worth at each side's rate (flows), or the values.
      const volume = (figure: Figure | null): number =>
        figure === null
          ? 0
          : definition.kind === 'flow'
            ? (figure.perDay ?? 0) * periodDays
            : (figure.value ?? 0);
      const basePerDay = figures.baseline?.perDay;
      rows.push({
        metric,
        label: definition.label,
        area: definition.area,
        kind: definition.kind,
        unit: definition.unit,
        direction: definition.direction,
        currency,
        ...figures,
        ...(vsPrevious !== undefined && { vsPrevious }),
        ...(vsBaseline !== undefined && { vsBaseline }),
        ...(definition.kind === 'flow' &&
          basePerDay !== undefined && { baselinePace: Math.round(basePerDay * periodDays) }),
        comparedWith,
        verdict: judge(metric, currency, comparedWith === 'baseline' ? vsBaseline : vsPrevious, {
          now: volume(figures.current),
          then: volume(against),
        }),
      });
    }
    if (!anyTracked) untracked.push(metric);
  }
  return { rows, untracked, ...highlights(rows) };
}

/** The strongest wins and drops, by size of the change (from nothing counts as largest). */
function highlights(rows: readonly ProgressRow[]): {
  readonly improved: readonly MetricKey[];
  readonly declined: readonly MetricKey[];
} {
  const size = (row: ProgressRow): number => {
    const comparison = row.comparedWith === 'baseline' ? row.vsBaseline : row.vsPrevious;
    return comparison?.changePct === undefined
      ? Number.POSITIVE_INFINITY
      : Math.abs(comparison.changePct);
  };
  // Larger first; explicit so two "from nothing" (infinite) sizes tie instead of giving NaN.
  const bySize = (a: number, b: number): number => (a === b ? 0 : a > b ? -1 : 1);
  const pick = (verdict: Verdict) =>
    [
      ...new Set(
        rows
          .filter((row) => row.verdict === verdict)
          .sort((a, b) => {
            const bigger = bySize(size(a), size(b));
            return bigger !== 0 ? bigger : a.metric.localeCompare(b.metric);
          })
          .map((row) => row.metric),
      ),
    ].slice(0, TOP_HIGHLIGHTS);
  return { improved: pick('improved'), declined: pick('declined') };
}
