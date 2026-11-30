import {
  AppError,
  err,
  ok,
  type Id,
  type JsonObject,
  type Result,
  type TenantId,
  type UserId,
} from '@agency-os/kernel';

export type ApprovalId = Id<'ApprovalId'>;

export const APPROVAL_STATUSES = [
  'pending',
  'approved',
  'rejected',
  'expired',
  'cancelled',
] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

export type RequesterType = 'user' | 'agent' | 'system';

export interface ApprovalDecisionRecord {
  readonly by: UserId;
  readonly at: Date;
  readonly note?: string;
}

/** A gate in front of an outward-facing agent action (publish, send, spend). */
export interface ApprovalRequest {
  readonly id: ApprovalId;
  readonly tenantId: TenantId;
  /** What is being approved, e.g. `content.publish`, `media.budget_change`. */
  readonly kind: string;
  readonly subject: { readonly type: string; readonly id: string };
  readonly status: ApprovalStatus;
  readonly requestedBy: { readonly type: RequesterType; readonly id: string };
  /** What the approver needs to see (preview, diff, amounts). No secrets. */
  readonly payload: JsonObject;
  readonly expiresAt?: Date;
  readonly decision?: ApprovalDecisionRecord;
  readonly createdAt: Date;
}

export interface OpenApprovalInput {
  readonly tenantId: TenantId;
  readonly kind: string;
  readonly subject: { readonly type: string; readonly id: string };
  readonly requestedBy: { readonly type: RequesterType; readonly id: string };
  readonly payload?: JsonObject;
  readonly expiresAt?: Date;
}

export type Decision = 'approve' | 'reject';

export const MAX_NOTE_LENGTH = 2_000;
export const MAX_PAYLOAD_BYTES = 16 * 1024;
export const MAX_KIND_LENGTH = 100;
// Linear-time: each segment starts after a literal '.', which no character class contains,
// so there is exactly one way to match any input. Input length is also capped before matching.
const KIND_FORMAT = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;
const REQUESTER_TYPES: readonly RequesterType[] = ['user', 'agent', 'system'];

function invalid(field: string, message: string): AppError {
  return new AppError('VALIDATION_FAILED', `Invalid approval request: ${message}`, {
    details: { field },
  });
}

function withinLength(value: string, max: number): boolean {
  return value.length >= 1 && value.length <= max;
}

export function openApprovalRequest(
  input: OpenApprovalInput,
  id: ApprovalId,
  now: Date,
): Result<ApprovalRequest, AppError> {
  // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- linear-time pattern, length capped first
  if (!withinLength(input.kind, MAX_KIND_LENGTH) || !KIND_FORMAT.test(input.kind)) {
    return err(invalid('kind', 'kind must be dotted lower snake case, e.g. content.publish'));
  }
  if (!withinLength(input.subject.type, 100) || !withinLength(input.subject.id, 200)) {
    return err(invalid('subject', 'subject type must be 1–100 and id 1–200 characters'));
  }
  if (
    !REQUESTER_TYPES.includes(input.requestedBy.type) ||
    !withinLength(input.requestedBy.id, 200)
  ) {
    return err(
      invalid('requestedBy', 'requester must be a user, agent or system with a 1–200 character id'),
    );
  }
  if (input.expiresAt !== undefined && !(input.expiresAt.getTime() > now.getTime())) {
    return err(invalid('expiresAt', 'expiry must be in the future'));
  }
  const payload = input.payload ?? {};
  if (Buffer.byteLength(JSON.stringify(payload), 'utf8') > MAX_PAYLOAD_BYTES) {
    return err(invalid('payload', `payload exceeds ${String(MAX_PAYLOAD_BYTES)} bytes`));
  }
  return ok({
    id,
    tenantId: input.tenantId,
    kind: input.kind,
    subject: input.subject,
    status: 'pending',
    requestedBy: input.requestedBy,
    payload,
    ...(input.expiresAt !== undefined && { expiresAt: input.expiresAt }),
    createdAt: now,
  });
}

/** A pending request past its expiry becomes `expired`; anything else is unchanged. */
export function expireIfDue(request: ApprovalRequest, now: Date): ApprovalRequest | undefined {
  if (request.status !== 'pending' || request.expiresAt === undefined) return undefined;
  return request.expiresAt.getTime() <= now.getTime()
    ? { ...request, status: 'expired' }
    : undefined;
}

export interface DecideCommand {
  readonly decision: Decision;
  readonly by: UserId;
  readonly note?: string;
}

/** Only a pending, unexpired request can be decided — exactly once. */
export function decideApproval(
  request: ApprovalRequest,
  command: DecideCommand,
  now: Date,
): Result<ApprovalRequest, AppError> {
  if (request.status !== 'pending') {
    return err(
      new AppError('CONFLICT', `Approval is already ${request.status}`, {
        details: { status: request.status },
      }),
    );
  }
  if (expireIfDue(request, now)) {
    return err(
      new AppError('CONFLICT', 'Approval has expired', { details: { status: 'expired' } }),
    );
  }
  const note = command.note?.trim();
  if (note !== undefined && note.length > MAX_NOTE_LENGTH) {
    return err(invalid('note', `note must be at most ${String(MAX_NOTE_LENGTH)} characters`));
  }
  return ok({
    ...request,
    status: command.decision === 'approve' ? 'approved' : 'rejected',
    decision: { by: command.by, at: now, ...(note !== undefined && note.length > 0 && { note }) },
  });
}
