// Temporal workflow code: runs in a deterministic sandbox. Import only from '@temporalio/workflow',
// '@temporalio/common' and types.
import type { ReminderRun } from '@agency-os/booking';
import { proxyActivities } from '@temporalio/workflow';
import type { BookingActivities } from '../activities/booking-activities.js';

const { recordDueBookingReminders } = proxyActivities<BookingActivities>({
  // One scan and one short transaction per due session.
  startToCloseTimeout: '2 minutes',
  retry: { initialInterval: '10 seconds', maximumInterval: '2 minutes', maximumAttempts: 5 },
});

/**
 * Started by the reminder schedule every few minutes: records the booking reminders that are due
 * (24 hours and 2 hours before confirmed sessions). Idempotent: a reminder is recorded once per
 * booking time, so overlapping or repeated runs add nothing.
 */
export async function bookingRemindersDue(): Promise<ReminderRun> {
  return recordDueBookingReminders();
}
