import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  blockedPeriod,
  checkSlot,
  findFreeSlots,
  overlaps,
  sessionEnd,
  slotProblemError,
  type Period,
  type ProviderSchedule,
  type SlotShape,
} from './availability.js';
import type { WeeklyWindow } from './catalogue.js';
import type { ProviderId } from './ids.js';
import { BOOKING_TIME_ZONE, localDateOf, localMinuteOf, type LocalDate } from './zoned-time.js';

const TZ = BOOKING_TIME_ZONE;
const P1 = '00000000-0000-7000-8000-000000000001' as ProviderId;
const P2 = '00000000-0000-7000-8000-000000000002' as ProviderId;
const at = (iso: string) => new Date(iso);
const period = (start: string, end: string): Period => ({ start: at(start), end: at(end) });
const date = (value: string) => value as LocalDate;

/** 60-minute session, 15-minute buffer, 30 minutes' travel each way. */
const SHAPE: SlotShape = { durationMinutes: 60, bufferMinutes: 15, travelMinutes: 30 };
/** Monday 2026-12-07, 09:00–13:00 Bangkok = 02:00–06:00 UTC. */
const MONDAY_MORNING: WeeklyWindow = { weekday: 1, startMinute: 540, endMinute: 780 };
const NOW = at('2026-12-01T00:00:00Z');

const schedule = (patch: Partial<ProviderSchedule> = {}): ProviderSchedule => ({
  providerId: P1,
  weeklyHours: [MONDAY_MORNING],
  timeOff: [],
  busy: [],
  ...patch,
});

describe('blockedPeriod and sessionEnd', () => {
  it('blocks travel before, and buffer plus travel after, the session', () => {
    const start = at('2026-12-07T03:00:00Z');
    expect(sessionEnd(start, SHAPE).toISOString()).toBe('2026-12-07T04:00:00.000Z');
    expect(blockedPeriod(start, SHAPE)).toEqual(
      period('2026-12-07T02:30:00Z', '2026-12-07T04:45:00Z'),
    );
  });
});

describe('overlaps', () => {
  it('treats periods as half-open: touching is not overlapping', () => {
    const a = period('2026-12-07T02:00:00Z', '2026-12-07T03:00:00Z');
    expect(overlaps(a, period('2026-12-07T03:00:00Z', '2026-12-07T04:00:00Z'))).toBe(false);
    expect(overlaps(a, period('2026-12-07T02:59:00Z', '2026-12-07T04:00:00Z'))).toBe(true);
    expect(overlaps(a, period('2026-12-07T01:00:00Z', '2026-12-07T05:00:00Z'))).toBe(true);
  });
});

describe('checkSlot', () => {
  const check = (startsAt: string, patch: Partial<ProviderSchedule> = {}, now = NOW) =>
    checkSlot({
      shape: SHAPE,
      schedule: schedule(patch),
      startsAt: at(startsAt),
      now,
      timeZone: TZ,
    });

  it('accepts a session whose travel and buffer fit the working window', () => {
    // 09:30 local: travel from 09:00, done (buffer + travel back) by 11:15.
    expect(check('2026-12-07T02:30:00Z')).toEqual({
      ok: true,
      value: period('2026-12-07T02:00:00Z', '2026-12-07T04:15:00Z'),
    });
    // The latest start: blocked until exactly 13:00.
    expect(check('2026-12-07T04:15:00Z').ok).toBe(true);
  });

  it.each([
    ['travel starting before the window', '2026-12-07T02:15:00Z', 'outside_hours'],
    ['the return trip ending after the window', '2026-12-07T04:20:00Z', 'outside_hours'],
    ['a day without hours', '2026-12-08T03:00:00Z', 'outside_hours'],
    ['a start off the 5-minute grid', '2026-12-07T03:02:00Z', 'misaligned'],
  ])('refuses %s', (_case, startsAt, problem) => {
    expect(check(startsAt)).toEqual({ ok: false, error: problem });
  });

  it('refuses a start whose travel would begin in the past', () => {
    expect(check('2026-12-07T03:00:00Z', {}, at('2026-12-07T02:45:00Z'))).toEqual({
      ok: false,
      error: 'in_past',
    });
  });

  it('refuses time off and other bookings that overlap the blocked period', () => {
    expect(
      check('2026-12-07T03:00:00Z', {
        timeOff: [period('2026-12-07T04:30:00Z', '2026-12-07T05:00:00Z')],
      }),
    ).toEqual({ ok: false, error: 'time_off' });
    expect(
      check('2026-12-07T03:00:00Z', {
        busy: [period('2026-12-07T01:00:00Z', '2026-12-07T02:31:00Z')],
      }),
    ).toEqual({ ok: false, error: 'busy' });
    // A booking that ends exactly when this one's travel starts is fine.
    expect(
      check('2026-12-07T03:00:00Z', {
        busy: [period('2026-12-07T01:00:00Z', '2026-12-07T02:30:00Z')],
      }).ok,
    ).toBe(true);
  });

  it('maps problems to errors: busy is a conflict, the rest are invalid requests', () => {
    expect(slotProblemError('busy').code).toBe('CONFLICT');
    expect(slotProblemError('outside_hours')).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { field: 'startsAt', reason: 'outside_hours' },
    });
  });
});

