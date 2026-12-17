import {
  AppError,
  err,
  expectOk,
  ok,
  type Clock,
  type IdGenerator,
  type Result,
  type TenantId,
  type UserId,
} from '@agency-os/kernel';
import {
  decideApproval,
  expireIfDue,
  openApprovalRequest,
  type ApprovalId,
  type ApprovalRequest,
  type ApprovalStatus,
  type Decision,
  type OpenApprovalInput,
} from '../domain/approval-request.js';
import type { ApprovalTransaction, ApprovalsUnitOfWork, Page, PageCursor } from './ports.js';

export interface ApprovalsServiceDependencies {
  readonly uow: ApprovalsUnitOfWork;
  readonly ids: IdGenerator;
  readonly clock: Clock;
  /**
   * Kinds whose requests are decided only through the module that owns them (the pipeline's
   * outreach and proposals, ADR 0036; content review, ADR 0037), because that module checks its
   * own permission and updates its own record in the same transaction (a service bound to it
   * with `createScopedApprovalsUnitOfWork`). A plain decision on one is refused, so the
   * module's state can never disagree with its approval.
   */
  readonly moduleDecidedKinds?: readonly string[];
}

/**
 * Opening a gate. A module whose own record references the request before it exists (content
 * review: the item moves to `in_review` pointing at its approval, ADR 0037) chooses the `id`
 * itself; everyone else lets the service generate it.
 */
export interface RequestApprovalCommand extends OpenApprovalInput {
  readonly id?: ApprovalId;
}

export interface DecideApprovalCommand {
  readonly tenantId: TenantId;
  readonly approvalId: ApprovalId;
  readonly decision: Decision;
  readonly decidedBy: UserId;
  readonly note?: string;
  /**
   * The kind the caller expects. A module deciding its own requests passes it: a request of
   * another kind is then NOT_FOUND, and only with it can a module-decided kind be decided.
   */
  readonly kind?: string;
}

export interface ListPendingQuery {
  readonly tenantId: TenantId;
  readonly userId: UserId;
  readonly page: Page;
  /** Kinds this reader may not see, not even that one waits. */
  readonly hiddenKinds?: readonly string[] | undefined;
}

export interface ExpireApprovalCommand {
  readonly tenantId: TenantId;
  readonly approvalId: ApprovalId;
}

export interface ApprovalPage {
  readonly items: readonly ApprovalRequest[];
  /** Present when another page may exist. */
  readonly next?: PageCursor;
}

export interface ApprovalsService {
  /** Opens a gate; called by engines/agents before an outward-facing action. */
  request(input: RequestApprovalCommand): Promise<Result<ApprovalRequest, AppError>>;
  /** A human approves or rejects. Exactly once; expired requests cannot be decided. */
  decide(command: DecideApprovalCommand): Promise<Result<ApprovalRequest, AppError>>;
  listPending(query: ListPendingQuery): Promise<ApprovalPage>;
  /**
   * Called by the approval-gate workflow when its deadline passes. Idempotent:
   * expires a pending, overdue request and otherwise reports the current status.
   */
  expire(command: ExpireApprovalCommand): Promise<Result<ApprovalStatus, AppError>>;
}

/** Audit metadata describes *what* was decided — never the free-text note (may hold personal data). */
function auditMetadata(request: ApprovalRequest) {
  return { kind: request.kind, subjectType: request.subject.type, subjectId: request.subject.id };
}

const target = (request: ApprovalRequest) => ({ type: 'approval_request', id: request.id });

