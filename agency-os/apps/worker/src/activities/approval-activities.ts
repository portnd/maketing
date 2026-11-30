import type { ApprovalsService, ApprovalStatus } from '@agency-os/approvals';
import { parseId } from '@agency-os/kernel';
import { ApplicationFailure } from '@temporalio/common';

export interface ExpireApprovalInput {
  readonly tenantId: string;
  readonly approvalId: string;
}

/**
 * Activities run outside the workflow sandbox and may do I/O. Errors that a
 * retry cannot fix are non-retryable; everything else is retried by Temporal
 * with the workflow's retry policy.
 */
export interface ApprovalActivities {
  expireApproval(input: ExpireApprovalInput): Promise<ApprovalStatus>;
}

export function createApprovalActivities(deps: {
  readonly approvals: ApprovalsService;
}): ApprovalActivities {
  return {
    async expireApproval(input: ExpireApprovalInput): Promise<ApprovalStatus> {
      const tenantId = parseId('TenantId', input.tenantId);
      const approvalId = parseId('ApprovalId', input.approvalId);
      if (!tenantId.ok || !approvalId.ok) {
        throw ApplicationFailure.nonRetryable('Invalid approval gate input', 'InvalidInput');
      }
      const result = await deps.approvals.expire({
        tenantId: tenantId.value,
        approvalId: approvalId.value,
      });
      if (result.ok) return result.value;
      if (result.error.code === 'NOT_FOUND') {
        throw ApplicationFailure.nonRetryable('Approval request not found', 'NotFound');
      }
      throw result.error;
    },
  };
}
