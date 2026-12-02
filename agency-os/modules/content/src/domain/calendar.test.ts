import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { bangkokDate, calendarWindow, parseCalendarDate } from './calendar.js';

const window = (period: 'week' | 'month', date: string) => {
  const result = calendarWindow(period, date);
  if (!result.ok) throw result.error;
  return result.value;
};

describe('calendar windows in Bangkok time', () => {
  it('gives the Monday-to-Sunday week, starting at Bangkok midnight', () => {
    // 2026-12-02 is a Wednesday.
    expect(window('week', '2026-12-02')).toEqual({
      period: 'week',
      from: '2026-11-30',
      to: '2026-12-07',
      start: new Date('2026-11-29T17:00:00.000Z'),
      end: new Date('2026-12-06T17:00:00.000Z'),
    });
    expect(window('week', '2026-12-06').from).toBe('2026-11-30');
    expect(window('week', '2026-12-07').from).toBe('2026-12-07');
  });

  it('gives the calendar month, across a year end and in a leap February', () => {
    expect(window('month', '2026-12-31')).toMatchObject({
      from: '2026-12-01',
      to: '2027-01-01',
      start: new Date('2026-11-30T17:00:00.000Z'),
      end: new Date('2026-12-31T17:00:00.000Z'),
    });
    expect(window('month', '2028-02-10')).toMatchObject({ from: '2028-02-01', to: '2028-03-01' });
  });

  it.each(['2026-02-30', '2026-13-01', '26-12-01', '2026-12-1', '1999-12-31', '2101-01-01', ''])(
    'refuses %j as a date',
    (date) => {
      expect(calendarWindow('week', date)).toMatchObject({
        ok: false,
        error: { code: 'VALIDATION_FAILED', details: { field: 'date' } },
      });
    },
  );

  it('reads an instant as its Bangkok date', () => {
    expect(bangkokDate(new Date('2026-12-01T16:59:59.999Z'))).toBe('2026-12-01');
    expect(bangkokDate(new Date('2026-12-01T17:00:00.000Z'))).toBe('2026-12-02');
  });

  it('always contains the day asked for, starts on a Monday and lasts 7 days (property)', () => {
    const day = fc.date({
      min: new Date('2000-01-01T00:00:00Z'),
      max: new Date('2100-12-30T00:00:00Z'),
      noInvalidDate: true,
    });
    fc.assert(
      fc.property(day, (instant) => {
        const date = instant.toISOString().slice(0, 10);
        const week = window('week', date);
        expect(week.end.getTime() - week.start.getTime()).toBe(7 * 24 * 60 * 60 * 1000);
        expect(new Date(`${week.from}T00:00:00Z`).getUTCDay()).toBe(1);
        expect(week.from <= date && date < week.to).toBe(true);
        expect(bangkokDate(week.start)).toBe(week.from);
        const month = window('month', date);
        expect(month.from.slice(0, 7)).toBe(date.slice(0, 7));
        expect(month.from <= date && date < month.to).toBe(true);
      }),
    );
  });

  it('parses a real date into its parts', () => {
    expect(parseCalendarDate('2026-12-02')).toEqual({
      ok: true,
      value: { year: 2026, monthIndex: 11, day: 2 },
    });
  });
});
