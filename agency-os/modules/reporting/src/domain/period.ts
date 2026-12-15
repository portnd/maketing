import type { Brand } from '@agency-os/kernel';

/** A calendar date in Bangkok without a time: `2026-12-14`. */
export type LocalDate = Brand<string, 'ReportingLocalDate'>;

/** Every report and baseline is cut on Bangkok calendar days. */
export const REPORTING_TIME_ZONE = 'Asia/Bangkok';

const FORMAT = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The date if `value` is a real `YYYY-MM-DD` calendar date (no 2026-02-30), else undefined. */
export function parseLocalDate(value: string): LocalDate | undefined {
  const match = FORMAT.exec(value);
  if (match === null) return undefined;
  const [, year, month, day] = match;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  return date.toISOString().slice(0, 10) === value ? (value as LocalDate) : undefined;
}

const toUtcMs = (date: LocalDate): number => Date.parse(`${date}T00:00:00Z`);
const fromUtcMs = (ms: number): LocalDate => new Date(ms).toISOString().slice(0, 10) as LocalDate;

export function addDays(date: LocalDate, days: number): LocalDate {
  return fromUtcMs(toUtcMs(date) + days * DAY_MS);
}

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: LocalDate, to: LocalDate): number {
  return Math.round((toUtcMs(to) - toUtcMs(from)) / DAY_MS);
}

export const minDate = (a: LocalDate, b: LocalDate): LocalDate => (a <= b ? a : b);
export const maxDate = (a: LocalDate, b: LocalDate): LocalDate => (a >= b ? a : b);

/** The Bangkok calendar date at `instant`. */
export function bangkokDate(instant: Date): LocalDate {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: REPORTING_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(instant) as LocalDate;
}

/** An inclusive range of days. */
export interface DateRange {
  readonly from: LocalDate;
  readonly to: LocalDate;
}

/** The number of days in an inclusive range (0 when `to` is before `from`). */
export function rangeDays(range: DateRange): number {
  return Math.max(0, daysBetween(range.from, range.to) + 1);
}

/** The days two inclusive ranges share; 0 when they do not meet. */
export function overlapDays(a: DateRange, b: DateRange): number {
  return rangeDays({ from: maxDate(a.from, b.from), to: minDate(a.to, b.to) });
}

export const PERIOD_KINDS = ['week', 'month'] as const;
export type PeriodKind = (typeof PERIOD_KINDS)[number];

/** A reporting period: a Monday-to-Sunday week or a calendar month, in Bangkok days. */
export interface Period extends DateRange {
  readonly kind: PeriodKind;
  readonly days: number;
}

/** ISO weekday, Monday 1 … Sunday 7. */
function isoWeekday(date: LocalDate): number {
  const day = new Date(toUtcMs(date)).getUTCDay();
  return day === 0 ? 7 : day;
}

function lastDayOfMonth(year: number, monthIndex: number): number {
  return new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
}

function monthStartOf(date: LocalDate): LocalDate {
  return `${date.slice(0, 8)}01` as LocalDate;
}

/** The period of `kind` that contains `date`. */
export function periodContaining(kind: PeriodKind, date: LocalDate): Period {
  if (kind === 'week') {
    const from = addDays(date, 1 - isoWeekday(date));
    return { kind, from, to: addDays(from, 6), days: 7 };
  }
  const from = monthStartOf(date);
  const [year = 0, month = 1] = from.split('-').map(Number);
  const days = lastDayOfMonth(year, month - 1);
  return { kind, from, to: addDays(from, days - 1), days };
}

/**
 * The period of `kind` that starts on `value`: a Monday for a week, the 1st for a month. Undefined
 * for anything else, so a report is never cut on an odd boundary.
 */
export function parsePeriodStart(kind: PeriodKind, value: string): Period | undefined {
  const date = parseLocalDate(value);
  if (date === undefined) return undefined;
  const period = periodContaining(kind, date);
  return period.from === date ? period : undefined;
}

/** The period just before `period`. */
export function previousPeriod(period: Period): Period {
  return periodContaining(period.kind, addDays(period.from, -1));
}

/** The latest period of `kind` that has ended before `today`. */
export function lastCompletePeriod(kind: PeriodKind, today: LocalDate): Period {
  return previousPeriod(periodContaining(kind, today));
}
