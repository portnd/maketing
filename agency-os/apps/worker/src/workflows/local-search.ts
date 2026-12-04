// Temporal workflow code: runs in a deterministic sandbox. Import only from
// '@temporalio/workflow', '@temporalio/common' and types.
import { proxyActivities } from '@temporalio/workflow';
import type {
  BookingCompletedInput,
  DealWonInput,
  LocalSearchActivities,
  ReviewRequestTriggerResult,
} from '../activities/local-search-activities.js';

const { openReviewRequestForBooking, openReviewRequestForDeal } =
  proxyActivities<LocalSearchActivities>({
    // Two short reads and one insert in the tenant's scope.
    startToCloseTimeout: '30 seconds',
    retry: {
      initialInterval: '5 seconds',
      backoffCoefficient: 2,
      maximumInterval: '10 minutes',
      maximumAttempts: 10,
    },
  });

/**
 * A completed booking opens a review request draft when the brand's playbook asks after bookings
 * (ADR 0050). Idempotent per booking; nothing is sent.
 */
export async function reviewRequestForBooking(
  input: BookingCompletedInput,
): Promise<ReviewRequestTriggerResult> {
  return openReviewRequestForBooking(input);
}

/**
 * A won deal opens a review request draft when the brand's playbook asks after won deals
 * (quote_project, b2b_sales; ADR 0050). Idempotent per deal; nothing is sent.
 */
export async function reviewRequestForDeal(
  input: DealWonInput,
): Promise<ReviewRequestTriggerResult> {
  return openReviewRequestForDeal(input);
}
