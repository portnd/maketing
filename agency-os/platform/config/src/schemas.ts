import { z } from 'zod';
import { Secret } from './secret.js';

export const nodeEnvironment = z.enum(['development', 'test', 'production']);

export const logLevel = z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']);

/** A TCP port given as a decimal string. */
export const port = z
  .string()
  .regex(/^\d{1,5}$/, 'must be a port number')
  .transform(Number)
  .pipe(z.number().int().min(1).max(65_535));

/** A positive integer given as a decimal string (sizes, counts, durations in ms). */
export const positiveInteger = z
  .string()
  .regex(/^\d+$/, 'must be a positive integer')
  .transform(Number)
  .pipe(z.number().int().positive().max(Number.MAX_SAFE_INTEGER));

/** Strict boolean: only the literals "true" and "false" are accepted. */
export const booleanFlag = z.enum(['true', 'false']).transform((value) => value === 'true');

/** A URL restricted to an explicit set of protocols, e.g. `httpUrl(['https:'])`. */
export function url(protocols: readonly [string, ...string[]]): z.ZodType<URL, string> {
  // Compared as exact strings against the WHATWG-parsed protocol (no regex built from input).
  const allowed = new Set(protocols);
  return z.url().transform((value, context) => {
    const parsed = new URL(value);
    if (!allowed.has(parsed.protocol)) {
      context.addIssue({
        code: 'custom',
        message: `protocol must be one of ${protocols.join(', ')}`,
      });
      return z.NEVER;
    }
    return parsed;
  });
}

/** A non-empty string that is redacted everywhere except `reveal()`. */
export const secretString = z
  .string()
  .min(1, 'must not be empty')
  .transform((value) => new Secret(value));

/** A secret URL (e.g. a database connection string that embeds a password). */
export function secretUrl(
  protocols: readonly [string, ...string[]],
): z.ZodType<Secret<URL>, string> {
  return url(protocols).transform((value) => new Secret(value));
}
