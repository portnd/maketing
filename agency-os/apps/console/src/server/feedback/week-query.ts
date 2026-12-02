import { z } from 'zod';

/**
 * The week the knowledge-gap page shows (ADR 0038): `?week=YYYY-MM-DD`, any day of a Monday-to-
 * Sunday Bangkok week. Anything else means this week; the API resolves the week itself.
 */

const isoDate = z.iso.date();
const DAY_MS = 24 * 60 * 60 * 1000;

export function parseWeekQuery(
  params: Readonly<Record<string, string | string[] | undefined>>,
): string | undefined {
  const parsed = isoDate.safeParse(params['week']);
  return parsed.success ? parsed.data : undefined;
}

/** The date `days` away from `date` (YYYY-MM-DD), for the previous and next week links. */
export function shiftDate(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}
