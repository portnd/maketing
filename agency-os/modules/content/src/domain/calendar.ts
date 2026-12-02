import { AppError, err, ok, type Result } from '@agency-os/kernel';

/**
 * The publishing calendar in Thai time. Asia/Bangkok is UTC+7 all year (no daylight saving since
 * 1920), so a Bangkok day is a fixed 24-hour UTC window and no time-zone database is needed.
 */

export const CALENDAR_PERIODS = ['week', 'month'] as const;
export type CalendarPeriod = (typeof CALENDAR_PERIODS)[number];

const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
export const MIN_CALENDAR_YEAR = 2000;
export const MAX_CALENDAR_YEAR = 2100;

export interface CalendarWindow {
  readonly period: CalendarPeriod;
  /** First Bangkok day in the window and the day after the last, YYYY-MM-DD. */
  readonly from: string;
  readonly to: string;
  /** The same window as instants: [start, end). */
  readonly start: Date;
  readonly end: Date;
}

/** The Bangkok calendar date of an instant, YYYY-MM-DD. */
export function bangkokDate(instant: Date): string {
  return new Date(instant.getTime() + BANGKOK_OFFSET_MS).toISOString().slice(0, 10);
}

/** Midnight at the start of a Bangkok date, as an instant. */
function bangkokMidnight(year: number, monthIndex: number, day: number): Date {
  return new Date(Date.UTC(year, monthIndex, day) - BANGKOK_OFFSET_MS);
}

/** A real calendar date (YYYY-MM-DD) between 2000 and 2100, as UTC year, month and day. */
export function parseCalendarDate(
  value: string,
): Result<{ readonly year: number; readonly monthIndex: number; readonly day: number }, AppError> {
  const match = ISO_DATE.exec(value);
  const invalid = err(
    new AppError('VALIDATION_FAILED', 'Invalid calendar date', { details: { field: 'date' } }),
  );
  if (match === null) return invalid;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    year < MIN_CALENDAR_YEAR ||
    year > MAX_CALENDAR_YEAR ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return invalid;
  }
  return ok({ year, monthIndex: month - 1, day });
}

/**
 * The week (Monday to Sunday, as Thai offices plan) or the month that contains `date`, in
 * Bangkok time.
 */
export function calendarWindow(
  period: CalendarPeriod,
  date: string,
): Result<CalendarWindow, AppError> {
  const parsed = parseCalendarDate(date);
  if (!parsed.ok) return parsed;
  const { year, monthIndex, day } = parsed.value;
  let start: Date;
  let end: Date;
  if (period === 'week') {
    const mondayOffset = (new Date(Date.UTC(year, monthIndex, day)).getUTCDay() + 6) % 7;
    start = bangkokMidnight(year, monthIndex, day - mondayOffset);
    end = new Date(start.getTime() + 7 * DAY_MS);
  } else {
    start = bangkokMidnight(year, monthIndex, 1);
    end = bangkokMidnight(year, monthIndex + 1, 1);
  }
  return ok({ period, from: bangkokDate(start), to: bangkokDate(end), start, end });
}
