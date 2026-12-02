import { AppError, err, ok, type Result } from '@agency-os/kernel';
import type { WeeklyWindow } from './catalogue.js';
import type { ProviderId } from './ids.js';
import {
  addDays,
  daysBetween,
  isoWeekday,
  localDateOf,
  MINUTE_MS,
  zonedInstant,
  type LocalDate,
} from './zoned-time.js';

/** A half-open stretch of time [start, end). */
export interface Period {
  readonly start: Date;
  readonly end: Date;
}

/** What one session of a service in an area costs a provider's time. */
export interface SlotShape {
  readonly durationMinutes: number;
  /** Setting up and packing away, after the session. */
  readonly bufferMinutes: number;
  /** One-way travel to the area, before the session and again after it (ADR 0032 §3). */
  readonly travelMinutes: number;
}

/** Everything that decides when one provider is free. */
export interface ProviderSchedule {
  readonly providerId: ProviderId;
  readonly weeklyHours: readonly WeeklyWindow[];
  readonly timeOff: readonly Period[];
  /** The blocked periods of the provider's bookings that are not cancelled. */
  readonly busy: readonly Period[];
}

export interface FreeSlot {
  readonly providerId: ProviderId;
  readonly startsAt: Date;
  readonly endsAt: Date;
}

export const DEFAULT_SLOT_STEP_MINUTES = 15;
/** The longest range one availability query may cover. */
export const MAX_AVAILABILITY_DAYS = 14;

export function overlaps(a: Period, b: Period): boolean {
  return a.start.getTime() < b.end.getTime() && b.start.getTime() < a.end.getTime();
}

function contains(outer: Period, inner: Period): boolean {
  return (
    outer.start.getTime() <= inner.start.getTime() && inner.end.getTime() <= outer.end.getTime()
  );
}

export function sessionEnd(startsAt: Date, shape: SlotShape): Date {
  return new Date(startsAt.getTime() + shape.durationMinutes * MINUTE_MS);
}

/**
 * The provider's time a session takes: travel there, the session, the buffer, travel back. This
 * is the range the database's exclusion constraint keeps from overlapping.
 */
export function blockedPeriod(startsAt: Date, shape: SlotShape): Period {
  const start = startsAt.getTime() - shape.travelMinutes * MINUTE_MS;
  const end =
    startsAt.getTime() +
    (shape.durationMinutes + shape.bufferMinutes + shape.travelMinutes) * MINUTE_MS;
  return { start: new Date(start), end: new Date(end) };
}

/** The provider's working windows on one local date, as instants. */
function windowsOn(
  date: LocalDate,
  weeklyHours: readonly WeeklyWindow[],
  timeZone: string,
): readonly Period[] {
  const weekday = isoWeekday(date);
  return weeklyHours
    .filter((window) => window.weekday === weekday)
    .map((window) => ({
      start: zonedInstant(date, window.startMinute, timeZone),
      end: zonedInstant(date, window.endMinute, timeZone),
    }));
}

/** Why a requested time cannot be booked. */
export type SlotProblem = 'in_past' | 'misaligned' | 'outside_hours' | 'time_off' | 'busy';

const PROBLEM_MESSAGES: Readonly<Record<SlotProblem, string>> = {
  in_past: 'The session would start (with travel) before now',
  misaligned: 'Sessions start on a 5-minute mark',
  outside_hours: "The session (with travel and buffer) is outside the provider's working hours",
  time_off: 'The provider is off at that time',
  busy: 'The provider is already booked at that time',
};

export function slotProblemError(problem: SlotProblem): AppError {
  return new AppError(
    problem === 'busy' ? 'CONFLICT' : 'VALIDATION_FAILED',
    PROBLEM_MESSAGES[problem],
    { details: { field: 'startsAt', reason: problem } },
  );
}

/**
 * Whether a provider can take a session starting at `startsAt`: the whole blocked period (travel
 * and buffer included) lies inside one working window of its local date, starts no earlier than
 * now, and overlaps no time off and no other booking. Returns the blocked period to store.
 */
export function checkSlot(input: {
  readonly shape: SlotShape;
  readonly schedule: ProviderSchedule;
  readonly startsAt: Date;
  readonly now: Date;
  readonly timeZone: string;
}): Result<Period, SlotProblem> {
  if (input.startsAt.getTime() % (5 * MINUTE_MS) !== 0) return err('misaligned');
  const blocked = blockedPeriod(input.startsAt, input.shape);
  if (blocked.start.getTime() < input.now.getTime()) return err('in_past');
  const date = localDateOf(blocked.start, input.timeZone);
  const windows = windowsOn(date, input.schedule.weeklyHours, input.timeZone);
  if (!windows.some((window) => contains(window, blocked))) return err('outside_hours');
  if (input.schedule.timeOff.some((period) => overlaps(period, blocked))) return err('time_off');
  if (input.schedule.busy.some((period) => overlaps(period, blocked))) return err('busy');
  return ok(blocked);
}

/**
 * Free slots for one service in one area over a range of local dates, for every given provider.
 * A slot starts on a multiple of `stepMinutes` after local midnight; its blocked period fits one
 * working window and is clear of time off and other bookings. Sorted by start, then provider.
 */
export function findFreeSlots(input: {
  readonly shape: SlotShape;
  readonly providers: readonly ProviderSchedule[];
  readonly from: LocalDate;
  readonly to: LocalDate;
  readonly now: Date;
  readonly stepMinutes: number;
  readonly timeZone: string;
}): readonly FreeSlot[] {
  const step = input.stepMinutes * MINUTE_MS;
  const travel = input.shape.travelMinutes * MINUTE_MS;
  const slots: FreeSlot[] = [];
  const days = daysBetween(input.from, input.to);
  for (let offset = 0; offset <= days; offset += 1) {
    const date = addDays(input.from, offset);
    const midnight = zonedInstant(date, 0, input.timeZone).getTime();
    for (const provider of input.providers) {
      for (const window of windowsOn(date, provider.weeklyHours, input.timeZone)) {
        // The first aligned start whose travel begins inside the window.
        const earliest = window.start.getTime() + travel;
        let start = midnight + Math.ceil((earliest - midnight) / step) * step;
        for (; ; start += step) {
          const startsAt = new Date(start);
          const blocked = blockedPeriod(startsAt, input.shape);
          if (blocked.end.getTime() > window.end.getTime()) break;
          if (blocked.start.getTime() < input.now.getTime()) continue;
          if (provider.timeOff.some((period) => overlaps(period, blocked))) continue;
          if (provider.busy.some((period) => overlaps(period, blocked))) continue;
          slots.push({
            providerId: provider.providerId,
            startsAt,
            endsAt: sessionEnd(startsAt, input.shape),
          });
        }
      }
    }
  }
  return slots.sort((a, b) => {
    const byStart = a.startsAt.getTime() - b.startsAt.getTime();
    return byStart !== 0 ? byStart : a.providerId.localeCompare(b.providerId);
  });
}
