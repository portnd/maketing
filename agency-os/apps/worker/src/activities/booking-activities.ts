import type { ReminderRun, ReminderService } from '@agency-os/booking';

export interface BookingActivities {
  recordDueBookingReminders(): Promise<ReminderRun>;
}

/**
 * Booking reminders (ADR 0032 §7): one database-only activity per scheduled run. It records the
 * reminders that are due and publishes `booking.reminder_due` through the outbox; delivery (LINE)
 * belongs to the Conversation Engine, which will subscribe to that event.
 */
export function createBookingActivities(deps: {
  readonly reminders: ReminderService;
  /** Sessions looked at per run; the rest are picked up on the next run. */
  readonly batchSize: number;
}): BookingActivities {
  return {
    recordDueBookingReminders: () => deps.reminders.recordDueReminders(deps.batchSize),
  };
}