describe('findFreeSlots', () => {
  const find = (providers: readonly ProviderSchedule[], patch: { now?: Date; to?: string } = {}) =>
    findFreeSlots({
      shape: SHAPE,
      providers,
      from: date('2026-12-07'),
      to: date(patch.to ?? '2026-12-07'),
      now: patch.now ?? NOW,
      stepMinutes: 15,
      timeZone: TZ,
    });

  it('offers every 15-minute start whose blocked period fits the window', () => {
    const slots = find([schedule()]);
    // Starts from 09:30 (travel from 09:00) to 11:15 (back by 13:00): 8 slots.
    expect(slots.map((slot) => localMinuteOf(slot.startsAt, TZ))).toEqual([
      570, 585, 600, 615, 630, 645, 660, 675,
    ]);
    expect(slots[0]).toEqual({
      providerId: P1,
      startsAt: at('2026-12-07T02:30:00Z'),
      endsAt: at('2026-12-07T03:30:00Z'),
    });
  });

  it('aligns starts to the local quarter hour even when the window does not', () => {
    const slots = find([
      schedule({ weeklyHours: [{ weekday: 1, startMinute: 545, endMinute: 780 }] }),
    ]);
    expect(localMinuteOf(slots[0]?.startsAt ?? NOW, TZ)).toBe(585);
  });

  it('leaves out slots that overlap a booking or time off, or have started', () => {
    const slots = find(
      [
        schedule({
          busy: [period('2026-12-07T03:00:00Z', '2026-12-07T03:30:00Z')],
          timeOff: [period('2026-12-07T05:30:00Z', '2026-12-07T06:00:00Z')],
        }),
      ],
      { now: at('2026-12-07T02:10:00Z') },
    );
    for (const slot of slots) {
      const blocked = blockedPeriod(slot.startsAt, SHAPE);
      expect(blocked.start.getTime()).toBeGreaterThanOrEqual(at('2026-12-07T02:10:00Z').getTime());
      expect(overlaps(blocked, period('2026-12-07T03:00:00Z', '2026-12-07T03:30:00Z'))).toBe(false);
      expect(overlaps(blocked, period('2026-12-07T05:30:00Z', '2026-12-07T06:00:00Z'))).toBe(false);
    }
    expect(slots.length).toBeLessThan(8);
  });

  it('merges providers and days, sorted by start then provider', () => {
    const slots = find(
      [
        schedule({ providerId: P2 }),
        schedule({
          weeklyHours: [MONDAY_MORNING, { weekday: 2, startMinute: 540, endMinute: 780 }],
        }),
      ],
      { to: '2026-12-08' },
    );
    expect(slots[0]?.providerId).toBe(P1);
    expect(slots[1]?.providerId).toBe(P2);
    expect(new Set(slots.map((slot) => localDateOf(slot.startsAt, TZ)))).toEqual(
      new Set(['2026-12-07', '2026-12-08']),
    );
    expect(slots.filter((slot) => localDateOf(slot.startsAt, TZ) === '2026-12-08')).toHaveLength(8);
  });

  it('offers nothing when the window is shorter than the blocked period', () => {
    expect(
      find([schedule({ weeklyHours: [{ weekday: 1, startMinute: 540, endMinute: 600 }] })]),
    ).toEqual([]);
  });
});

