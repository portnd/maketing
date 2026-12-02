import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  addDays,
  bangkokDate,
  bangkokTimestamp,
  daysRange,
  minutesToTime,
  mondayOf,
  parseDate,
  timeToMinutes,
} from './time';

describe('parseDate', () => {
  it('accepts real dates only', () => {
    expect(parseDate('2026-12-07')).toBe('2026-12-07');
    expect(parseDate('2026-02-30')).toBeUndefined();
    expect(parseDate('7/12/2026')).toBeUndefined();
  });
});

describe('times of day', () => {
  it.each([
    ['00:00', 0],
    ['09:30', 570],
    ['24:00', 1440],
  ])('reads %s as %i minutes and back', (time, minutes) => {
    expect(timeToMinutes(time)).toBe(minutes);
    expect(minutesToTime(minutes)).toBe(time);
  });

  it.each(['24:30', '9:30', '12:60', 'noon', ''])('rejects %j', (value) => {
    expect(timeToMinutes(value)).toBeUndefined();
  });

  it('round-trips every 5-minute mark (property)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 288 }), (step) => {
        expect(timeToMinutes(minutesToTime(step * 5))).toBe(step * 5);
      }),
    );
  });
});

describe('Bangkok dates', () => {
  it('builds a timestamp with the +07:00 offset', () => {
    const iso = bangkokTimestamp('2026-12-07', '09:30');
    expect(iso).toBe('2026-12-07T09:30:00+07:00');
    expect(new Date(iso).toISOString()).toBe('2026-12-07T02:30:00.000Z');
  });

  it('reads the Bangkok date of an instant, across UTC midnight', () => {
    expect(bangkokDate(new Date('2026-12-07T16:59:00Z'))).toBe('2026-12-07');
    expect(bangkokDate(new Date('2026-12-07T17:00:00Z'))).toBe('2026-12-08');
  });

  it('adds days and finds the Monday of a week', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(mondayOf('2026-12-07')).toBe('2026-12-07');
    expect(mondayOf('2026-12-13')).toBe('2026-12-07');
    expect(mondayOf('2026-12-10')).toBe('2026-12-07');
  });

  it('covers a run of days as a half-open range', () => {
    expect(daysRange('2026-12-07', 7)).toEqual({
      from: '2026-12-07T00:00:00+07:00',
      to: '2026-12-14T00:00:00+07:00',
    });
  });
});
