import { AppError, err, ok, type Result } from '@agency-os/kernel';
import { invalid } from './catalogue.js';

export const BOOKING_STATUSES = [
  'requested',
  'confirmed',
  'completed',
  'cancelled',
  'no_show',
] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

/** Where a booking came from. LINE and the website arrive with the Conversation Engine. */
export const BOOKING_CHANNELS = ['console', 'chat', 'line', 'web'] as const;
export type BookingChannel = (typeof BOOKING_CHANNELS)[number];

/** A closed list, so reports can count reasons; details go in the notes. */
export const CANCELLATION_REASONS = [
  'customer_request',
  'customer_unreachable',
  'provider_unavailable',
  'emergency',
  'duplicate',
  'other',
] as const;
export type CancellationReason = (typeof CANCELLATION_REASONS)[number];

export const MAX_NOTES_LENGTH = 2000;

/** What a person can do to a booking after it was requested. */
export type BookingAction = 'confirm' | 'complete' | 'no_show' | 'cancel';

const TARGET: Readonly<Record<BookingAction, BookingStatus>> = {
  confirm: 'confirmed',
  complete: 'completed',
  no_show: 'no_show',
  cancel: 'cancelled',
};

/** Which statuses each action starts from. Completed, no-show and cancelled are final. */
const FROM: Readonly<Record<BookingAction, readonly BookingStatus[]>> = {
  confirm: ['requested'],
  complete: ['confirmed'],
  no_show: ['confirmed'],
  cancel: ['requested', 'confirmed'],
};

/** Bookings that still hold the provider's time and can move. */
export function isOpen(status: BookingStatus): boolean {
  return status === 'requested' || status === 'confirmed';
}

/**
 * The status after `action`, or why it is not allowed: only from the statuses above; confirming
 * needs a customer on the booking (a provider is never sent to an unknown home, ACTION_PLAN
 * §3.3); completed and no-show only once the session has started.
 */
export function nextStatus(
  current: BookingStatus,
  action: BookingAction,
  context: { readonly startsAt: Date; readonly now: Date; readonly hasCustomer: boolean },
): Result<BookingStatus, AppError> {
  if (!FROM[action].includes(current)) {
    return err(new AppError('CONFLICT', `A ${current} booking cannot be ${TARGET[action]}`));
  }
  if (action === 'confirm' && !context.hasCustomer) {
    return err(invalid('customerId', 'Add the customer before confirming the booking'));
  }
  if ((action === 'complete' || action === 'no_show') && context.now < context.startsAt) {
    return err(
      new AppError('CONFLICT', `A booking can be marked ${TARGET[action]} only after it starts`),
    );
  }
  return ok(TARGET[action]);
}

/**
 * The brand's cancellation policy: cancelling less than `lateHours` before the session (or after
 * it started) is late. Late cancellations are flagged for the team; deposits and fees come with
 * the payment provider (ACTION_PLAN C9).
 */
export function isLateCancellation(startsAt: Date, now: Date, lateHours: number): boolean {
  return startsAt.getTime() - now.getTime() < lateHours * 3_600_000;
}

/** Trimmed notes, or undefined for none. They are capped and must not hold health data. */
export function normaliseNotes(notes: string | undefined): Result<string | undefined, AppError> {
  const trimmed = notes?.trim();
  if (trimmed === undefined || trimmed === '') return ok(undefined);
  return trimmed.length <= MAX_NOTES_LENGTH
    ? ok(trimmed)
    : err(invalid('notes', `notes must be at most ${String(MAX_NOTES_LENGTH)} characters`));
}
