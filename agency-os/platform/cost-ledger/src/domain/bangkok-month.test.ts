import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { bangkokMonthOf, bangkokMonthRange, formatMonth } from './bangkok-month.js';

describe('bangkokMonthOf', () => {
  it.each([
    ['2026-11-30T16:59:59.999Z', { year: 2026, month: 11 }],
    ['2026-11-30T17:00:00.000Z', { year: 2026, month: 12 }],
    ['2026-12-31T16:59:59.999Z', { year: 2026, month: 12 }],
    ['2026-12-31T17:00:00.000Z', { year: 2027, month: 1 }],
  ])('%s is %o in Bangkok', (iso, expected) => {
    expect(bangkokMonthOf(new Date(iso))).toEqual(expected);
  });
});

describe('bangkokMonthRange', () => {
  it('starts and ends at Bangkok midnight, expressed in UTC', () => {
    const range = bangkokMonthRange({ year: 2026, month: 12 });
    expect(range.start.toISOString()).toBe('2026-11-30T17:00:00.000Z');
    expect(range.end.toISOString()).toBe('2026-12-31T17:00:00.000Z');
  });

  it('handles February in a leap year', () => {
    const range = bangkokMonthRange({ year: 2028, month: 2 });
    expect((range.end.getTime() - range.start.getTime()) / 86_400_000).toBe(29);
  });

  it.each([
    { year: 2026, month: 0 },
    { year: 2026, month: 13 },
    { year: 2026, month: 1.5 },
    { year: 2026.5, month: 1 },
  ])('rejects %o', (month) => {
    expect(() => bangkokMonthRange(month)).toThrow(RangeError);
  });

  it('always contains the instant it was derived from', () => {
    fc.assert(
      fc.property(
        fc.date({
          min: new Date('2000-01-01T00:00:00Z'),
          max: new Date('2100-01-01T00:00:00Z'),
          noInvalidDate: true,
        }),
        (instant) => {
          const range = bangkokMonthRange(bangkokMonthOf(instant));
          expect(range.start.getTime()).toBeLessThanOrEqual(instant.getTime());
          expect(instant.getTime()).toBeLessThan(range.end.getTime());
        },
      ),
    );
  });
});

describe('formatMonth', () => {
  it('zero-pads the month', () => {
    expect(formatMonth({ year: 2027, month: 3 })).toBe('2027-03');
  });
});
