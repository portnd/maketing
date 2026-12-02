/**
 * The calendar page's query (`?period=week|month&date=YYYY-MM-DD`), read leniently: anything
 * malformed falls back to this week, in Bangkok time.
 */

export type CalendarPeriod = 'week' | 'month';

export interface CalendarQuery {
  readonly period: CalendarPeriod;
  readonly date: string;
}

const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Today's date in Bangkok (YYYY-MM-DD). */
export function bangkokToday(now: Date): string {
  return new Date(now.getTime() + BANGKOK_OFFSET_MS).toISOString().slice(0, 10);
}

function isRealDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

const single = (value: string | string[] | undefined): string | undefined =>
  Array.isArray(value) ? value[0] : value;

export function parseCalendarQuery(
  params: Readonly<Record<string, string | string[] | undefined>>,
  now: Date,
): CalendarQuery {
  const period = single(params['period']) === 'month' ? 'month' : 'week';
  const date = single(params['date']);
  return { period, date: date !== undefined && isRealDate(date) ? date : bangkokToday(now) };
}

/** The same day one week or one month earlier (`step` −1) or later (+1). */
export function shiftCalendarDate(query: CalendarQuery, step: -1 | 1): string {
  const day = new Date(`${query.date}T00:00:00Z`);
  if (query.period === 'week') {
    return new Date(day.getTime() + step * 7 * DAY_MS).toISOString().slice(0, 10);
  }
  // The first of the neighbouring month never overflows (31 January + 1 month).
  return new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + step, 1))
    .toISOString()
    .slice(0, 10);
}

/** The last `days` Bangkok days up to today, both included. */
export function recentWindow(
  now: Date,
  days: number,
): { readonly from: string; readonly to: string } {
  const to = bangkokToday(now);
  const from = new Date(new Date(`${to}T00:00:00Z`).getTime() - (days - 1) * DAY_MS)
    .toISOString()
    .slice(0, 10);
  return { from, to };
}
