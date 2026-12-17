import { appendAuditEvent } from '@agency-os/audit';
import {
  withAccessScope,
  type CoreApprovalRequests,
  type Database,
  type ScopedTransaction,
} from '@agency-os/db';
import type { IdGenerator, JsonObject, TenantId, UserId } from '@agency-os/kernel';
import { enqueueOutboxEvent } from '@agency-os/outbox';
import type { Selectable } from 'kysely';
import type {
  ApprovalScope,
  ApprovalStore,
  ApprovalsUnitOfWork,
  ApprovalTransaction,
  Page,
} from '../application/ports.js';
import {
  APPROVAL_STATUSES,
  type ApprovalId,
  type ApprovalRequest,
  type ApprovalStatus,
  type RequesterType,
} from '../domain/approval-request.js';

type Row = Selectable<CoreApprovalRequests>;

const REQUESTER_TYPES: readonly RequesterType[] = ['user', 'agent', 'system'];

function narrow<T extends string>(allowed: readonly T[], value: string, what: string): T {
  if (!(allowed as readonly string[]).includes(value)) {
    throw new Error(`Unexpected ${what} value from database`);
  }
  return value as T;
}

export function toApprovalRequest(row: Row): ApprovalRequest {
  const decision =
    row.decided_by !== null && row.decided_at !== null
      ? {
          by: row.decided_by as UserId,
          at: row.decided_at,
          ...(row.decision_note !== null && { note: row.decision_note }),
        }
      : undefined;
  return {
    id: row.id as ApprovalId,
    tenantId: row.tenant_id as TenantId,
    kind: row.kind,
    subject: { type: row.subject_type, id: row.subject_id },
    status: narrow<ApprovalStatus>(APPROVAL_STATUSES, row.status, 'approval status'),
    requestedBy: {
      type: narrow(REQUESTER_TYPES, row.requested_by_type, 'requester type'),
      id: row.requested_by_id,
    },
    payload: row.payload as JsonObject,
    ...(row.expires_at !== null && { expiresAt: row.expires_at }),
    ...(decision && { decision }),
    createdAt: row.created_at,
  };
}

function store(trx: ScopedTransaction): ApprovalStore {
  return {
    async insert(request) {
      await trx
        .insertInto('core.approval_requests')
        .values({
          id: request.id,
          tenant_id: request.tenantId,
          kind: request.kind,
          subject_type: request.subject.type,
          subject_id: request.subject.id,
          status: request.status,
          requested_by_type: request.requestedBy.type,
          requested_by_id: request.requestedBy.id,
          payload: JSON.stringify(request.payload),
          expires_at: request.expiresAt ?? null,
          created_at: request.createdAt,
          updated_at: request.createdAt,
        })
        .execute();
    },

    async findForUpdate(id) {
      const row = await trx
        .selectFrom('core.approval_requests')
        .selectAll()
        .where('id', '=', id)
        .forUpdate()
        .executeTakeFirst();
      return row ? toApprovalRequest(row) : undefined;
    },

    async update(request) {
      await trx
        .updateTable('core.approval_requests')
        .set({
          status: request.status,
          decided_by: request.decision?.by ?? null,
          decided_at: request.decision?.at ?? null,
          decision_note: request.decision?.note ?? null,
        })
        .where('id', '=', request.id)
        .execute();
    },

    async listByStatus(status, page: Page, hiddenKinds = []) {
      let query = trx
        .selectFrom('core.approval_requests')
        .selectAll()
        .where('status', '=', status)
        .orderBy('created_at')
        .orderBy('id')
        .limit(page.limit);
      if (hiddenKinds.length > 0) query = query.where('kind', 'not in', [...hiddenKinds]);
      if (page.after) {
        const { createdAt, id } = page.after;
        query = query.where((eb) =>
          eb.or([
            eb('created_at', '>', createdAt),
            eb.and([eb('created_at', '=', createdAt), eb('id', '>', id)]),
          ]),
        );
      }
      return (await query.execute()).map(toApprovalRequest);
    },
  };
}

function transaction(
  trx: ScopedTransaction,
  tenantId: TenantId,
  ids: IdGenerator,
): ApprovalTransaction {
  return {
    approvals: store(trx),
    effects: {
      audit: (event) => appendAuditEvent(trx, { ...event, tenantId }, ids),
      publish: (event) => enqueueOutboxEvent(trx, { ...event, tenantId }, ids),
    },
  };
}

/**
 * A unit of work inside a transaction another module already opened (with `withAccessScope`
 * for `bound`), so that module's record, the approval row, the audit events and the outbox
 * events commit or roll back together. Asking for another tenant or user than the transaction
 * was opened for is a wiring bug and throws.
 */
export function createScopedApprovalsUnitOfWork(
  trx: ScopedTransaction,
  bound: ApprovalScope,
  ids: IdGenerator,
): ApprovalsUnitOfWork {
  return {
    run: (scope, work) => {
      if (
        scope.tenantId !== bound.tenantId ||
        (scope.userId !== undefined && scope.userId !== bound.userId)
      ) {
        throw new Error('Approvals scope differs from the enclosing transaction');
      }
      return work(transaction(trx, bound.tenantId, ids));
    },
  };
}

/** One transaction per unit of work: approval row, audit event and outbox event commit together. */
export function createKyselyApprovalsUnitOfWork(
  db: Database,
  ids: IdGenerator,
): ApprovalsUnitOfWork {
  return {
    run: (scope, work) =>
      withAccessScope(db, scope, (trx) => work(transaction(trx, scope.tenantId, ids))),
  };
}
