import type { ApprovalId, ApprovalRequest, ApprovalsService } from '@agency-os/approvals';
import { map } from '@agency-os/kernel';
import type { ApprovalsPort, ApprovalView } from '../ports.js';

export function toApprovalView(request: ApprovalRequest): ApprovalView {
  return {
    id: request.id,
    kind: request.kind,
    subject: request.subject,
    status: request.status,
    requestedBy: request.requestedBy,
    payload: request.payload,
    ...(request.expiresAt && { expiresAt: request.expiresAt.toISOString() }),
    ...(request.decision && {
      decision: {
        by: request.decision.by,
        at: request.decision.at.toISOString(),
        ...(request.decision.note !== undefined && { note: request.decision.note }),
      },
    }),
    createdAt: request.createdAt.toISOString(),
  };
}

/** Adapts the approvals module to the HTTP layer's port (ids from validated routes, ISO dates out). */
export function createApprovalsAdapter(service: ApprovalsService): ApprovalsPort {
  return {
    async listPending(scope, page) {
      const result = await service.listPending({
        tenantId: scope.tenantId,
        userId: scope.userId,
        hiddenKinds: page.hiddenKinds,
        page: {
          limit: page.limit,
          ...(page.after && {
            after: { createdAt: page.after.createdAt, id: page.after.id as ApprovalId },
          }),
        },
      });
      return { items: result.items.map(toApprovalView), ...(result.next && { next: result.next }) };
    },

    async decide(scope, command) {
      const result = await service.decide({
        tenantId: scope.tenantId,
        approvalId: command.approvalId as ApprovalId,
        decision: command.decision,
        decidedBy: scope.userId,
        ...(command.note !== undefined && { note: command.note }),
      });
      return map(result, toApprovalView);
    },
  };
}
