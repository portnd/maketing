import { AppError, err, ok, type Result } from '@agency-os/kernel';
import { daysBetween, parseLocalDate, type LocalDate } from '../domain/local-date.js';

/** A year and a day: enough for year-on-year, small enough for one response. */
export const MAX_REPORT_DAYS = 366;

export interface ReportRange {
  readonly from: LocalDate;
  readonly to: LocalDate;
}

/**
 * The inclusive date range of a daily report: real calendar dates, running forwards, at most
 * {@link MAX_REPORT_DAYS} days. Shared so every daily report refuses the same requests.
 */
export function parseReportRange(from: string, to: string): Result<ReportRange, AppError> {
  const start = parseLocalDate(from);
  const end = parseLocalDate(to);
  if (start === undefined || end === undefined) {
    return err(
      new AppError('VALIDATION_FAILED', 'Dates must be real YYYY-MM-DD calendar dates', {
        details: {
          fields: [...(start === undefined ? ['from'] : []), ...(end === undefined ? ['to'] : [])],
        },
      }),
    );
  }
  const days = daysBetween(start, end) + 1;
  if (days < 1 || days > MAX_REPORT_DAYS) {
    return err(
      new AppError(
        'VALIDATION_FAILED',
        `The range must run forwards and cover at most ${String(MAX_REPORT_DAYS)} days`,
        { details: { fields: ['from', 'to'] } },
      ),
    );
  }
  return ok({ from: start, to: end });
}
