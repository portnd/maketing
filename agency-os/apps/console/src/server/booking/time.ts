/**
 * Bangkok wall time for booking forms and lists. Bangkok is UTC+7 all year (no daylight saving),
 * so a date and a time typed in the Console become an ISO timestamp with a +07:00 offset; the API
 * and the booking module do the real zone arithmetic (ADR 0032 §2) and check every slot again.
 */
export const BANGKOK_OFFSET = '+07:00';
const OFFSET_MS = 7 * 3_600_000;
const DAY_MS = 86_400_000;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-4]):([0-5]\d)$/;

/** `YYYY-MM-DD` if it is a real calendar date, else undefined. */
export function parseDate(value: string): string | undefined {
  if (!DATE.test(value)) return undefined;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value)
    ? value
    : undefined;
}

/** `HH:MM` as minutes after midnight (`24:00` is 1440); undefined when malformed. */
export function timeToMinutes(value: string): number | undefined {
  const match = TIME.exec(value);
  if (match === null) return undefined;
  const minutes = Number(match[1]) * 60 + Number(match[2]);
  return minutes <= 1440 ? minutes : undefined;
}

/** Minutes after midnight as `HH:MM`. */
export function minutesToTime(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  return `${String(hours).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/** A Bangkok date and time as an ISO timestamp with its offset. */
export function bangkokTimestamp(date: string, time: string): string {
  return `${date}T${time}:00${BANGKOK_OFFSET}`;
}

/** The Bangkok calendar date at an instant. */
export function bangkokDate(instant: Date): string {
  return new Date(instant.getTime() + OFFSET_MS).toISOString().slice(0, 10);
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** The Monday of the week a date is in. */
export function mondayOf(date: string): string {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  return addDays(date, weekday === 0 ? -6 : 1 - weekday);
}

/** The instants a run of Bangkok days covers: [first day 00:00, day after the last 00:00). */
export function daysRange(firstDay: string, days: number): { from: string; to: string } {
  return {
    from: bangkokTimestamp(firstDay, '00:00'),
    to: bangkokTimestamp(addDays(firstDay, days), '00:00'),
  };
}
