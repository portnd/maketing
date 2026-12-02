import { AppError, err, ok, type Result } from '@agency-os/kernel';
import { charLength, invalid } from './validation.js';

/**
 * The approval lifecycle shared by outreach drafts and proposals (ACTION_PLAN §4.4: every
 * outbound message needs a person's approval):
 *
 *   draft → pending_approval → approved → sent
 *                            ↘ rejected
 *
 * Submitting opens a request in the approvals module; a person with `pipeline.approve` decides
 * it; a person marks it sent after sending it themselves. Nothing is ever sent by the system.
 * A rejected item stays rejected as a record: the next attempt is a new draft.
 */

/** The approvals module's own cap on a decision note. */
export const MAX_DECISION_NOTE_CHARS = 2_000;

export const REVIEW_STATUSES = [
  'draft',
  'pending_approval',
  'approved',
  'rejected',
  'sent',
] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

export type Decision = 'approve' | 'reject';

export interface ReviewState<S extends string = ReviewStatus> {
  readonly status: S;
  /** The approvals module's request, once submitted. */
  readonly approvalId: string | null;
  readonly decidedBy: string | null;
  readonly decidedAt: Date | null;
  readonly decisionNote: string | null;
  readonly sentBy: string | null;
  readonly sentAt: Date | null;
  readonly updatedAt: Date;
}

/** What a lifecycle step changes; the caller spreads it over its own item. */
export type ReviewPatch = Partial<Omit<ReviewState, 'status' | 'updatedAt'>> & {
  readonly status: ReviewStatus;
  readonly updatedAt: Date;
};

function wrongStatus(action: string, status: string): AppError {
  return new AppError('CONFLICT', `Cannot ${action} an item that is ${status}`, {
    details: { status },
  });
}

/**
 * draft → pending_approval. Checked before the approval request is opened; the caller adds
 * the request's id to the patch once it has one.
 */
export function submitForApproval(
  item: Pick<ReviewState<string>, 'status'>,
  now: Date,
): Result<ReviewPatch, AppError> {
  if (item.status !== 'draft') return err(wrongStatus('submit', item.status));
  return ok({ status: 'pending_approval', updatedAt: now });
}

/** pending_approval → approved or rejected, once, by a person. */
export function recordDecision(
  item: Pick<ReviewState<string>, 'status'>,
  decision: {
    readonly decision: Decision;
    readonly by: string;
    readonly note?: string | undefined;
  },
  now: Date,
): Result<ReviewPatch, AppError> {
  if (item.status !== 'pending_approval') return err(wrongStatus('decide', item.status));
  const note = decision.note?.trim() ?? '';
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
    updatedAt: now,
  });
}

/** approved → sent: a person sent it outside the system and says so. */
export function markSent(
  item: Pick<ReviewState<string>, 'status'>,
  by: string,
  now: Date,
): Result<ReviewPatch, AppError> {
  if (item.status !== 'approved') return err(wrongStatus('mark as sent', item.status));
  return ok({ status: 'sent', sentBy: by, sentAt: now, updatedAt: now });
}
