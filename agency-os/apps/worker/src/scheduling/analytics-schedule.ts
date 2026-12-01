import {
  ScheduleAlreadyRunning,
  ScheduleOverlapPolicy,
  type ScheduleClient,
} from '@temporalio/client';

export const ANALYTICS_SCHEDULE_ID = 'analytics-sync-hourly';

/**
 * Creates the hourly analytics schedule if it does not exist yet (ADR 0028 §2). Safe to call on
 * every worker start; an existing schedule, possibly paused by an operator, is left as it is.
 * Overlapping runs are skipped, and a missed hour (worker or server down) is caught up once.
 */
export async function ensureAnalyticsSchedule(
  schedules: Pick<ScheduleClient, 'create'>,
  taskQueue: string,
): Promise<'created' | 'exists'> {
  try {
    await schedules.create({
      scheduleId: ANALYTICS_SCHEDULE_ID,
      spec: { intervals: [{ every: '1 hour' }] },
      action: {
        type: 'startWorkflow',
        workflowType: 'analyticsDueConnectionsSync',
        workflowId: 'analytics-sync-due',
        taskQueue,
        args: [],
      },
      policies: { overlap: ScheduleOverlapPolicy.SKIP, catchupWindow: '1 hour' },
    });
    return 'created';
  } catch (error) {
    if (error instanceof ScheduleAlreadyRunning) return 'exists';
    throw error;
  }
}
