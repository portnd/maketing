import { AppError, err, ok, type Result } from '@agency-os/kernel';
import type { ResolvedPlaybook, ReviewRequestTrigger } from '@agency-os/onboarding/contract';
import type { ApprovalState } from './approval.js';
import { looksPersonal } from './deidentify.js';
import type { ActorRef, BrandId, LocationId, ReviewRequestId } from './ids.js';
import { charLength, cleanText, invalid, oneOf } from './validation.js';

/**
 * Asking a customer for a Google review (ADR 0050, ACTION_PLAN §8.6): opened as a draft when the
 * work is really done (a completed booking, a won deal, by the brand's playbook) or by hand,
 * approved by a person and sent by a person. Google is strict about review spam, so each contact
 * is asked at most once per {@link FREQUENCY_CAP_DAYS}; a request inside the window is recorded as
 * `skipped` so the reason shows. Who is asked is a reference into the module that holds the
 * person (a booking customer, a pipeline account or contact) or an opaque external reference:
 * never a name, phone number or email.
 */

export const CONTACT_KINDS = [
  'booking_customer',
  'pipeline_account',
  'pipeline_contact',
  'external',
] as const;
export type ContactKind = (typeof CONTACT_KINDS)[number];

export const REQUEST_TRIGGERS = ['booking_completed', 'deal_won', 'manual'] as const;
export type RequestTrigger = (typeof REQUEST_TRIGGERS)[number];

export const REQUEST_CHANNELS = ['line', 'sms', 'email', 'in_person', 'other'] as const;
export type RequestChannel = (typeof REQUEST_CHANNELS)[number];

export const REQUEST_STATUSES = [
  'draft',
  'pending_approval',
  'approved',
  'rejected',
  'sent',
  'skipped',
] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export const SKIP_REASONS = ['frequency_cap'] as const;
export type SkipReason = (typeof SKIP_REASONS)[number];

/** One ask per contact in this many days, whatever triggered it. */
export const FREQUENCY_CAP_DAYS = 180;
export const MAX_REQUEST_MESSAGE_CHARS = 1_000;
export const MAX_EXTERNAL_REF_CHARS = 64;

export interface ContactRef {
  readonly kind: ContactKind;
  readonly ref: string;
}

