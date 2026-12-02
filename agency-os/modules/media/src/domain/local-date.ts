/**
 * Calendar dates (`YYYY-MM-DD`) in the agency's business day, Asia/Bangkok. Meta Ads insights
 * are stored per ad-account day, and the agency's accounts report in Bangkok time, so every
 * window and month here is a run of Bangkok calendar days.
 */

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

const BANGKOK_DATE = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Bangkok',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** The calendar date in Bangkok at an instant. */
export function bangkokDate(at: Date): string {
  return BANGKOK_DATE.format(at);
}

function toUtcMs(date: string): number {
  const match = ISO_DATE.exec(date);
  if (match === null) throw new RangeError('Expected a YYYY-MM-DD date');
  const [, year, month, day] = match.map(Number) as [number, number, number, number];
  return Date.UTC(year, month - 1, day);
}

/** The date `days` later (or earlier, when negative). */
export function addDays(date: string, days: number): string {
  return new Date(toUtcMs(date) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Days from `from` to `to`: 0 for the same day, negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  return Math.round((toUtcMs(to) - toUtcMs(from)) / DAY_MS);
}

/** The first day of the date's month. */
export function monthStart(date: string): string {
  return `${date.slice(0, 7)}-01`;
}

/** How many days the date's month has (28–31). */
export function daysInMonth(date: string): number {
  const ms = toUtcMs(monthStart(date));
  const next = new Date(ms);
  next.setUTCMonth(next.getUTCMonth() + 1);
  return Math.round((next.getTime() - ms) / DAY_MS);
}

/** The day of the month, 1–31. */
export function dayOfMonth(date: string): number {
  return Number(date.slice(8, 10));
}
