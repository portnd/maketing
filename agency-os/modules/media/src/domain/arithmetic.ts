/**
 * Integer arithmetic for money and ratios (ENGINEERING_STANDARDS §3: no floating point for
 * money). Every value is a whole number of minor units (satang, cents) or a count; every ratio
 * is computed exactly on BigInt and rounded once, at the end.
 *
 * Rounding rule, used everywhere in this module: half away from zero (2.5 → 3, −2.5 → −3), the
 * schoolbook rule a person checking the numbers by hand expects, symmetric for negative trends.
 */

/** One basis point is 0.01%; 10,000 basis points is 100% (or a ratio of 1.00×). */
export const BASIS_POINTS = 10_000n;

/**
 * Largest amount in minor units the module takes for one value: 1e12 satang is 10,000 million
 * baht a day, far above any real budget. Products of two such values stay exact on BigInt, and
 * results that fit it are safe JavaScript integers.
 */
export const MAX_MONEY_MINOR = 1_000_000_000_000;

/** `n / d` rounded half away from zero. `d` must be positive. */
export function divideRounded(n: bigint, d: bigint): bigint {
  if (d <= 0n) throw new RangeError('divideRounded needs a positive divisor');
  const quotient = n / d; // truncates towards zero
  const remainder = n % d; // same sign as n
  const twice = 2n * (remainder < 0n ? -remainder : remainder);
  if (twice < d) return quotient;
  return n < 0n ? quotient - 1n : quotient + 1n;
}

/** `n / d` rounded up, for non-negative `n` and positive `d`: a conservative estimate. */
export function divideCeil(n: bigint, d: bigint): bigint {
  if (d <= 0n || n < 0n) throw new RangeError('divideCeil needs n ≥ 0 and d > 0');
  return (n + d - 1n) / d;
}

/**
 * Back to a number. Inputs are bounded (database CHECKs, domain caps), so a result outside the
 * safe range is a bug, never an answer: it throws instead of returning a rounded float.
 */
export function toSafeNumber(value: bigint): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new RangeError('Value is outside the safe integer range');
  }
  return Number(value);
}

/** A whole amount in minor units from 0 to {@link MAX_MONEY_MINOR}. */
export function isMoneyMinor(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0 && value <= MAX_MONEY_MINOR;
}

/** A non-negative safe integer (a count or an amount read from analytics). */
export function isCount(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}
