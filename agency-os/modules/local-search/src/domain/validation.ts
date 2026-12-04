import { AppError, err, ok, type Result } from '@agency-os/kernel';

/**
 * Small, shared checks for untrusted input (a person in the Console, a chat over MCP or a CSV
 * export). Lengths count characters the way PostgreSQL does (code points, not UTF-16 units), so
 * a value the domain accepts always fits the column's CHECK.
 */

export const charLength = (value: string): number => Array.from(value).length;

export function invalid(entity: string, field: string, message: string): AppError {
  return new AppError('VALIDATION_FAILED', `Invalid ${entity}: ${message}`, {
    details: { field },
  });
}

export function conflict(message: string, details: Readonly<Record<string, unknown>>): AppError {
  return new AppError('CONFLICT', message, { details });
}

/**
 * Text as people type it: line endings normalised, control characters other than a line break
 * or a tab removed, outer whitespace trimmed. A pass over code units, no regular expression.
 */
export function cleanText(value: string): string {
  let out = '';
  for (const char of value.replaceAll('\r\n', '\n')) {
    const code = char.codePointAt(0) ?? 0;
    const control = code < 0x20 || (code >= 0x7f && code < 0xa0);
    if (control && char !== '\n' && char !== '\t') {
      if (char === '\r') out += '\n';
      continue;
    }
    out += char;
  }
  return out.trim();
}

/** One line: every run of whitespace (line breaks included) becomes one space. */
export function cleanLine(value: string): string {
  return cleanText(value).split(/\s+/u).join(' ');
}

/** Required text: cleaned, 1..max characters. */
export function requiredText(
  entity: string,
  field: string,
  value: string,
  max: number,
  options: { readonly multiline?: boolean } = {},
): Result<string, AppError> {
  const text = options.multiline === true ? cleanText(value) : cleanLine(value);
  if (text === '' || charLength(text) > max) {
    return err(invalid(entity, field, `${field} must be 1–${String(max)} characters`));
  }
  return ok(text);
}

/** Optional one-line text: blank or absent means none (null). */
export function optionalLine(
  entity: string,
  field: string,
  value: string | null | undefined,
  max: number,
): Result<string | null, AppError> {
  const text = cleanLine(value ?? '');
  if (text === '') return ok(null);
  if (charLength(text) > max) {
    return err(invalid(entity, field, `${field} must be at most ${String(max)} characters`));
  }
  return ok(text);
}

export const MAX_URL_LENGTH = 2_048;

/** An absolute https URL in canonical form, or undefined when the value is not one. */
export function httpsUrl(value: string): string | undefined {
  const trimmed = value.trim();
  if (trimmed === '' || /\s/u.test(trimmed)) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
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
  if (value === null || value === undefined || value.trim() === '') return ok(null);
  const url = httpsUrl(value);
  return url === undefined
    ? err(invalid(entity, field, `${field} must be an https link`))
    : ok(url);
}

export function oneOf<T extends string>(allowed: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value);
}

/** A list of short labels: each cleaned and 1..maxChars, duplicates dropped, at most maxItems. */
export function labelList(
  entity: string,
  field: string,
  values: readonly string[],
  limits: { readonly maxItems: number; readonly maxChars: number },
): Result<readonly string[], AppError> {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const value = cleanLine(raw);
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

/**
 * A past or current Bangkok date, no older than `maxAgeDays`: what someone saw on Google. Dates
 * are compared as text, which orders `YYYY-MM-DD` correctly.
 */
export function pastDate(
  entity: string,
  field: string,
  value: string,
  now: Date,
  maxAgeDays: number,
): Result<string, AppError> {
  if (!isCalendarDate(value)) return err(invalid(entity, field, `${field} must be YYYY-MM-DD`));
  const today = bangkokDate(now);
  const oldest = bangkokDate(new Date(now.getTime() - maxAgeDays * 86_400_000));
  if (value > today) return err(invalid(entity, field, `${field} cannot be in the future`));
  if (value < oldest) {
    return err(invalid(entity, field, `${field} is more than ${String(maxAgeDays)} days ago`));
  }
  return ok(value);
}
