import { AppError, err, ok, type Result } from '@agency-os/kernel';

/**
 * Small, shared checks for untrusted input (from a person in the Console or a chat over MCP).
 * Lengths count characters the way PostgreSQL does (code points, not UTF-16 units), so a value
 * the domain accepts always fits the column's CHECK.
 */

export const charLength = (value: string): number => Array.from(value).length;

export function invalid(entity: string, field: string, message: string): AppError {
  return new AppError('VALIDATION_FAILED', `Invalid ${entity}: ${message}`, {
    details: { field },
  });
}

/** Required text: trimmed, 1..max characters. */
export function requiredText(
  entity: string,
  field: string,
  value: string,
  max: number,
): Result<string, AppError> {
  const trimmed = value.trim();
  if (trimmed === '' || charLength(trimmed) > max) {
    return err(invalid(entity, field, `${field} must be 1–${String(max)} characters`));
  }
  return ok(trimmed);
}

/** Optional text: trimmed; blank or absent means none (null). */
export function optionalText(
  entity: string,
  field: string,
  value: string | null | undefined,
  max: number,
): Result<string | null, AppError> {
  const trimmed = value?.trim() ?? '';
  if (trimmed === '') return ok(null);
  if (charLength(trimmed) > max) {
    return err(invalid(entity, field, `${field} must be at most ${String(max)} characters`));
  }
  return ok(trimmed);
}

export const MAX_URL_LENGTH = 2_048;

/** An absolute https URL in canonical form, or undefined when the value is not one. */
export function httpsUrl(value: string): string | undefined {
  if (/\s/.test(value)) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== 'https:' || parsed.href.length > MAX_URL_LENGTH) return undefined;
  return parsed.href;
}

/** Optional https link: blank or absent means none. */
export function optionalHttpsUrl(
  entity: string,
  field: string,
  value: string | null | undefined,
): Result<string | null, AppError> {
  const trimmed = value?.trim() ?? '';
  if (trimmed === '') return ok(null);
  const url = httpsUrl(trimmed);
  return url === undefined
    ? err(invalid(entity, field, `${field} must be an https link`))
    : ok(url);
}

export function oneOf<T extends string>(allowed: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value);
}

/** A list of short labels: each trimmed and 1..maxChars, duplicates dropped, at most maxItems. */
export function labelList(
  entity: string,
  field: string,
  values: readonly string[],
  limits: { readonly maxItems: number; readonly maxChars: number },
): Result<readonly string[], AppError> {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const value = raw.trim();
    if (value === '' || charLength(value) > limits.maxChars) {
      return err(
        invalid(
          entity,
          field,
          `each ${field} entry must be 1–${String(limits.maxChars)} characters`,
        ),
      );
    }
    const key = value.toLocaleLowerCase('th');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(value);
  }
  if (out.length > limits.maxItems) {
    return err(invalid(entity, field, `at most ${String(limits.maxItems)} ${field} entries`));
  }
  return ok(out);
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A calendar date `YYYY-MM-DD` that exists (no 2026-02-30). */
export function isCalendarDate(value: string): boolean {
  const match = ISO_DATE.exec(value);
  if (match === null) return false;
  const [, year, month, day] = match.map(Number) as [number, number, number, number];
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

const BANGKOK_DATE = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Bangkok',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** The calendar date in Bangkok at an instant: the agency's business day. */
export function bangkokDate(at: Date): string {
  return BANGKOK_DATE.format(at);
}

/** ISO 4217 code: three capital letters. */
export const CURRENCY_FORMAT = /^[A-Z]{3}$/;

/**
 * Largest money amount in minor units the system takes for one value: 1e12 satang is
 * 10,000 million baht. It keeps every product (amount × quantity, × probability) far inside
 * JavaScript's safe integers, and is far above any deal this agency will see.
 */
export const MAX_MONEY_MINOR = 1_000_000_000_000;

export function isMoneyMinor(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0 && value <= MAX_MONEY_MINOR;
}
