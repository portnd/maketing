// Temporal workflow code: runs in a deterministic sandbox. Import only from '@temporalio/workflow',
// '@temporalio/common' and types.
import { WorkflowExecutionAlreadyStartedError } from '@temporalio/common';
import { ParentClosePolicy, proxyActivities, startChild, workflowInfo } from '@temporalio/workflow';
import type {
  AnalyticsActivities,
  AnalyticsConnectionInput,
} from '../activities/analytics-activities.js';

/** One sync per connection at a time: the id is the lock. */
export function analyticsSyncWorkflowId(connectionId: string): string {
  return `analytics-sync-${connectionId}`;
}

const { planAnalyticsSync, syncAnalyticsWindow } = proxyActivities<AnalyticsActivities>({
  // A window is a few API pages and one transaction.
  startToCloseTimeout: '10 minutes',
  retry: {
    initialInterval: '30 seconds',
    backoffCoefficient: 2,
    maximumInterval: '30 minutes',
    maximumAttempts: 8,
  },
});

const { listDueAnalyticsConnections } = proxyActivities<AnalyticsActivities>({
  startToCloseTimeout: '1 minute',
  retry: { initialInterval: '5 seconds', maximumInterval: '1 minute', maximumAttempts: 5 },
});

export interface AnalyticsSyncOutcome {
  readonly windows: number;
  readonly rows: number;
}

/**
 * Syncs one connection (ADR 0028 §2): plans the date windows, then syncs them oldest first, so
 * `synced_through` only ever moves forward over committed windows and a failure resumes where it
 * stopped on the next run.
 */
export async function analyticsConnectionSync(
  input: AnalyticsConnectionInput,
): Promise<AnalyticsSyncOutcome> {
  const windows = await planAnalyticsSync(input);
  const { workflowId } = workflowInfo();
  let rows = 0;
  for (const window of windows) {
    const result = await syncAnalyticsWindow({ ...input, window, workflowId });
    if (result.skipped) break;
    rows += result.rowsWritten;
  }
  return { windows: windows.length, rows };
}

export interface DueSyncOutcome {
  readonly started: number;
  readonly alreadyRunning: number;
}

/**
 * Started by the hourly schedule: one child sync per due connection. A connection still syncing
 * from an earlier run is left alone. Children outlive this workflow (ABANDON), so one slow
 * connection never holds up the rest.
 */
export async function analyticsDueConnectionsSync(): Promise<DueSyncOutcome> {
  const due = await listDueAnalyticsConnections();
  let started = 0;
  let alreadyRunning = 0;
  for (const connection of due) {
    try {
      await startChild(analyticsConnectionSync, {
        workflowId: analyticsSyncWorkflowId(connection.connectionId),
        args: [connection],
        parentClosePolicy: ParentClosePolicy.ABANDON,
      });
      started += 1;
    } catch (error) {
      if (!(error instanceof WorkflowExecutionAlreadyStartedError)) throw error;
      alreadyRunning += 1;
    }
  }
  return { started, alreadyRunning };
}
