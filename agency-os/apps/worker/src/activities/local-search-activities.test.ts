import type { BookingService, BookingView } from '@agency-os/booking';
import { AppError, err, ok } from '@agency-os/kernel';
import type { LocalSearchService, ReviewRequest, TriggerOutcome } from '@agency-os/local-search';
import { ApplicationFailure } from '@temporalio/common';
import { describe, expect, it, vi } from 'vitest';
import { createLocalSearchActivities, triggerOnlyPorts } from './local-search-activities.js';

const TENANT = '00000000-0000-7000-8000-000000000001';
const BRAND = '00000000-0000-7000-8000-000000000002';
const BOOKING = '00000000-0000-7000-8000-000000000003';
const CUSTOMER = '00000000-0000-7000-8000-000000000004';
const DEAL = '00000000-0000-7000-8000-000000000005';
const ACCOUNT = '00000000-0000-7000-8000-000000000006';

const opened: TriggerOutcome = { outcome: 'opened', request: {} as ReviewRequest };

function setup(
  options: {
    readonly booking?: Awaited<ReturnType<BookingService['getBooking']>>;
    readonly trigger?: Awaited<ReturnType<LocalSearchService['openTriggeredRequest']>>;
  } = {},
) {
  const openTriggeredRequest = vi.fn<LocalSearchService['openTriggeredRequest']>(() =>
    Promise.resolve(options.trigger ?? ok(opened)),
  );
  const getBooking = vi.fn<BookingService['getBooking']>(() =>
    Promise.resolve(
      options.booking ?? ok({ status: 'completed', customerId: CUSTOMER } as BookingView),
    ),
  );
  return {
    openTriggeredRequest,
    getBooking,
    activities: createLocalSearchActivities({
      localSearch: { openTriggeredRequest },
      bookings: { getBooking },
    }),
  };
}

const failureOf = (promise: Promise<unknown>) =>
  promise.then(
    () => undefined,
    (error: unknown) => error as ApplicationFailure,
  );

describe('local search activities', () => {
  it('asks the customer of a completed booking, in its tenant and brand', async () => {
    const { activities, getBooking, openTriggeredRequest } = setup();
    expect(
      await activities.openReviewRequestForBooking({
        tenantId: TENANT,
        brandId: BRAND.toUpperCase(),
        bookingId: BOOKING,
      }),
    ).toBe('opened');
    expect(getBooking).toHaveBeenCalledWith({ tenantId: TENANT, brandId: BRAND }, BOOKING);
    expect(openTriggeredRequest).toHaveBeenCalledWith({
      tenantId: TENANT,
      brandId: BRAND,
      trigger: 'booking_completed',
      triggerRef: BOOKING,
      contact: { kind: 'booking_customer', ref: CUSTOMER },
    });
  });

  it.each([
    ['a booking that is gone', err(new AppError('NOT_FOUND', 'gone')), 'booking_missing'],
    [
      'a booking that is not completed',
      ok({ status: 'confirmed', customerId: CUSTOMER }),
      'booking_missing',
    ],
    ['a booking without a customer', ok({ status: 'completed', customerId: null }), 'no_customer'],
  ] as const)('asks nobody about %s', async (_name, booking, expected) => {
    const { activities, openTriggeredRequest } = setup({
      booking: booking as Awaited<ReturnType<BookingService['getBooking']>>,
    });
    expect(
      await activities.openReviewRequestForBooking({
        tenantId: TENANT,
        brandId: BRAND,
        bookingId: BOOKING,
      }),
    ).toBe(expected);
    expect(openTriggeredRequest).not.toHaveBeenCalled();
  });

  it('retries a booking read that failed for now, without the message', async () => {
    const { activities } = setup({ booking: err(new AppError('INTERNAL', 'db said: secret')) });
    const failure = await failureOf(
      activities.openReviewRequestForBooking({
        tenantId: TENANT,
        brandId: BRAND,
        bookingId: BOOKING,
      }),
    );
    expect(failure).toBeInstanceOf(ApplicationFailure);
    expect(failure).toMatchObject({ type: 'INTERNAL', nonRetryable: false });
    expect(failure?.message).not.toContain('secret');
  });

  it('asks the account of a won deal', async () => {
    const { activities, openTriggeredRequest, getBooking } = setup({
      trigger: ok({ outcome: 'not_in_playbook' }),
    });
    expect(
      await activities.openReviewRequestForDeal({
        tenantId: TENANT,
        brandId: BRAND,
        dealId: DEAL,
        accountId: ACCOUNT,
      }),
    ).toBe('not_in_playbook');
    expect(openTriggeredRequest).toHaveBeenCalledWith({
      tenantId: TENANT,
      brandId: BRAND,
      trigger: 'deal_won',
      triggerRef: DEAL,
      contact: { kind: 'pipeline_account', ref: ACCOUNT },
    });
    expect(getBooking).not.toHaveBeenCalled();
  });

  it.each([
    ['INTERNAL', false],
    ['DEPENDENCY_UNAVAILABLE', false],
    ['RATE_LIMITED', false],
    ['VALIDATION_FAILED', true],
    ['NOT_FOUND', true],
  ] as const)(
    'turns a %s refusal into a failure Temporal retries unless permanent',
    async (code, permanent) => {
      const { activities } = setup({ trigger: err(new AppError(code, 'internal: secret')) });
      const failure = await failureOf(
        activities.openReviewRequestForDeal({
          tenantId: TENANT,
          brandId: BRAND,
          dealId: DEAL,
          accountId: ACCOUNT,
        }),
      );
      expect(failure).toMatchObject({ type: code, nonRetryable: permanent });
      expect(failure?.message).not.toContain('secret');
    },
  );

  it.each([
    { tenantId: 'nope', brandId: BRAND, dealId: DEAL, accountId: ACCOUNT },
    { tenantId: TENANT, brandId: BRAND, dealId: DEAL, accountId: 'nope' },
  ])('refuses malformed input permanently, before any read', async (input) => {
    const { activities, openTriggeredRequest } = setup();
    const failure = await failureOf(activities.openReviewRequestForDeal(input));
    expect(failure).toMatchObject({ type: 'VALIDATION_FAILED', nonRetryable: true });
    expect(openTriggeredRequest).not.toHaveBeenCalled();
  });

  it('never reaches research, content or approvals from the worker', async () => {
    const ports = triggerOnlyPorts();
    const ref = { tenantId: TENANT, brandId: BRAND } as never;
    await expect(ports.research.keywordQueries(ref)).rejects.toThrow('not available');
    await expect(ports.research.geo(ref)).rejects.toThrow('not available');
    await expect(
      ports.content.createIdea(ref, {} as never, { type: 'system', id: 'x' }),
    ).rejects.toThrow('not available');
    const approvals = ports.approvalsIn();
    await expect(approvals.open({} as never)).rejects.toThrow('not available');
    await expect(approvals.decide({} as never)).rejects.toThrow('not available');
  });
});
