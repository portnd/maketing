import { describe, expect, it } from 'vitest';
import { ManualClock } from './manual-clock.js';

describe('ManualClock', () => {
  it('starts at the given instant (string or Date)', () => {
    expect(new ManualClock('2026-12-01T00:00:00.000Z').now().toISOString()).toBe(
      '2026-12-01T00:00:00.000Z',
    );
    expect(new ManualClock(new Date(0)).now().getTime()).toBe(0);
  });

  it('advances only when told to', () => {
    const clock = new ManualClock('2026-12-01T00:00:00.000Z');
    clock.advance(1500);
    expect(clock.now().toISOString()).toBe('2026-12-01T00:00:01.500Z');
  });

  it('can be set to an arbitrary instant', () => {
    const clock = new ManualClock('2026-12-01T00:00:00.000Z');
    clock.set('2027-01-01T00:00:00.000Z');
    expect(clock.now().toISOString()).toBe('2027-01-01T00:00:00.000Z');
  });

  it('returns defensive copies so callers cannot mutate its time', () => {
    const clock = new ManualClock('2026-12-01T00:00:00.000Z');
    clock.now().setFullYear(1999);
    expect(clock.now().getUTCFullYear()).toBe(2026);
  });

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])('refuses to advance by %s', (ms) => {
    expect(() => {
      new ManualClock(new Date(0)).advance(ms);
    }).toThrow(RangeError);
  });

  it('rejects invalid dates', () => {
    expect(() => new ManualClock('not a date')).toThrow(RangeError);
    expect(() => {
      new ManualClock(new Date(0)).set(new Date(Number.NaN));
    }).toThrow(RangeError);
  });
});
