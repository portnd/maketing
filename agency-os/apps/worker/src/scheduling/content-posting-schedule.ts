import {
  ScheduleAlreadyRunning,
  ScheduleOverlapPolicy,
  type ScheduleClient,
} from '@temporalio/client';

export const CONTENT_POSTING_SCHEDULE_ID = 'content-posting-every-5-minutes';

/**
 * Creates the posting schedule if it does not exist yet (ADR 0053 §4): every 5 minutes, so a post
 * goes out at most a few minutes after its time. Safe to call on every worker start; an existing
 * schedule, possibly paused by an operator, is left as it is. Overlapping runs are skipped: the
 * next one picks up whatever a long upload held back.
 */
export async function ensureContentPostingSchedule(
  schedules: Pick<ScheduleClient, 'create'>,
  taskQueue: string,
): Promise<'created' | 'exists'> {
  try {
    await schedules.create({
      scheduleId: CONTENT_POSTING_SCHEDULE_ID,
      spec: { intervals: [{ every: '5 minutes' }] },
      action: {
        type: 'startWorkflow',
        workflowType: 'contentPostingDue',
        workflowId: 'content-posting-due',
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
