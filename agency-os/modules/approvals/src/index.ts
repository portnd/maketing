export {
  createApprovalsService,
  type ApprovalPage,
  type ApprovalsService,
  type ApprovalsServiceDependencies,
  type DecideApprovalCommand,
  type ExpireApprovalCommand,
  type ListPendingQuery,
  type RequestApprovalCommand,
} from './application/approvals-service.js';
export type {
  ApprovalEffects,
  ApprovalScope,
  ApprovalStore,
  ApprovalsUnitOfWork,
  ApprovalTransaction,
  Page,
  PageCursor,
} from './application/ports.js';
export {
  APPROVAL_STATUSES,
  decideApproval,
  expireIfDue,
  MAX_NOTE_LENGTH,
  openApprovalRequest,
  type ApprovalDecisionRecord,
  type ApprovalId,
  type ApprovalRequest,
  type ApprovalStatus,
  type DecideCommand,
  type Decision,
  type OpenApprovalInput,
  type RequesterType,
} from './domain/approval-request.js';
export {
  createKyselyApprovalsUnitOfWork,
  createScopedApprovalsUnitOfWork,
} from './infrastructure/kysely-approvals.js';
