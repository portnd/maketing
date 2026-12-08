import { AppError, err, ok, type Result } from '@agency-os/kernel';

/**
 * Small checks for untrusted input (the LIFF app, a person in the Console, a chat over MCP).
 * Lengths count code points the way PostgreSQL does, so a value the domain accepts always fits
 * the column's CHECK.
 */

export const charLength = (value: string): number => Array.from(value).length;

export function invalid(entity: string, field: string, message: string): AppError {
  return new AppError('VALIDATION_FAILED', `Invalid ${entity}: ${message}`, {
    details: { field },
  });
}

/**
 * Text as people type it: line endings normalised, control characters other than a line break
 * or a tab removed, outer whitespace trimmed.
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

/** Optional text: cleaned; empty becomes `null`; at most `max` characters. */
export function optionalText(
  entity: string,
  field: string,
  value: string | null | undefined,
  max: number,
): Result<string | null, AppError> {
  if (value === undefined || value === null) return ok(null);
  const cleaned = cleanText(value);
  if (cleaned === '') return ok(null);
  if (charLength(cleaned) > max) {
    return err(invalid(entity, field, `at most ${String(max)} characters`));
  }
  return ok(cleaned);
}

/** A safe integer within [min, max]. */
export function integerIn(
  entity: string,
  field: string,
  value: number,
  min: number,
  max: number,
): Result<number, AppError> {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    return err(
      invalid(entity, field, `must be a whole number from ${String(min)} to ${String(max)}`),
    );
  }
  return ok(value);
}

/** One of a closed list. */
export function oneOf<const T extends string>(
  entity: string,
  field: string,
  value: string,
  allowed: readonly T[],
): Result<T, AppError> {
  const found = allowed.find((candidate) => candidate === value);
  return found === undefined
    ? err(invalid(entity, field, `must be one of ${allowed.join(', ')}`))
    : ok(found);
}
