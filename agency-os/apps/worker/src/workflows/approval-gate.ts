// Temporal workflow code: runs in a deterministic sandbox. Import only from
// '@temporalio/workflow' and types; Date.now() here is replay-safe workflow time.
import {
  condition,
  defineQuery,
  defineSignal,
  proxyActivities,
  setHandler,
} from '@temporalio/workflow';
import type { ApprovalActivities } from '../activities/approval-activities.js';

export interface ApprovalGateInput {
  readonly tenantId: string;
  readonly approvalId: string;
  /** ISO 8601; `null` means the gate waits indefinitely for a decision. */
  readonly expiresAt: string | null;
}

export interface ApprovalDecided {
  readonly decision: 'approve' | 'reject';
  readonly decidedBy: string;
}

export type ApprovalGateStatus = 'pending' | 'approved' | 'rejected' | 'expired';

export interface ApprovalGateOutcome {
  readonly status: Exclude<ApprovalGateStatus, 'pending'>;
  readonly decidedBy?: string;
}

export const approvalDecidedSignal = defineSignal<[ApprovalDecided]>('approval_decided');
export const approvalStatusQuery = defineQuery<ApprovalGateStatus>('approval_status');

const { expireApproval } = proxyActivities<ApprovalActivities>({
  startToCloseTimeout: '30 seconds',
  retry: {
    initialInterval: '1 second',
    backoffCoefficient: 2,
    maximumInterval: '1 minute',
    maximumAttempts: 10,
  },
});

/**
 * Holds an agent's outward-facing action until a human decides (autonomy L1/L2).
 * The first decision signal wins. When the deadline passes, the database — the
 * single source of truth — is asked to expire the request; if a decision landed
 * just before the deadline, that decision is reported instead.
 */
export async function approvalGate(input: ApprovalGateInput): Promise<ApprovalGateOutcome> {
  let outcome: ApprovalGateOutcome | undefined;

  setHandler(approvalDecidedSignal, (signal) => {
    outcome ??= {
      status: signal.decision === 'approve' ? 'approved' : 'rejected',
      decidedBy: signal.decidedBy,
    };
  });
  setHandler(approvalStatusQuery, () => outcome?.status ?? 'pending');

  if (input.expiresAt === null) {
    await condition(() => outcome !== undefined);
  } else {
    const remainingMs = Math.max(0, Date.parse(input.expiresAt) - Date.now());
    await condition(() => outcome !== undefined, remainingMs);
  }
  if (outcome) return outcome;

  const status = await expireApproval({ tenantId: input.tenantId, approvalId: input.approvalId });
  return status === 'approved' || status === 'rejected' ? { status } : { status: 'expired' };
}
