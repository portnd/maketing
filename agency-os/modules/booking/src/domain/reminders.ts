/**
 * Reminders before a confirmed session (ACTION_PLAN §8.4): one the day before and one two hours
 * before. This module only decides which one is due; sending (LINE) belongs to the Conversation
 * Engine, which listens for `booking.reminder_due`.
 */
export const REMINDER_KINDS = ['24h', '2h'] as const;
export type ReminderKind = (typeof REMINDER_KINDS)[number];

const HOUR_MS = 3_600_000;
export const REMINDER_LEAD_MS: Readonly<Record<ReminderKind, number>> = {
  '24h': 24 * HOUR_MS,
  '2h': 2 * HOUR_MS,
};

/** How far ahead the scheduler looks for sessions: the longest lead. */
export const REMINDER_HORIZON_MS = REMINDER_LEAD_MS['24h'];

export interface DueReminder {
  readonly kind: ReminderKind;
  readonly dueAt: Date;
}

/**
 * The reminder due at `now` for a session starting at `startsAt`, if any: the 2-hour one from two
 * hours before the start, else the 24-hour one from a day before. Only the nearer one is due, so a
 * session confirmed (or a scheduler resumed) an hour before the start gets one reminder, not two.
 */
export function dueReminder(startsAt: Date, now: Date): DueReminder | undefined {
  const untilStart = startsAt.getTime() - now.getTime();
  if (untilStart <= 0) return undefined;
  for (const kind of ['2h', '24h'] as const) {
    if (untilStart <= REMINDER_LEAD_MS[kind]) {
      return { kind, dueAt: new Date(startsAt.getTime() - REMINDER_LEAD_MS[kind]) };
    }
  }
  return undefined;
}
