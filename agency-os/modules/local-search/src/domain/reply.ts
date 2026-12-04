import { AppError, err, ok, type Result } from '@agency-os/kernel';
import type { ApprovalState } from './approval.js';
import type { ActorRef, BrandId, ReviewId, ReviewReplyId } from './ids.js';
import { checkReviewReply, type ReplyFinding } from './reply-check.js';
import { requiredText } from './validation.js';

/**
 * Owner replies to the brand's own reviews (ADR 0050, ACTION_PLAN §8.6): drafted in the brand's
 * voice (by the chat over MCP or a person), approved by a person, posted on Google by a person.
 */

/** Google's own cap on an owner reply. */
export const MAX_REPLY_CHARS = 4_096;

export const REPLY_STATUSES = [
  'draft',
  'pending_approval',
  'approved',
  'rejected',
  'posted',
] as const;
export type ReplyStatus = (typeof REPLY_STATUSES)[number];

export interface ReviewReply extends ApprovalState<'posted'> {
  readonly id: ReviewReplyId;
  readonly brandId: BrandId;
  readonly reviewId: ReviewId;
  readonly body: string;
  readonly status: ReplyStatus;
  readonly createdBy: ActorRef;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/**
 * A reply body that keeps the reply rules for a review of `rating` stars: 1–4,096 characters,
 * line breaks kept, and no finding from {@link checkReviewReply}. A refusal lists every broken
 * rule, so the writer can fix them all at once.
 */
export function validateReplyBody(
  body: string,
  rating: number,
  prohibitedClaims: readonly string[],
): Result<string, AppError> {
  const text = requiredText('reply', 'body', body, MAX_REPLY_CHARS, { multiline: true });
  if (!text.ok) return text;
  const findings: ReplyFinding[] = checkReviewReply({
    reply: text.value,
    rating,
    prohibitedClaims,
  });
  if (findings.length > 0) {
    return err(
      new AppError('VALIDATION_FAILED', 'Invalid reply: it breaks the reply rules', {
        details: {
          field: 'body',
          reason: 'reply_rules',
          rules: findings.map((finding) => finding.rule),
          // Phrases come from the reply or the brand's own lists; never review text.
          phrases: findings.flatMap((finding) =>
            finding.phrase === undefined ? [] : [finding.phrase],
          ),
        },
      }),
    );
  }
  return ok(text.value);
}
