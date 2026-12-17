import type { AuditEventInput, RecordedAuditEvent } from '@agency-os/audit';
import type { AppError, Result, TenantId, UserId } from '@agency-os/kernel';
import type { OutboxEventId, OutboxEventInput } from '@agency-os/outbox';
import type { ApprovalId, ApprovalRequest, ApprovalStatus } from '../domain/approval-request.js';

export interface PageCursor {
  readonly createdAt: Date;
  readonly id: ApprovalId;
}

export interface Page {
  readonly limit: number;
  readonly after?: PageCursor;
}

/** Persistence for approval requests, always within one tenant-scoped transaction. */
export interface ApprovalStore {
  insert(request: ApprovalRequest): Promise<void>;
  /** Locks the row for the rest of the transaction (SELECT … FOR UPDATE). */
  findForUpdate(id: ApprovalId): Promise<ApprovalRequest | undefined>;
  update(request: ApprovalRequest): Promise<void>;
  /** Oldest first, keyset-paginated on (created_at, id). */
  listByStatus(
    status: ApprovalStatus,
    page: Page,
    hiddenKinds?: readonly string[],
  ): Promise<ApprovalRequest[]>;
}

/** Side effects that must commit atomically with the approval change. */
export interface ApprovalEffects {
  audit(event: Omit<AuditEventInput, 'tenantId'>): Promise<Result<RecordedAuditEvent, AppError>>;
  publish(event: Omit<OutboxEventInput, 'tenantId'>): Promise<Result<OutboxEventId, AppError>>;
}

export interface ApprovalTransaction {
  readonly approvals: ApprovalStore;
  readonly effects: ApprovalEffects;
}

export interface ApprovalScope {
  readonly tenantId: TenantId;
  readonly userId?: UserId;
}

/** Runs `work` in one database transaction under the tenant's RLS scope. */
export interface ApprovalsUnitOfWork {
  run<T>(scope: ApprovalScope, work: (tx: ApprovalTransaction) => Promise<T>): Promise<T>;
}