export interface ReviewRequest extends ApprovalState<'sent', 'skipped'> {
  readonly id: ReviewRequestId;
  readonly brandId: BrandId;
  readonly locationId: LocationId | null;
  readonly contact: ContactRef;
  readonly trigger: RequestTrigger;
  /** The booking or deal that triggered it; null for a manual request. */
  readonly triggerRef: string | null;
  readonly channel: RequestChannel;
  readonly message: string | null;
  readonly status: RequestStatus;
  readonly skipReason: SkipReason | null;
  readonly createdBy: ActorRef;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const isExternalRefChar = (char: string): boolean =>
  (char >= 'a' && char <= 'z') ||
  (char >= 'A' && char <= 'Z') ||
  (char >= '0' && char <= '9') ||
  char === '_' ||
  char === '-';

/**
 * A contact reference: a lower-case UUID for a booking customer, pipeline account or contact, or
 * for `external` 1–64 letters, digits, `_` or `-` (an invoice or job number, never a phone).
 */
export function validateContact(input: {
  readonly kind: string;
  readonly ref: string;
}): Result<ContactRef, AppError> {
  if (!oneOf(CONTACT_KINDS, input.kind)) {
    return err(
      invalid('review request', 'contact.kind', `kind must be one of ${CONTACT_KINDS.join(', ')}`),
    );
  }
  const ref = input.ref.trim();
  if (input.kind !== 'external') {
    return UUID.test(ref)
      ? ok({ kind: input.kind, ref })
      : err(invalid('review request', 'contact.ref', 'ref must be the id of the record'));
  }
  const valid =
    ref.length >= 1 &&
    ref.length <= MAX_EXTERNAL_REF_CHARS &&
    Array.from(ref).every(isExternalRefChar) &&
    !looksPersonal(ref);
  return valid
    ? ok({ kind: 'external', ref })
    : err(
        invalid(
          'review request',
          'contact.ref',
          'an external ref is 1–64 letters, digits, _ or - and never a phone number',
        ),
      );
}

export const REQUEST_RULES = ['personal_data', 'incentive', 'review_gating'] as const;
export type RequestRule = (typeof REQUEST_RULES)[number];

/** Offering something for a review breaks Google's policy (and Thai consumer rules). */
export const INCENTIVE_PHRASES = [
  'ส่วนลด',
  'ของแถม',
  'ของรางวัล',
  'แลกรีวิว',
  'ฟรี',
  'คูปอง',
  'discount',
  'gift',
  'reward',
  'free ',
  'coupon',
  'voucher',
  'in exchange',
] as const;

/** Asking only happy customers, or for a given rating, is review gating (Google forbids it). */
export const GATING_PHRASES = [
  '5 ดาว',
  'ห้าดาว',
  'ถ้าพอใจ',
  'หากพอใจ',
  'ถ้าประทับใจ',
  'หากประทับใจ',
  '5 star',
  'five star',
  'if you were happy',
  'if you enjoyed',
  'if you loved',
  'only if',
] as const;

const firstIn = (text: string, phrases: readonly string[]): string | undefined => {
  const lower = text.toLowerCase();
  return phrases.find((phrase) => lower.includes(phrase));
};

/**
 * A request message that keeps Google's review policy: 1–1,000 characters, no personal data, no
 * incentive and no gating. A refusal lists every broken rule.
 */
export function validateRequestMessage(message: string): Result<string, AppError> {
  const text = cleanText(message);
  if (text === '' || charLength(text) > MAX_REQUEST_MESSAGE_CHARS) {
    return err(
      invalid(
        'review request',
        'message',
        `message must be 1–${String(MAX_REQUEST_MESSAGE_CHARS)} characters`,
      ),
    );
  }
  const rules: RequestRule[] = [];
  if (looksPersonal(text)) rules.push('personal_data');
  if (firstIn(text, INCENTIVE_PHRASES) !== undefined) rules.push('incentive');
  if (firstIn(text, GATING_PHRASES) !== undefined) rules.push('review_gating');
  if (rules.length > 0) {
    return err(
      new AppError('VALIDATION_FAILED', 'Invalid review request: it breaks the review policy', {
        details: { field: 'message', reason: 'request_rules', rules },
      }),
    );
  }
  return ok(text);
}

/**
 * The message a new request starts with: a thank-you and the listing's review link, in Thai. No
 * link yet (no listing with a review link recorded): null, and a person writes it.
 */
export function defaultRequestMessage(
  location: { readonly name: string; readonly reviewUrl: string | null } | null,
): string | null {
  if (location?.reviewUrl === undefined || location.reviewUrl === null) return null;
  return `ขอบคุณที่ใช้บริการ ${location.name} ค่ะ หากสะดวก รบกวนเล่าประสบการณ์ของคุณให้คนอื่น ๆ ได้รู้ที่ ${location.reviewUrl} ทุกความเห็นช่วยให้เราพัฒนาบริการได้ดีขึ้น`;
}

/**
 * Whether the contact was already asked inside the window: a request that is not skipped or
 * rejected, created less than {@link FREQUENCY_CAP_DAYS} days before `now`.
 */
export function isCapped(
  previous: readonly { readonly status: RequestStatus; readonly createdAt: Date }[],
  now: Date,
): boolean {
  const since = now.getTime() - FREQUENCY_CAP_DAYS * 86_400_000;
  return previous.some(
    (request) =>
      request.status !== 'skipped' &&
      request.status !== 'rejected' &&
      request.createdAt.getTime() > since,
  );
}

/** Whether the brand's playbook opens a request on this event (ADR 0049 registry). */
export function triggerApplies(
  playbook: Pick<ResolvedPlaybook, 'reviewRequestTriggers'>,
  trigger: ReviewRequestTrigger,
): boolean {
  return playbook.reviewRequestTriggers.includes(trigger);
}
