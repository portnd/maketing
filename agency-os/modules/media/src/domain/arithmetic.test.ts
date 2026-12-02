import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  divideCeil,
  divideRounded,
  isCount,
  isMoneyMinor,
  MAX_MONEY_MINOR,
  toSafeNumber,
} from './arithmetic.js';

describe('divideRounded', () => {
  it.each([
    [10n, 4n, 3n], // 2.5 → 3
    [9n, 4n, 2n], // 2.25 → 2
    [11n, 4n, 3n], // 2.75 → 3
    [-10n, 4n, -3n], // −2.5 → −3 (away from zero)
    [-9n, 4n, -2n],
    [-11n, 4n, -3n],
    [0n, 7n, 0n],
    [7n, 7n, 1n],
    [1n, 3n, 0n],
    [2n, 3n, 1n],
  ])('%d / %d = %d', (n, d, expected) => {
    expect(divideRounded(n, d)).toBe(expected);
  });

  it('refuses a zero or negative divisor', () => {
    expect(() => divideRounded(1n, 0n)).toThrow(RangeError);
    expect(() => divideRounded(1n, -2n)).toThrow(RangeError);
  });

  it('is within half a unit of the exact quotient', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: -(10n ** 15n), max: 10n ** 15n }),
        fc.bigInt({ min: 1n, max: 10n ** 9n }),
        (n, d) => {
          const q = divideRounded(n, d);
          // |q·d − n| ≤ d/2  ⇔  |2(q·d − n)| ≤ d
          const error = 2n * (q * d - n);
          expect(error <= d && error >= -d).toBe(true);
        },
      ),
    );
  });

  it('is symmetric around zero', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 10n ** 15n }),
        fc.bigInt({ min: 1n, max: 10n ** 9n }),
        (n, d) => {
          expect(divideRounded(-n, d)).toBe(-divideRounded(n, d));
        },
      ),
    );
  });
});

describe('divideCeil', () => {
  it.each([
    [0n, 7n, 0n],
    [1n, 7n, 1n],
    [7n, 7n, 1n],
    [8n, 7n, 2n],
    [70n, 7n, 10n],
  ])('ceil(%d / %d) = %d', (n, d, expected) => {
    expect(divideCeil(n, d)).toBe(expected);
  });

  it('refuses negative numerators and non-positive divisors', () => {
    expect(() => divideCeil(-1n, 2n)).toThrow(RangeError);
    expect(() => divideCeil(1n, 0n)).toThrow(RangeError);
  });

  it('never under-estimates and over-estimates by less than one', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 10n ** 15n }),
        fc.bigInt({ min: 1n, max: 10n ** 6n }),
        (n, d) => {
          const q = divideCeil(n, d);
          expect(q * d >= n).toBe(true);
          expect((q - 1n) * d < n || q === 0n).toBe(true);
        },
      ),
    );
  });
});

describe('toSafeNumber', () => {
  it('converts safe integers and refuses anything outside the safe range', () => {
    expect(toSafeNumber(42n)).toBe(42);
    expect(toSafeNumber(BigInt(Number.MAX_SAFE_INTEGER))).toBe(Number.MAX_SAFE_INTEGER);
    expect(toSafeNumber(BigInt(Number.MIN_SAFE_INTEGER))).toBe(Number.MIN_SAFE_INTEGER);
    expect(() => toSafeNumber(BigInt(Number.MAX_SAFE_INTEGER) + 1n)).toThrow(RangeError);
    expect(() => toSafeNumber(BigInt(Number.MIN_SAFE_INTEGER) - 1n)).toThrow(RangeError);
  });
});

describe('isMoneyMinor and isCount', () => {
  it.each([0, 1, MAX_MONEY_MINOR])('accepts %d as money', (value) => {
    expect(isMoneyMinor(value)).toBe(true);
  });

  it.each([-1, 1.5, MAX_MONEY_MINOR + 1, Number.NaN, Number.POSITIVE_INFINITY])(
    'refuses %d as money',
    (value) => {
      expect(isMoneyMinor(value)).toBe(false);
    },
  );

  it('accepts non-negative safe integers as counts only', () => {
    expect(isCount(0)).toBe(true);
    expect(isCount(Number.MAX_SAFE_INTEGER)).toBe(true);
    expect(isCount(-1)).toBe(false);
    expect(isCount(0.5)).toBe(false);
  });
});