describe('properties', () => {
  /** Random weekly hours (one window per weekday at most), bookings and time off for one week. */
  const minutes = (min: number, max: number) =>
    fc.integer({ min: min / 5, max: max / 5 }).map((n) => n * 5);
  const windowArb = fc
    .record({
      weekday: fc.integer({ min: 1, max: 7 }),
      start: minutes(0, 1200),
      length: minutes(30, 600),
    })
    .map(({ weekday, start, length }) => ({
      weekday,
      startMinute: start,
      endMinute: Math.min(1440, start + length),
    }));
  const WEEK_START = at('2026-12-06T17:00:00Z').getTime(); // Monday 00:00 Bangkok
  const periodArb = fc
    .record({
      start: fc.integer({ min: 0, max: 7 * 288 }),
      length: fc.integer({ min: 1, max: 48 }),
    })
    .map(({ start, length }) => ({
      start: new Date(WEEK_START + start * 300_000),
      end: new Date(WEEK_START + (start + length) * 300_000),
    }));
  const shapeArb = fc.record({
    durationMinutes: minutes(5, 240),
    bufferMinutes: minutes(0, 60),
    travelMinutes: minutes(0, 90),
  });
  const scheduleArb = fc.record({
    weeklyHours: fc.uniqueArray(windowArb, { selector: (w) => w.weekday, maxLength: 7 }),
    timeOff: fc.array(periodArb, { maxLength: 4 }),
    busy: fc.array(periodArb, { maxLength: 8 }),
  });

  it('never offers a slot that overlaps a booking or time off, or leaves working hours', () => {
    fc.assert(
      fc.property(
        shapeArb,
        scheduleArb,
        fc.integer({ min: 0, max: 7 * 288 }),
        (shape, raw, nowStep) => {
          const provider: ProviderSchedule = { providerId: P1, ...raw };
          const now = new Date(WEEK_START + nowStep * 300_000);
          const slots = findFreeSlots({
            shape,
            providers: [provider],
            from: date('2026-12-07'),
            to: date('2026-12-13'),
            now,
            stepMinutes: 15,
            timeZone: TZ,
          });
          for (const slot of slots) {
            const blocked = blockedPeriod(slot.startsAt, shape);
            expect(raw.busy.some((busy) => overlaps(busy, blocked))).toBe(false);
            expect(raw.timeOff.some((off) => overlaps(off, blocked))).toBe(false);
            expect(blocked.start.getTime()).toBeGreaterThanOrEqual(now.getTime());
            // Every offered slot passes the same check a booking request goes through.
            expect(
              checkSlot({ shape, schedule: provider, startsAt: slot.startsAt, now, timeZone: TZ })
                .ok,
            ).toBe(true);
          }
        },
      ),
      { numRuns: 300 },
    );
  });

  it('booking any offered slot removes every slot that would overlap it', () => {
    fc.assert(
      fc.property(shapeArb, scheduleArb, fc.nat(), (shape, raw, pick) => {
        const provider: ProviderSchedule = { providerId: P1, ...raw };
        const query = (busy: readonly Period[]) =>
          findFreeSlots({
            shape,
            providers: [{ ...provider, busy }],
            from: date('2026-12-07'),
            to: date('2026-12-13'),
            now: new Date(WEEK_START),
            stepMinutes: 15,
            timeZone: TZ,
          });
        const before = query(raw.busy);
        if (before.length === 0) return;
        const chosen = before[pick % before.length];
        if (chosen === undefined) return;
        const taken = blockedPeriod(chosen.startsAt, shape);
        const after = query([...raw.busy, taken]);
        for (const slot of after) {
          expect(overlaps(blockedPeriod(slot.startsAt, shape), taken)).toBe(false);
        }
      }),
      { numRuns: 300 },
    );
  });
});
