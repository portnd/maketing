import { err, ok, type AppError, type Result } from '@agency-os/kernel';
import { invalid } from './validation.js';

/**
 * The short code that ties a survey in Agency OS to its LINE chat (ADR 0051 §9), such as
 * `JE-7K3QX`: the brand's prefix and five Crockford base-32 characters (no I, L, O or U, so it
 * reads aloud over the phone). 32^5 ≈ 33.5 million codes per brand; the database's unique key
 * catches the rare clash and the caller draws again.
 */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const REFERENCE_RANDOM_BYTES = 5;
const PREFIX = /^[A-Z]{2,4}$/u;
const CODE = /^[A-Z]{2,4}-[0-9A-HJKMNP-TV-Z]{5}$/u;

export function parseReferencePrefix(value: string): Result<string, AppError> {
  return PREFIX.test(value)
    ? ok(value)
    : err(invalid('channel', 'referencePrefix', 'must be 2 to 4 capital letters'));
}

/** Formats a code from random bytes (each byte's low five bits pick a character). */
export function formatReferenceCode(prefix: string, randomBytes: Uint8Array): string {
  if (!PREFIX.test(prefix) || randomBytes.length !== REFERENCE_RANDOM_BYTES) {
    throw new Error('formatReferenceCode needs a valid prefix and five random bytes');
  }
  let suffix = '';
  for (const byte of randomBytes) suffix += ALPHABET.charAt(byte & 31);
  return `${prefix}-${suffix}`;
}

/** Accepts what a person types: any case, and O, I or L in the suffix read as 0 or 1. */
export function normaliseReferenceCode(value: string): string | null {
  const [prefix, suffix, ...rest] = value.trim().toUpperCase().split('-');
  if (prefix === undefined || suffix === undefined || rest.length > 0) return null;
  const code = `${prefix}-${suffix.replaceAll('O', '0').replace(/[IL]/gu, '1')}`;
  return CODE.test(code) ? code : null;
}
