import { addDays, bangkokDate, mondayOf, parseDate } from '../booking/time';

export type AnomalyFilter = 'open' | 'all';

export interface ReportsView {
  /** The Monday to report on, for the API; undefined asks for the last week that has ended. */
  readonly weekStart: string | undefined;
  readonly anomalies: AnomalyFilter;
}

function single(value: string | string[] | undefined): string {
  return typeof value === 'string' ? value : '';
}

/** The Monday of the week in progress in Bangkok; the API refuses any later week. */
function thisWeek(now: Date): string {
  return mondayOf(bangkokDate(now));
}

/**
 * What the reports page shows, from its query (`?week=YYYY-MM-DD&anomalies=all`). A day inside a
 * week stands for its Monday; a malformed or future week falls back to the API's default (the
 * last week that has ended), so a hand-edited link never ends on an error page.
 */
export function reportsView(
  query: Readonly<Record<string, string | string[] | undefined>>,
  now: Date,
): ReportsView {
  const date = parseDate(single(query['week']));
  const monday = date === undefined ? undefined : mondayOf(date);
  return {
    weekStart: monday === undefined || monday > thisWeek(now) ? undefined : monday,
    anomalies: single(query['anomalies']) === 'all' ? 'all' : 'open',
  };
}

/** The week after `weekStart`, while that week has ended; undefined from the latest one on. */
export function nextWeekStart(weekStart: string, now: Date): string | undefined {
  const next = addDays(weekStart, 7);
  return next < thisWeek(now) ? next : undefined;
}

/** A link to the reports page that keeps the anomaly filter only when it is not the default. */
export function reportsHref(base: string, week: string, anomalies: AnomalyFilter): string {
  return anomalies === 'all' ? `${base}?week=${week}&anomalies=all` : `${base}?week=${week}`;
}
