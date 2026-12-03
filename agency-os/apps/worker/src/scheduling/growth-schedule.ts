import {
  ScheduleAlreadyRunning,
  ScheduleOverlapPolicy,
  type ScheduleClient,
} from '@temporalio/client';

export const GROWTH_TREND_SCHEDULE_ID = 'growth-trend-scan-daily';
export const GROWTH_RECHECK_SCHEDULE_ID = 'growth-lesson-recheck-weekly';
export const CONTENT_EMBEDDING_SCHEDULE_ID = 'content-embedding-backfill-daily';

/**
 * Creates the Growth Content Loop's schedules if they do not exist yet (ADR 0040):
 * - the trend scan every day at 09:30 Bangkok, after the morning syncs and the anomaly scan;
 * - the lesson re-check every Monday at 10:00 Bangkok, when the last week is complete;
 * - the embedding back-fill of published items every day at 03:30 Bangkok (ADR 0043), for items
 *   published before retrieval existed or while no embedding key was configured.
 * Safe on every worker start; existing schedules (possibly paused) are left as they are.
 */
export async function ensureGrowthSchedules(
  schedules: Pick<ScheduleClient, 'create'>,
  taskQueue: string,
): Promise<{
  readonly trends: 'created' | 'exists';
  readonly lessons: 'created' | 'exists';
  readonly embeddings: 'created' | 'exists';
}> {
  const ensure = async (
    scheduleId: string,
    workflowId: string,
    workflowType: string,
    calendar: { hour: number; minute: number; dayOfWeek?: 'MONDAY'; comment: string },
  ): Promise<'created' | 'exists'> => {
    try {
      await schedules.create({
        scheduleId,
        spec: { calendars: [calendar], timezone: 'Asia/Bangkok' },
        action: {
          type: 'startWorkflow',
          workflowType,
          workflowId,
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
  };
  return {
    trends: await ensure(GROWTH_TREND_SCHEDULE_ID, 'growth-trend-scan', 'growthTrendScan', {
      hour: 9,
      minute: 30,
      comment: 'every day at 09:30',
    }),
    lessons: await ensure(
      GROWTH_RECHECK_SCHEDULE_ID,
      'growth-lesson-recheck',
      'growthLessonRecheck',
      {
        dayOfWeek: 'MONDAY',
        hour: 10,
        minute: 0,
        comment: 'every Monday at 10:00',
      },
    ),
    embeddings: await ensure(
      CONTENT_EMBEDDING_SCHEDULE_ID,
      'content-embedding-backfill',
      'contentEmbeddingBackfill',
      { hour: 3, minute: 30, comment: 'every day at 03:30' },
    ),
  };
}
