import {
  ScheduleAlreadyRunning,
  ScheduleOverlapPolicy,
  type ScheduleClient,
} from '@temporalio/client';

export const BOOKING_REMINDER_SCHEDULE_ID = 'booking-reminders-every-5-minutes';

/**
 * Creates the booking reminder schedule if it does not exist yet (ADR 0032 §7): every 5 minutes,
 * so a reminder is recorded at most a few minutes after it falls due. Safe to call on every worker
 * start; an existing schedule, possibly paused by an operator, is left as it is. Overlapping runs
 * are skipped and a missed run is caught up once.
 */
export async function ensureBookingReminderSchedule(
  schedules: Pick<ScheduleClient, 'create'>,
  taskQueue: string,
): Promise<'created' | 'exists'> {
  try {
    await schedules.create({
      scheduleId: BOOKING_REMINDER_SCHEDULE_ID,
      spec: { intervals: [{ every: '5 minutes' }] },
      action: {
        type: 'startWorkflow',
        workflowType: 'bookingRemindersDue',
        workflowId: 'booking-reminders-due',
        taskQueue,
        args: [],
      },
      policies: { overlap: ScheduleOverlapPolicy.SKIP, catchupWindow: '10 minutes' },
    });
    return 'created';
  } catch (error) {
    if (error instanceof ScheduleAlreadyRunning) return 'exists';
    throw error;
  }
}
