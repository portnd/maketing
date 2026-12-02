import type { ConnectionStatus, Provider } from './connection.js';
import { addDays, daysBetween, parseLocalDate, type LocalDate } from './local-date.js';
import {
  MARKETING_METRICS,
  METRICS,
  type MarketingMetric,
  type MetricPoint,
} from './marketing-metrics.js';
import type { DateWindow } from './sync-plan.js';

/**
 * The deterministic weekly summary behind the client's weekly report (ADR 0033 §3): each metric
 * this week against last week and the 4-week average before it, the channels and campaigns that
 * moved most, and how fresh each source is. Weeks run Monday to Sunday, as Thai businesses plan.
 */

/** Movers listed per breakdown: enough to explain a change, short enough to read. */
export const TOP_MOVERS = 5;

/** Weeks averaged for the "usual week" comparison. */
export const AVERAGE_WEEKS = 4;

export interface ReportWeeks {
  readonly week: DateWindow;
  readonly previousWeek: DateWindow;
  /** The {@link AVERAGE_WEEKS} weeks before `week`, which include `previousWeek`. */
  readonly averageWeeks: DateWindow;
}

/** 0 for Monday … 6 for Sunday. */
function weekday(date: LocalDate): number {
  // 1970-01-05 was a Monday.
  return ((daysBetween('1970-01-05' as LocalDate, date) % 7) + 7) % 7;
}

/** The Monday on or before `date`. */
export function weekStartOf(date: LocalDate): LocalDate {
  return addDays(date, -weekday(date));
}

/** `value` if it is a real calendar date that is a Monday. */
export function parseWeekStart(value: string): LocalDate | undefined {
  const date = parseLocalDate(value);
  return date !== undefined && weekday(date) === 0 ? date : undefined;
}

/** The last week that has ended by `today`: the default report week. */
export function lastCompleteWeek(today: LocalDate): LocalDate {
  return addDays(weekStartOf(today), -7);
}

export function reportWeeks(weekStart: LocalDate): ReportWeeks {
  return {
    week: { start: weekStart, end: addDays(weekStart, 6) },
    previousWeek: { start: addDays(weekStart, -7), end: addDays(weekStart, -1) },
    averageWeeks: { start: addDays(weekStart, -7 * AVERAGE_WEEKS), end: addDays(weekStart, -1) },
  };
}

/** Percent change, one decimal; null when there is nothing to compare with. */
export function changePct(current: number, previous: number): number | null {
  if (previous === 0) return null;
  const pct = ((current - previous) / Math.abs(previous)) * 100;
  return Math.sign(pct) * (Math.round(Math.abs(pct) * 10) / 10);
}

/** Rounds half away from zero to a whole unit (minor units stay integers). */
function roundWhole(value: number): number {
  return Math.sign(value) * Math.round(Math.abs(value));
}

export interface MetricSummary {
  readonly metric: MarketingMetric;
  /** For money metrics; one row per currency if a brand reports in several. */
  readonly currency: string | null;
  readonly thisWeek: number;
  readonly lastWeek: number;
  /** The weekly average over {@link ReportWeeks.averageWeeks}, rounded to a whole unit. */
  readonly fourWeekAverage: number;
  readonly changeVsLastWeekPct: number | null;
  readonly changeVsAveragePct: number | null;
}

const within = (date: LocalDate, window: DateWindow) => date >= window.start && date <= window.end;

/**
 * Totals each metric of one brand over the report weeks. Every metric of a connected provider is
 * listed, also when it was zero all along, so the reader sees a "0" rather than a gap. Metrics of
 * providers the brand has not connected are left out.
 */
export function summariseMetrics(
  points: readonly MetricPoint[],
  weeks: ReportWeeks,
  connected: ReadonlySet<Provider>,
): readonly MetricSummary[] {
  const summaries: MetricSummary[] = [];
  for (const metric of MARKETING_METRICS) {
    if (!connected.has(METRICS[metric].provider)) continue;
    const mine = points.filter((point) => point.metric === metric);
    const currencies = [...new Set(mine.map((point) => point.currency))].sort((a, b) =>
      String(a).localeCompare(String(b)),
    );
    for (const currency of currencies.length === 0 ? [null] : currencies) {
      const rows = mine.filter((point) => point.currency === currency);
      const sum = (window: DateWindow) =>
        rows.reduce(
          (total, point) => (within(point.date, window) ? total + point.value : total),
          0,
        );
      const thisWeek = sum(weeks.week);
      const lastWeek = sum(weeks.previousWeek);
      const fourWeekAverage = roundWhole(sum(weeks.averageWeeks) / AVERAGE_WEEKS);
      summaries.push({
        metric,
        currency,
        thisWeek,
        lastWeek,
        fourWeekAverage,
        changeVsLastWeekPct: changePct(thisWeek, lastWeek),
        changeVsAveragePct: changePct(thisWeek, fourWeekAverage),
      });
    }
  }
  return summaries;
}

/** One measure this week and last week. */
export interface WeekPair {
  readonly thisWeek: number;
  readonly lastWeek: number;
  readonly changePct: number | null;
}

export function weekPair(thisWeek: number, lastWeek: number): WeekPair {
  return { thisWeek, lastWeek, changePct: changePct(thisWeek, lastWeek) };
}

/**
 * The rows whose main measure changed most in absolute terms, at most `limit`, biggest first;
 * ties keep a stable order by `key`. Rows that did not change at all are not movers.
 */
export function topMovers<T>(
  rows: readonly T[],
  measure: (row: T) => WeekPair,
  key: (row: T) => string,
  limit: number = TOP_MOVERS,
): readonly T[] {
  const size = (row: T) => {
    const pair = measure(row);
    return Math.abs(pair.thisWeek - pair.lastWeek);
  };
  return rows
    .filter((row) => size(row) > 0)
    .sort((a, b) => {
      const bySize = size(b) - size(a);
      return bySize !== 0 ? bySize : key(a).localeCompare(key(b));
    })
    .slice(0, limit);
}

/** How current one connection's data is for the report week. */
export interface SourceFreshness {
  readonly provider: Provider;
  readonly account: string;
  readonly status: ConnectionStatus;
  readonly syncedThrough: LocalDate | null;
  readonly lastSyncedAt: Date | null;
  /** True when the source has not synced through the last day of the week. */
  readonly lagging: boolean;
}

export function freshnessOf(
  connection: Omit<SourceFreshness, 'lagging'>,
  weeks: ReportWeeks,
): SourceFreshness {
  return {
    ...connection,
    lagging: connection.syncedThrough === null || connection.syncedThrough < weeks.week.end,
  };
}
