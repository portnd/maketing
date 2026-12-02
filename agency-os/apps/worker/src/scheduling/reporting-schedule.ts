import {
  ScheduleAlreadyRunning,
  ScheduleOverlapPolicy,
  type ScheduleClient,
} from '@temporalio/client';

export const REPORTING_SCHEDULE_ID = 'reporting-anomaly-scan-daily';

/**
 * Creates the daily anomaly scan schedule if it does not exist yet (ADR 0032 §5): 09:00 in
 * Bangkok, two hours after GA4 and Meta settle a day (midnight UTC is 07:00 in Bangkok), so the
 * hourly syncs have picked it up. Safe to call on every worker start; an existing schedule,
 * possibly paused by an operator, is left as it is. A run missed while the worker was down is
 * caught up within a day.
 */
export async function ensureReportingSchedule(
  schedules: Pick<ScheduleClient, 'create'>,
  taskQueue: string,
): Promise<'created' | 'exists'> {
  try {
    await schedules.create({
      scheduleId: REPORTING_SCHEDULE_ID,
      spec: {
        calendars: [{ hour: 9, minute: 0, comment: 'every day at 09:00' }],
        timezone: 'Asia/Bangkok',
      },
      action: {
        type: 'startWorkflow',
        workflowType: 'reportingAnomalyScan',
        workflowId: 'reporting-anomaly-scan',
        taskQueue,
        args: [],
      },
      policies: { overlap: ScheduleOverlapPolicy.SKIP, catchupWindow: '1 day' },
    });
    return 'created';
  } catch (error) {
    if (error instanceof ScheduleAlreadyRunning) return 'exists';
    throw error;
  }
}
