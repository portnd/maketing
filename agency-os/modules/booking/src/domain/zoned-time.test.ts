import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  addDays,
  BOOKING_TIME_ZONE,
  daysBetween,
  isoWeekday,
  localDateOf,
  localMinuteOf,
  parseLocalDate,
  zonedInstant,
  zoneOffsetMs,
  type LocalDate,
} from './zoned-time.js';

const date = (value: string) => value as LocalDate;

describe('parseLocalDate', () => {
  it.each(['2026-12-24', '2028-02-29'])('accepts the real date %s', (value) => {
    expect(parseLocalDate(value)).toBe(value);
  });

  it.each(['2026-02-30', '2027-02-29', '2026-13-01', '26-12-24', '2026-12-24T00:00', ''])(
    'rejects %j',
    (value) => {
      expect(parseLocalDate(value)).toBeUndefined();
    },
  );
});

describe('calendar arithmetic', () => {
  it('adds days across months and years', () => {
    expect(addDays(date('2026-12-31'), 1)).toBe('2027-01-01');
    expect(addDays(date('2027-03-01'), -1)).toBe('2027-02-28');
  });

  it('counts days between dates in both directions', () => {
    expect(daysBetween(date('2026-12-01'), date('2026-12-15'))).toBe(14);
    expect(daysBetween(date('2026-12-15'), date('2026-12-01'))).toBe(-14);
  });

  it('numbers weekdays the ISO way (Monday 1, Sunday 7)', () => {
    expect(isoWeekday(date('2026-12-07'))).toBe(1);
    expect(isoWeekday(date('2026-12-12'))).toBe(6);
    expect(isoWeekday(date('2026-12-13'))).toBe(7);
  });
});

describe('Asia/Bangkok', () => {
  it('is seven hours ahead of UTC all year', () => {
    for (const instant of ['2026-01-15T00:00:00Z', '2026-07-15T12:34:56.789Z']) {
      expect(zoneOffsetMs(new Date(instant), BOOKING_TIME_ZONE)).toBe(7 * 3_600_000);
    }
  });

  it('turns a local wall time into the instant', () => {
    expect(zonedInstant(date('2026-12-24'), 9 * 60, BOOKING_TIME_ZONE).toISOString()).toBe(
      '2026-12-24T02:00:00.000Z',
    );
    // Midnight at the end of the day is the next day's 00:00.
    expect(zonedInstant(date('2026-12-24'), 1440, BOOKING_TIME_ZONE).toISOString()).toBe(
      '2026-12-24T17:00:00.000Z',
    );
  });

  it('reads the local date and minute of an instant', () => {
    const instant = new Date('2026-12-24T18:30:00Z'); // 01:30 on the 25th in Bangkok
    expect(localDateOf(instant, BOOKING_TIME_ZONE)).toBe('2026-12-25');
    expect(localMinuteOf(instant, BOOKING_TIME_ZONE)).toBe(90);
  });

  it('round-trips any local date and minute (property)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 3650 }),
        fc.integer({ min: 0, max: 1439 }),
        (offset, minute) => {
          const day = addDays(date('2026-01-01'), offset);
          const instant = zonedInstant(day, minute, BOOKING_TIME_ZONE);
          expect(localDateOf(instant, BOOKING_TIME_ZONE)).toBe(day);
          expect(localMinuteOf(instant, BOOKING_TIME_ZONE)).toBe(minute);
        },
      ),
    );
  });
});

describe('zones with daylight saving', () => {
  it('uses the offset in force on the day, not a fixed one', () => {
    const winter = zonedInstant(date('2026-01-15'), 9 * 60, 'Europe/London');
    const summer = zonedInstant(date('2026-07-15'), 9 * 60, 'Europe/London');
    expect(winter.toISOString()).toBe('2026-01-15T09:00:00.000Z');
    expect(summer.toISOString()).toBe('2026-07-15T08:00:00.000Z');
  });

  it('resolves a wall time inside the spring-forward gap to a real instant', () => {
    // 01:30 does not exist in London on 2026-03-29.
    const instant = zonedInstant(date('2026-03-29'), 90, 'Europe/London');
    expect(localDateOf(instant, 'Europe/London')).toBe('2026-03-29');
    expect([30, 150]).toContain(localMinuteOf(instant, 'Europe/London'));
  });
});
