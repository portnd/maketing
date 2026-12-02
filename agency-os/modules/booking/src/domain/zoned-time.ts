import type { Brand } from '@agency-os/kernel';

/**
 * Bookings live in the brand's local time. Client #1 is in Bangkok: UTC+7 all year, no daylight
 * saving. The code still converts through the IANA zone (never a hard-coded +7), so a brand in a
 * zone with DST, or a future Thai rule change in the tz database, needs no code change.
 */
export const BOOKING_TIME_ZONE = 'Asia/Bangkok';

/** A calendar date in the brand's zone: `2026-12-24`. */
export type LocalDate = Brand<string, 'LocalDate'>;

export const MINUTE_MS = 60_000;
export const DAY_MINUTES = 24 * 60;
const DAY_MS = DAY_MINUTES * MINUTE_MS;
const FORMAT = /^(\d{4})-(\d{2})-(\d{2})$/;

/** The date if `value` is a real `YYYY-MM-DD` calendar date (no 2026-02-30), else undefined. */
export function parseLocalDate(value: string): LocalDate | undefined {
  const match = FORMAT.exec(value);
  if (match === null) return undefined;
  const [, year, month, day] = match;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  return date.toISOString().slice(0, 10) === value ? (value as LocalDate) : undefined;
}

function dateMs(date: LocalDate): number {
  return Date.parse(`${date}T00:00:00Z`);
}

export function addDays(date: LocalDate, days: number): LocalDate {
  return new Date(dateMs(date) + days * DAY_MS).toISOString().slice(0, 10) as LocalDate;
}

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: LocalDate, to: LocalDate): number {
  return Math.round((dateMs(to) - dateMs(from)) / DAY_MS);
}

/** ISO weekday of a calendar date: 1 = Monday … 7 = Sunday. */
export function isoWeekday(date: LocalDate): number {
  const day = new Date(dateMs(date)).getUTCDay();
  return day === 0 ? 7 : day;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

/** Swedish formats a date-time as ISO-like `2026-12-24 09:00:00`. */
function formatter(timeZone: string): Intl.DateTimeFormat {
  let found = formatters.get(timeZone);
  if (found === undefined) {
    found = new Intl.DateTimeFormat('sv-SE', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(timeZone, found);
  }
  return found;
}

/** The wall-clock reading in `timeZone` at `instantMs`, as if that reading were UTC. */
function wallClockMs(instantMs: number, timeZone: string): number {
  const reading = formatter(timeZone).format(new Date(instantMs));
  return Date.parse(`${reading.replace(' ', 'T')}Z`);
}

/** The zone's offset from UTC at an instant, in milliseconds (Bangkok: +7 h). */
export function zoneOffsetMs(instant: Date, timeZone: string): number {
  const ms = instant.getTime();
  // Whole seconds only: Intl does not report milliseconds.
  return wallClockMs(ms, timeZone) - Math.floor(ms / 1000) * 1000;
}

/**
 * The instant when the clock in `timeZone` reads `minuteOfDay` minutes after midnight on `date`.
 * Minutes past 1440 run into the next day (1440 is the following midnight). Two passes settle the
 * offset across a DST change; a wall time a DST gap skips resolves to the instant after the gap.
 */
export function zonedInstant(date: LocalDate, minuteOfDay: number, timeZone: string): Date {
  const wall = dateMs(date) + minuteOfDay * MINUTE_MS;
  const first = wall - zoneOffsetMs(new Date(wall), timeZone);
  const second = wall - zoneOffsetMs(new Date(first), timeZone);
  return new Date(second);
}

/** The calendar date in `timeZone` at an instant. */
export function localDateOf(instant: Date, timeZone: string): LocalDate {
  return new Date(wallClockMs(instant.getTime(), timeZone)).toISOString().slice(0, 10) as LocalDate;
}

/** Minutes after local midnight in `timeZone` at an instant (seconds dropped). */
export function localMinuteOf(instant: Date, timeZone: string): number {
  const wall = wallClockMs(instant.getTime(), timeZone);
  return Math.floor((wall % DAY_MS) / MINUTE_MS);
}