export function createApprovalsService(deps: ApprovalsServiceDependencies): ApprovalsService {
  const moduleDecided = new Set(deps.moduleDecidedKinds ?? []);
  async function markExpired(
    tx: ApprovalTransaction,
    expired: ApprovalRequest,
    now: Date,
  ): Promise<void> {
    await tx.approvals.update(expired);
    expectOk(
      await tx.effects.audit({
        occurredAt: now,
        actor: { type: 'system', id: 'approvals' },
        action: 'approval.expired',
        target: target(expired),
        metadata: auditMetadata(expired),
      }),
    );
    expectOk(
      await tx.effects.publish({
        aggregateType: 'approval',
        aggregateId: expired.id,
        eventType: 'approval.expired',
        payload: { approvalId: expired.id, kind: expired.kind },
        occurredAt: now,
      }),
    );
  }

  return {
    request: (input) =>
      deps.uow.run({ tenantId: input.tenantId }, async (tx) => {
        const now = deps.clock.now();
        const { id = deps.ids.next<'ApprovalId'>(), ...open } = input;
        const opened = openApprovalRequest(open, id, now);
        if (!opened.ok) return opened;
        const request = opened.value;

        await tx.approvals.insert(request);
        expectOk(
          await tx.effects.audit({
            occurredAt: now,
            actor: request.requestedBy,
            action: 'approval.requested',
            target: target(request),
            metadata: auditMetadata(request),
          }),
        );
        expectOk(
          await tx.effects.publish({
            aggregateType: 'approval',
            aggregateId: request.id,
            eventType: 'approval.requested',
            payload: {
              approvalId: request.id,
              kind: request.kind,
              expiresAt: request.expiresAt?.toISOString() ?? null,
            },
            occurredAt: now,
          }),
        );
        return ok(request);
      }),

    decide: (command) =>
      deps.uow.run({ tenantId: command.tenantId, userId: command.decidedBy }, async (tx) => {
        const current = await tx.approvals.findForUpdate(command.approvalId);
        if (!current || (command.kind !== undefined && command.kind !== current.kind)) {
          return err(new AppError('NOT_FOUND', 'Approval request not found'));
        }
        if (command.kind === undefined && moduleDecided.has(current.kind)) {
          return err(
            new AppError('CONFLICT', 'This approval is decided in the module that owns it', {
              details: { reason: 'decided_in_module', kind: current.kind },
            }),
          );
        }
        const now = deps.clock.now();

        const expired = expireIfDue(current, now);
        if (expired) {
          // Persist the expiry (the transaction still commits), then refuse the decision.
          await markExpired(tx, expired, now);
          return err(
            new AppError('CONFLICT', 'Approval has expired', { details: { status: 'expired' } }),
          );
        }

        const decided = decideApproval(
          current,
          {
            decision: command.decision,
            by: command.decidedBy,
            ...(command.note !== undefined && { note: command.note }),
          },
          now,
        );
        if (!decided.ok) return decided;

        await tx.approvals.update(decided.value);
        expectOk(
          await tx.effects.audit({
            occurredAt: now,
            actor: { type: 'user', id: command.decidedBy },
            action: command.decision === 'approve' ? 'approval.approved' : 'approval.rejected',
            target: target(decided.value),
            metadata: auditMetadata(decided.value),
          }),
        );
        expectOk(
          await tx.effects.publish({
            aggregateType: 'approval',
            aggregateId: decided.value.id,
            eventType: 'approval.decided',
            payload: {
              approvalId: decided.value.id,
              kind: decided.value.kind,
              subject: decided.value.subject,
              decision: command.decision,
              decidedBy: command.decidedBy,
            },
            occurredAt: now,
          }),
        );
        return ok(decided.value);
      }),

    expire: (command) =>
      deps.uow.run({ tenantId: command.tenantId }, async (tx) => {
        const current = await tx.approvals.findForUpdate(command.approvalId);
        if (!current) {
          return err(new AppError('NOT_FOUND', 'Approval request not found'));
        }
        const now = deps.clock.now();
        const expired = expireIfDue(current, now);
        if (!expired) return ok(current.status);
        await markExpired(tx, expired, now);
        return ok(expired.status);
      }),

    listPending: (query) =>
      deps.uow.run({ tenantId: query.tenantId, userId: query.userId }, async (tx) => {
        const items = await tx.approvals.listByStatus('pending', query.page, query.hiddenKinds);
        const last = items.at(-1);
        return items.length === query.page.limit && last !== undefined
          ? { items, next: { createdAt: last.createdAt, id: last.id } }
          : { items };
      }),
  };
}
