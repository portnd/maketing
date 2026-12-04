import type { BookingId, BookingService } from '@agency-os/booking';
import { parseId, type AppError, type Id, type Result, type TenantId } from '@agency-os/kernel';
import type {
  ApprovalGateway,
  ContentIdeas,
  LocalSearchService,
  ResearchSource,
  TriggerInput,
  TriggerOutcome,
} from '@agency-os/local-search';
import { ApplicationFailure } from '@temporalio/common';

/** A completed booking (`booking.completed`), as the outbox announced it. */
export interface BookingCompletedInput {
  readonly tenantId: string;
  readonly brandId: string;
  readonly bookingId: string;
}

/** A deal moved to won (`pipeline.deal_stage_changed` with `to: won`). */
export interface DealWonInput {
  readonly tenantId: string;
  readonly brandId: string;
  readonly dealId: string;
  readonly accountId: string;
}

/**
 * What the trigger ended as: the request's outcome, or why nothing was opened (`booking_missing`:
 * the booking is gone or not completed; `no_customer`: nobody to ask).
 */
export type ReviewRequestTriggerResult =
  TriggerOutcome['outcome'] | 'booking_missing' | 'no_customer';

export interface LocalSearchActivities {
  openReviewRequestForBooking(input: BookingCompletedInput): Promise<ReviewRequestTriggerResult>;
  openReviewRequestForDeal(input: DealWonInput): Promise<ReviewRequestTriggerResult>;
}

/**
 * The Local Search ports the trigger never touches in the worker: the brand research and the
 * Content Engine (area pages) and approvals (a person submits in the API). Reaching one here is
 * a bug, so each throws instead of acting.
 */
export function triggerOnlyPorts(): {
  readonly research: ResearchSource;
  readonly content: ContentIdeas;
  readonly approvalsIn: () => ApprovalGateway;
} {
  const unavailable = (what: string) => () =>
    Promise.reject(new Error(`${what} is not available to the review request trigger`));
  return {
    research: { keywordQueries: unavailable('Research'), geo: unavailable('Research') },
    content: { createIdea: unavailable('The Content Engine') },
    approvalsIn: () => ({ open: unavailable('Approvals'), decide: unavailable('Approvals') }),
  };
}

/** Database and transient outages: a later attempt can succeed (Temporal backs off). */
const RETRYABLE: readonly AppError['code'][] = [
  'DEPENDENCY_UNAVAILABLE',
  'RATE_LIMITED',
  'INTERNAL',
];

/** Only the error code travels into Temporal's history, never a message or an id. */
function failure(error: AppError): ApplicationFailure {
  return RETRYABLE.includes(error.code)
    ? ApplicationFailure.retryable('Review request trigger failed for now', error.code)
    : ApplicationFailure.nonRetryable('Review request trigger failed', error.code);
}

function settle(result: Result<TriggerOutcome, AppError>): ReviewRequestTriggerResult {
  if (result.ok) return result.value.outcome;
  throw failure(result.error);
}

function parsed<B extends string>(kind: B, value: string): Id<B> {
  const id = parseId(kind, value);
  if (!id.ok) {
    throw ApplicationFailure.nonRetryable(
      'Invalid review request trigger input',
      'VALIDATION_FAILED',
    );
  }
  return id.value;
}

/**
 * Review requests opened by finished work (ADR 0050): a completed booking asks its customer, a
 * won deal asks its account, when the brand's playbook says so. The service decides whether the
 * playbook applies and keeps the frequency cap; it opens a draft only. Nothing is sent: a person
 * approves the message and sends it. Idempotent per booking or deal (the outbox delivers at least
 * once), so Temporal may retry freely.
 */
export function createLocalSearchActivities(deps: {
  readonly localSearch: Pick<LocalSearchService, 'openTriggeredRequest'>;
  readonly bookings: Pick<BookingService, 'getBooking'>;
}): LocalSearchActivities {
  const trigger = async (input: TriggerInput) =>
    settle(await deps.localSearch.openTriggeredRequest(input));
  return {
    async openReviewRequestForBooking(input) {
      const tenantId: TenantId = parsed('TenantId', input.tenantId);
      const brandId = parsed('BrandId', input.brandId);
      const bookingId: BookingId = parsed('BookingId', input.bookingId);
      const booking = await deps.bookings.getBooking({ tenantId, brandId }, bookingId);
      if (!booking.ok) {
        if (booking.error.code === 'NOT_FOUND') return 'booking_missing';
        throw failure(booking.error);
      }
      // The event says completed; a booking read back in another state is not asked about.
      if (booking.value.status !== 'completed') return 'booking_missing';
      if (booking.value.customerId === null) return 'no_customer';
      return trigger({
        tenantId,
        brandId,
        trigger: 'booking_completed',
        triggerRef: bookingId,
        contact: { kind: 'booking_customer', ref: booking.value.customerId },
      });
    },

    async openReviewRequestForDeal(input) {
      const tenantId: TenantId = parsed('TenantId', input.tenantId);
      const brandId = parsed('BrandId', input.brandId);
      return trigger({
        tenantId,
        brandId,
        trigger: 'deal_won',
        triggerRef: parsed('DealId', input.dealId),
        contact: { kind: 'pipeline_account', ref: parsed('AccountId', input.accountId) },
      });
    },
  };
}
