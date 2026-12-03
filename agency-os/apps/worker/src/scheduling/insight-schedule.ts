import {
  ScheduleAlreadyRunning,
  ScheduleOverlapPolicy,
  type ScheduleClient,
} from '@temporalio/client';

export const INSIGHT_RECHECK_SCHEDULE_ID = 'insight-persona-recheck-weekly';

/**
 * Creates the weekly persona freshness re-check if it does not exist yet (ADR 0035 §4): every
 * Monday at 10:30 Bangkok, after the lesson re-check. Safe on every worker start; an existing
 * schedule (possibly paused) is left as it is.
 */
export async function ensureInsightSchedule(
  schedules: Pick<ScheduleClient, 'create'>,
  taskQueue: string,
): Promise<'created' | 'exists'> {
  try {
    await schedules.create({
      scheduleId: INSIGHT_RECHECK_SCHEDULE_ID,
      spec: {
        calendars: [
          { dayOfWeek: 'MONDAY', hour: 10, minute: 30, comment: 'every Monday at 10:30' },
        ],
        timezone: 'Asia/Bangkok',
      },
      action: {
        type: 'startWorkflow',
        workflowType: 'insightPersonaRecheck',
        workflowId: 'insight-persona-recheck',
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
