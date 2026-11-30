/** Asia/Bangkok is UTC+7 all year (no daylight saving). */
const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;

/** A calendar month as the agency's clients experience it: in Bangkok time. */
export interface CalendarMonth {
  readonly year: number;
  /** 1–12 */
  readonly month: number;
}

export function bangkokMonthOf(instant: Date): CalendarMonth {
  const local = new Date(instant.getTime() + BANGKOK_OFFSET_MS);
  return { year: local.getUTCFullYear(), month: local.getUTCMonth() + 1 };
}

/** The half-open UTC interval [start, end) covering a Bangkok calendar month. */
export function bangkokMonthRange(month: CalendarMonth): {
  readonly start: Date;
  readonly end: Date;
} {
  if (
    !Number.isInteger(month.month) ||
    month.month < 1 ||
    month.month > 12 ||
    !Number.isInteger(month.year)
  ) {
    throw new RangeError('Invalid calendar month');
  }
  return {
    start: new Date(Date.UTC(month.year, month.month - 1, 1) - BANGKOK_OFFSET_MS),
    end: new Date(Date.UTC(month.year, month.month, 1) - BANGKOK_OFFSET_MS),
  };
}

export function formatMonth(month: CalendarMonth): string {
  return `${String(month.year)}-${String(month.month).padStart(2, '0')}`;
}
