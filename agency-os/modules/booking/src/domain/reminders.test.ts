import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { dueReminder, REMINDER_HORIZON_MS, REMINDER_LEAD_MS } from './reminders.js';

const START = new Date('2026-12-07T03:00:00Z');
const hoursBefore = (hours: number) => new Date(START.getTime() - hours * 3_600_000);

describe('dueReminder', () => {
  it('is not due more than a day ahead', () => {
    expect(dueReminder(START, hoursBefore(24.01))).toBeUndefined();
  });

  it('makes the day-before reminder due from 24 hours to 2 hours ahead', () => {
    for (const hours of [24, 12, 2.01]) {
      expect(dueReminder(START, hoursBefore(hours))).toEqual({
        kind: '24h',
        dueAt: hoursBefore(24),
      });
    }
  });

  it('makes the 2-hour reminder due in the last two hours, and nothing after the start', () => {
    expect(dueReminder(START, hoursBefore(2))).toEqual({ kind: '2h', dueAt: hoursBefore(2) });
    expect(dueReminder(START, hoursBefore(0.1))).toMatchObject({ kind: '2h' });
    expect(dueReminder(START, START)).toBeUndefined();
    expect(dueReminder(START, hoursBefore(-1))).toBeUndefined();
  });

  it('is never due before its due time or after the start (property)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -REMINDER_HORIZON_MS, max: 2 * REMINDER_HORIZON_MS }),
        (ahead) => {
          const now = new Date(START.getTime() - ahead);
          const due = dueReminder(START, now);
          if (due === undefined) return;
          expect(due.dueAt.getTime()).toBeLessThanOrEqual(now.getTime());
          expect(now.getTime()).toBeLessThan(START.getTime());
          expect(START.getTime() - due.dueAt.getTime()).toBe(REMINDER_LEAD_MS[due.kind]);
        },
      ),
    );
  });
});
