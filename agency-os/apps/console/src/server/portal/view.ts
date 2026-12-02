import type { Booking, MetricSummary } from '../api/client';
import type { Forecast } from '../api/pipeline-client';
import { addDays, bangkokDate, parseDate } from '../booking/time';

/**
 * What the portal's pages show, worked out from API data and the request (no I/O, so tested
 * directly). Every figure stays the API's own; these only pick, order and bound.
 */

const DAY_MS = 86_400_000;

/** The order a client reads a week in: what people did, then what it earned, then ads. */
const KEY_METRIC_ORDER: readonly MetricSummary['metric'][] = [
  'search_clicks',
  'sessions',
  'key_events',
  'revenue',
  'meta_leads',
  'meta_purchases',
  'meta_spend',
  'search_impressions',
];

/** The week's metrics in reading order (a metric reported in two currencies keeps both). */
export function keyNumbers(metrics: readonly MetricSummary[]): MetricSummary[] {
  const rank = (metric: MetricSummary['metric']) => KEY_METRIC_ORDER.indexOf(metric);
  return [...metrics].sort((a, b) => rank(a.metric) - rank(b.metric));
}

export interface PipelineHeadline {
  readonly currency: string;
  readonly openMinor: number;
  readonly wonToDateMinor: number;
  readonly wonCount: number;
}

/** Open deal value and won this year, per currency (the forecast never mixes currencies). */
export function pipelineHeadline(forecast: Forecast): PipelineHeadline[] {
  return forecast.currencies.map((row) => ({
    currency: row.currency,
    openMinor: row.openTotalMinor,
    wonToDateMinor: row.wonToDateMinor,
    wonCount: row.wonCount,
  }));
}

export interface InstantRange {
  readonly from: string;
  readonly to: string;
}

/** [now, now + days) as ISO instants, for the bookings API. */
export function nextDays(now: Date, days: number): InstantRange {
  return {
    from: now.toISOString(),
    to: new Date(now.getTime() + days * DAY_MS).toISOString(),
  };
}

/** [now − days, now) as ISO instants. */
export function pastDays(now: Date, days: number): InstantRange {
  return {
    from: new Date(now.getTime() - days * DAY_MS).toISOString(),
    to: now.toISOString(),
  };
}

/** Bookings still going ahead: requested or confirmed. */
export function goingAhead(bookings: readonly Booking[]): Booking[] {
  return bookings.filter(
    (booking) => booking.status === 'requested' || booking.status === 'confirmed',
  );
}

/** Soonest first. */
export function soonestFirst(bookings: readonly Booking[]): Booking[] {
  return [...bookings].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
}

/** Latest first. */
export function latestFirst(bookings: readonly Booking[]): Booking[] {
  return [...bookings].sort((a, b) => Date.parse(b.startsAt) - Date.parse(a.startsAt));
}

export interface DateRange {
  /** Bangkok calendar dates, inclusive. */
  readonly from: string;
  readonly to: string;
}

/** The API's limit on one marketing-daily read. */
export const MAX_RANGE_DAYS = 366;
const DEFAULT_RANGE_DAYS = 28;

function single(value: string | string[] | undefined): string {
  return typeof value === 'string' ? value : '';
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

/**
 * The marketing-daily range from a query (`?from=YYYY-MM-DD&to=YYYY-MM-DD`). By default the last
 * 28 days up to yesterday (today is still syncing). A future end becomes today; a malformed or
 * reversed range falls back to the default; a range over the API's 366 days keeps its end and
 * starts 365 days earlier. A hand-edited link never ends on an error.
 */
export function dailyRange(
  query: Readonly<Record<string, string | string[] | undefined>>,
  now: Date,
): DateRange {
  const today = bangkokDate(now);
  const fallbackTo = addDays(today, -1);
  const fallback = { from: addDays(fallbackTo, 1 - DEFAULT_RANGE_DAYS), to: fallbackTo };
  const from = parseDate(single(query['from']));
  const typedTo = parseDate(single(query['to']));
  if (from === undefined || typedTo === undefined) return fallback;
  const to = typedTo > today ? today : typedTo;
  if (from > to) return fallback;
  return daysBetween(from, to) >= MAX_RANGE_DAYS
    ? { from: addDays(to, 1 - MAX_RANGE_DAYS), to }
    : { from, to };
}
