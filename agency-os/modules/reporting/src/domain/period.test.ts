import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  addDays,
  bangkokDate,
  daysBetween,
  lastCompletePeriod,
  maxDate,
  minDate,
  overlapDays,
  parseLocalDate,
  parsePeriodStart,
  periodContaining,
  previousPeriod,
  rangeDays,
  type LocalDate,
} from './period.js';

const d = (value: string) => value as LocalDate;

describe('dates', () => {
  it('parses real calendar dates only', () => {
    expect(parseLocalDate('2026-12-14')).toBe('2026-12-14');
    expect(parseLocalDate('2028-02-29')).toBe('2028-02-29');
    expect(parseLocalDate('2026-02-29')).toBeUndefined();
    expect(parseLocalDate('2026-13-01')).toBeUndefined();
    expect(parseLocalDate('2026-1-01')).toBeUndefined();
    expect(parseLocalDate(' 2026-12-14')).toBeUndefined();
  });

  it('adds days and counts them across month and year ends', () => {
    expect(addDays(d('2026-12-31'), 1)).toBe('2027-01-01');
    expect(addDays(d('2027-03-01'), -1)).toBe('2027-02-28');
    expect(daysBetween(d('2026-12-01'), d('2027-01-01'))).toBe(31);
    expect(daysBetween(d('2027-01-01'), d('2026-12-01'))).toBe(-31);
    expect(minDate(d('2026-01-02'), d('2026-01-01'))).toBe('2026-01-01');
    expect(maxDate(d('2026-01-02'), d('2026-01-01'))).toBe('2026-01-02');
  });

  it('reads the calendar day in Bangkok, seven hours ahead of UTC', () => {
    expect(bangkokDate(new Date('2026-12-13T16:59:59Z'))).toBe('2026-12-13');
    expect(bangkokDate(new Date('2026-12-13T17:00:00Z'))).toBe('2026-12-14');
  });

  it('counts inclusive range lengths and overlaps', () => {
    expect(rangeDays({ from: d('2026-12-01'), to: d('2026-12-07') })).toBe(7);
    expect(rangeDays({ from: d('2026-12-08'), to: d('2026-12-07') })).toBe(0);
    const week = { from: d('2026-12-07'), to: d('2026-12-13') };
    expect(overlapDays(week, { from: d('2026-12-10'), to: d('2026-12-31') })).toBe(4);
    expect(overlapDays(week, { from: d('2026-12-14'), to: d('2026-12-31') })).toBe(0);
    expect(overlapDays(week, { from: d('2026-11-01'), to: d('2026-12-31') })).toBe(7);
  });
});

describe('periods', () => {
  it('cuts weeks Monday to Sunday', () => {
    expect(periodContaining('week', d('2026-12-14'))).toEqual({
      kind: 'week',
      from: '2026-12-14',
      to: '2026-12-20',
      days: 7,
    });
    // A Sunday belongs to the week that started the Monday before.
    expect(periodContaining('week', d('2026-12-20')).from).toBe('2026-12-14');
  });

  it('cuts calendar months of their real length', () => {
    expect(periodContaining('month', d('2027-02-15'))).toEqual({
      kind: 'month',
      from: '2027-02-01',
      to: '2027-02-28',
      days: 28,
    });
    expect(periodContaining('month', d('2028-02-29')).days).toBe(29);
    expect(periodContaining('month', d('2026-12-31')).to).toBe('2026-12-31');
  });

  it('accepts only a period start', () => {
    expect(parsePeriodStart('week', '2026-12-14')?.to).toBe('2026-12-20');
    expect(parsePeriodStart('week', '2026-12-15')).toBeUndefined();
    expect(parsePeriodStart('month', '2026-12-01')?.days).toBe(31);
    expect(parsePeriodStart('month', '2026-12-02')).toBeUndefined();
    expect(parsePeriodStart('month', 'December')).toBeUndefined();
  });

  it('steps back to the previous and the last complete period', () => {
    expect(previousPeriod(periodContaining('month', d('2027-01-10'))).from).toBe('2026-12-01');
    expect(previousPeriod(periodContaining('week', d('2027-01-01'))).from).toBe('2026-12-21');
    expect(lastCompletePeriod('week', d('2026-12-14')).from).toBe('2026-12-07');
    expect(lastCompletePeriod('month', d('2026-12-31')).from).toBe('2026-11-01');
  });

  it('always contains the day, starts on a boundary and tiles without gaps', () => {
    const day = fc
      .integer({ min: 0, max: 3_650 })
      .map((offset) => addDays(d('2024-01-01'), offset));
    fc.assert(
      fc.property(day, fc.constantFrom('week' as const, 'month' as const), (date, kind) => {
        const period = periodContaining(kind, date);
        expect(period.from <= date && date <= period.to).toBe(true);
        expect(rangeDays(period)).toBe(period.days);
        expect(parsePeriodStart(kind, period.from)).toEqual(period);
        expect(addDays(previousPeriod(period).to, 1)).toBe(period.from);
      }),
    );
  });
});
