import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  addDays,
  dateInZone,
  daysBetween,
  maxDate,
  minDate,
  parseLocalDate,
  subtractMonths,
  type LocalDate,
} from './local-date.js';

const d = (value: string) => value as LocalDate;
const anyDate = fc
  .date({
    min: new Date('2000-01-01T00:00:00Z'),
    max: new Date('2099-12-31T00:00:00Z'),
    noInvalidDate: true,
  })
  .map((date) => date.toISOString().slice(0, 10) as LocalDate);

describe('LocalDate', () => {
  it.each(['2026-12-01', '2024-02-29', '2000-01-01'])('accepts %s', (value) => {
    expect(parseLocalDate(value)).toBe(value);
  });

  it.each([
    '2026-02-30',
    '2025-02-29',
    '2026-13-01',
    '26-12-01',
    '2026-12-1',
    '2026-12-01T00:00',
    '',
  ])('rejects %j', (value) => {
    expect(parseLocalDate(value)).toBeUndefined();
  });

  it('adds days across months, years and leap days', () => {
    expect(addDays(d('2026-12-31'), 1)).toBe('2027-01-01');
    expect(addDays(d('2024-02-28'), 1)).toBe('2024-02-29');
    expect(addDays(d('2026-03-01'), -1)).toBe('2026-02-28');
  });

  it('counts days between dates in either direction', () => {
    expect(daysBetween(d('2026-12-01'), d('2026-12-08'))).toBe(7);
    expect(daysBetween(d('2026-12-08'), d('2026-12-01'))).toBe(-7);
  });

  it('adding then counting is consistent for any date', () => {
    fc.assert(
      fc.property(anyDate, fc.integer({ min: -800, max: 800 }), (date, days) => {
        expect(daysBetween(date, addDays(date, days))).toBe(days);
        expect(parseLocalDate(addDays(date, days))).toBeDefined();
      }),
    );
  });

  it('picks the earlier and later date', () => {
    expect(minDate(d('2026-01-02'), d('2025-12-31'))).toBe('2025-12-31');
    expect(maxDate(d('2026-01-02'), d('2025-12-31'))).toBe('2026-01-02');
  });

  it('reads the calendar date in a time zone', () => {
    // 07:30 UTC on Dec 2 is still Dec 1 in California and already Dec 2 in Bangkok.
    const instant = new Date('2026-12-02T07:30:00Z');
    expect(dateInZone(instant, 'America/Los_Angeles')).toBe('2026-12-01');
    expect(dateInZone(instant, 'Asia/Bangkok')).toBe('2026-12-02');
  });

  it('subtracts calendar months, clamping to the end of shorter months', () => {
    expect(subtractMonths(d('2026-12-01'), 16)).toBe('2025-08-01');
    expect(subtractMonths(d('2026-03-31'), 1)).toBe('2026-02-28');
    expect(subtractMonths(d('2024-03-31'), 1)).toBe('2024-02-29');
    expect(subtractMonths(d('2026-01-15'), 0)).toBe('2026-01-15');
  });
});
