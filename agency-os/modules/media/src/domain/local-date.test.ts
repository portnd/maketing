import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  addDays,
  bangkokDate,
  dayOfMonth,
  daysBetween,
  daysInMonth,
  monthStart,
} from './local-date.js';

describe('bangkokDate', () => {
  it('is the calendar day in Bangkok (UTC+7)', () => {
    expect(bangkokDate(new Date('2026-12-01T16:59:59Z'))).toBe('2026-12-01');
    expect(bangkokDate(new Date('2026-12-01T17:00:00Z'))).toBe('2026-12-02');
  });
});

describe('addDays and daysBetween', () => {
  it('moves across months, years and leap days', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
    expect(addDays('2026-12-02', -55)).toBe('2026-10-08');
    expect(daysBetween('2026-12-02', '2026-12-02')).toBe(0);
    expect(daysBetween('2026-12-02', '2026-11-25')).toBe(-7);
  });

  it('refuses a malformed date', () => {
    expect(() => addDays('2026-1-1', 1)).toThrow(RangeError);
  });

  it('are inverses', () => {
    fc.assert(
      fc.property(
        fc.date({
          min: new Date('2000-01-01T00:00:00Z'),
          max: new Date('2100-01-01T00:00:00Z'),
          noInvalidDate: true,
        }),
        fc.integer({ min: -1_000, max: 1_000 }),
        (at, days) => {
          const start = at.toISOString().slice(0, 10);
          expect(daysBetween(start, addDays(start, days))).toBe(days);
        },
      ),
    );
  });
});

describe('months', () => {
  it.each([
    ['2026-12-15', '2026-12-01', 31, 15],
    ['2027-02-28', '2027-02-01', 28, 28],
    ['2028-02-10', '2028-02-01', 29, 10],
    ['2026-11-30', '2026-11-01', 30, 30],
  ])('%s: starts %s, has %d days, is day %d', (date, start, days, day) => {
    expect(monthStart(date)).toBe(start);
    expect(daysInMonth(date)).toBe(days);
    expect(dayOfMonth(date)).toBe(day);
  });
});
