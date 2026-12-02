import { err, ok, type AppError, type Result } from '@agency-os/kernel';
import type { AccountId, ActorRef, BrandId, ContactId, DealId, OutreachDraftId } from './ids.js';
import type { ReviewState, ReviewStatus } from './review.js';
import { charLength, invalid, oneOf, optionalText } from './validation.js';

/**
 * Outreach drafts (ACTION_PLAN §6 W10: a message drafted for one organisation, approved by a
 * person before it is sent). The chat drafts them over MCP; the system stores, checks and
 * routes them for approval, and never sends anything itself.
 */

export const OUTREACH_CHANNELS = ['email', 'linkedin', 'phone_script'] as const;
export type OutreachChannel = (typeof OUTREACH_CHANNELS)[number];

export const MAX_SUBJECT_CHARS = 200;

/**
 * Body caps per channel: LinkedIn messages and InMail stop at 1,900 characters; an email or a
 * call script longer than 5,000 characters is not outreach any more.
 */
export const MAX_BODY_CHARS: Readonly<Record<OutreachChannel, number>> = {
  email: 5_000,
  linkedin: 1_900,
  phone_script: 5_000,
};

export type OutreachStatus = ReviewStatus;

export interface OutreachDraft extends ReviewState {
  readonly id: OutreachDraftId;
  readonly brandId: BrandId;
  readonly accountId: AccountId;
  readonly contactId: ContactId;
  readonly dealId: DealId | null;
  readonly channel: OutreachChannel;
  readonly subject: string | null;
  readonly body: string;
  readonly createdBy: ActorRef;
  readonly createdAt: Date;
}

export interface OutreachContentInput {
  readonly channel: string;
  readonly subject?: string | undefined;
  readonly body: string;
}

export interface OutreachContent {
  readonly channel: OutreachChannel;
  readonly subject: string | null;
  readonly body: string;
}

/**
 * Checks a draft's content: a known channel, a subject for email (optional elsewhere, at most
 * 200 characters) and a body within the channel's cap. Line breaks inside the body are kept.
 */
export function validateOutreachContent(
  input: OutreachContentInput,
): Result<OutreachContent, AppError> {
  if (!oneOf(OUTREACH_CHANNELS, input.channel)) {
    return err(invalid('outreach', 'channel', 'channel must be email, linkedin or phone_script'));
  }
  const channel = input.channel;
  const subject = optionalText('outreach', 'subject', input.subject, MAX_SUBJECT_CHARS);
  if (!subject.ok) return subject;
  if (channel === 'email' && subject.value === null) {
    return err(invalid('outreach', 'subject', 'an email needs a subject'));
  }
  const body = input.body.trim();
  const max = MAX_BODY_CHARS[channel];
  if (body === '' || charLength(body) > max) {
    return err(
      invalid('outreach', 'body', `body must be 1–${String(max)} characters for ${channel}`),
    );
  }
  return ok({ channel, subject: subject.value, body });
}
