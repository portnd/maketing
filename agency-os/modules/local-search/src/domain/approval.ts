import { err, ok, type AppError, type Result } from '@agency-os/kernel';
import { charLength, cleanText, conflict, invalid } from './validation.js';

/**
 * The approval lifecycle shared by review replies and review requests (ACTION_PLAN §4.4: every
 * public reply and outbound message needs a person's approval):
 *
 *   draft → pending_approval → approved → done (a reply `posted`, a request `sent`)
 *                            ↘ rejected
 *
 * Submitting opens a request in the approvals module; a person with `local_search.approve`
 * decides it; a person marks it done after posting or sending it themselves. Nothing is ever
 * posted or sent by the system. A rejected item stays as the record; the next try is a new draft.
 */

export const APPROVAL_KINDS = {
  reply: 'local_search.review_reply',
  request: 'local_search.review_request',
} as const;
export type LocalSearchApprovalKind = (typeof APPROVAL_KINDS)[keyof typeof APPROVAL_KINDS];

/** The approvals module's own cap on a decision note. */
export const MAX_DECISION_NOTE_CHARS = 2_000;

export type Decision = 'approve' | 'reject';

export interface ApprovalState<Done extends string, Extra extends string = never> {
  readonly status: 'draft' | 'pending_approval' | 'approved' | 'rejected' | Done | Extra;
  readonly approvalId: string | null;
  readonly decidedBy: string | null;
  readonly decidedAt: Date | null;
  readonly decisionNote: string | null;
  readonly doneBy: string | null;
  readonly doneAt: Date | null;
}

export type ApprovalPatch<Done extends string> = Partial<ApprovalState<Done>> & {
  readonly status: ApprovalState<Done>['status'];
};

function wrongStatus(action: string, status: string): AppError {
  return conflict(`Cannot ${action} an item that is ${status}`, { status });
}

/** Only a draft's words may change; anything submitted is the record a person decided on. */
export function ensureEditable(item: { readonly status: string }): Result<void, AppError> {
  return item.status === 'draft' ? ok(undefined) : err(wrongStatus('edit', item.status));
}

/** draft → pending_approval; the caller adds the approval request's id once it has one. */
export function submit<Done extends string>(item: {
  readonly status: string;
}): Result<ApprovalPatch<Done>, AppError> {
  return item.status === 'draft'
    ? ok({ status: 'pending_approval' })
    : err(wrongStatus('submit', item.status));
}

/** pending_approval → approved or rejected, once, by a person. */
export function decide<Done extends string>(
  item: { readonly status: string },
  decision: {
    readonly decision: Decision;
    readonly by: string;
    readonly note?: string | undefined;
  },
  now: Date,
): Result<ApprovalPatch<Done>, AppError> {
  if (item.status !== 'pending_approval') return err(wrongStatus('decide', item.status));
  const note = cleanText(decision.note ?? '');
  if (charLength(note) > MAX_DECISION_NOTE_CHARS) {
    return err(
      invalid(
        'decision',
        'note',
        `note must be at most ${String(MAX_DECISION_NOTE_CHARS)} characters`,
      ),
    );
  }
  return ok({
    status: decision.decision === 'approve' ? 'approved' : 'rejected',
    decidedBy: decision.by,
    decidedAt: now,
    decisionNote: note === '' ? null : note,
  });
}

/** approved → done: a person posted or sent it outside the system and says so. */
export function markDone<Done extends string>(
  item: { readonly status: string },
  done: Done,
  by: string,
  now: Date,
): Result<ApprovalPatch<Done>, AppError> {
  return item.status === 'approved'
    ? ok({ status: done, doneBy: by, doneAt: now })
    : err(wrongStatus(`mark as ${done}`, item.status));
}
