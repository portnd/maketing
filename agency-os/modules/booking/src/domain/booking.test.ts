import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  BOOKING_STATUSES,
  isLateCancellation,
  isOpen,
  nextStatus,
  normaliseNotes,
  type BookingAction,
  type BookingStatus,
} from './booking.js';

const START = new Date('2026-12-07T03:00:00Z');
const BEFORE = new Date('2026-12-07T02:00:00Z');
const AFTER = new Date('2026-12-07T04:00:00Z');

describe('nextStatus', () => {
  it.each([
    ['requested', 'confirm', 'confirmed'],
    ['requested', 'cancel', 'cancelled'],
    ['confirmed', 'cancel', 'cancelled'],
  ] as const)('moves %s via %s to %s before the session', (from, action, to) => {
    expect(nextStatus(from, action, { startsAt: START, now: BEFORE, hasCustomer: true })).toEqual({
      ok: true,
      value: to,
    });
  });

  it.each([
    ['complete', 'completed'],
    ['no_show', 'no_show'],
  ] as const)('marks a confirmed booking %s once it has started', (action, to) => {
    expect(
      nextStatus('confirmed', action, { startsAt: START, now: START, hasCustomer: true }),
    ).toEqual({
      ok: true,
      value: to,
    });
    expect(
      nextStatus('confirmed', action, { startsAt: START, now: BEFORE, hasCustomer: true }),
    ).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
  });

  it('refuses to confirm without a customer', () => {
    expect(
      nextStatus('requested', 'confirm', { startsAt: START, now: BEFORE, hasCustomer: false }),
    ).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', details: { field: 'customerId' } },
    });
  });

  it('keeps final statuses final (property)', () => {
    const finals: BookingStatus[] = ['completed', 'cancelled', 'no_show'];
    fc.assert(
      fc.property(
        fc.constantFrom(...finals),
        fc.constantFrom<BookingAction>('confirm', 'complete', 'no_show', 'cancel'),
        fc.boolean(),
        (status, action, started) => {
          const result = nextStatus(status, action, {
            startsAt: START,
            now: started ? AFTER : BEFORE,
            hasCustomer: true,
          });
          expect(result).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
        },
      ),
    );
  });

  it('refuses to confirm twice or complete a request', () => {
    const context = { startsAt: START, now: AFTER, hasCustomer: true };
    expect(nextStatus('confirmed', 'confirm', context).ok).toBe(false);
    expect(nextStatus('requested', 'complete', context).ok).toBe(false);
    expect(nextStatus('requested', 'no_show', context).ok).toBe(false);
  });
});

describe('isOpen', () => {
  it('is true only for requested and confirmed bookings', () => {
    expect(BOOKING_STATUSES.filter(isOpen)).toEqual(['requested', 'confirmed']);
  });
});

describe('isLateCancellation', () => {
  it('flags a cancellation inside the policy window or after the start', () => {
    expect(isLateCancellation(START, new Date('2026-12-06T03:00:01Z'), 24)).toBe(true);
    expect(isLateCancellation(START, new Date('2026-12-06T03:00:00Z'), 24)).toBe(false);
    expect(isLateCancellation(START, AFTER, 24)).toBe(true);
  });

  it('never flags with a zero-hour policy before the start', () => {
    expect(isLateCancellation(START, BEFORE, 0)).toBe(false);
  });
});

describe('normaliseNotes', () => {
  it('trims notes and treats blank as none', () => {
    expect(normaliseNotes('  bring a mat ')).toEqual({ ok: true, value: 'bring a mat' });
    expect(normaliseNotes('   ')).toEqual({ ok: true, value: undefined });
    expect(normaliseNotes(undefined)).toEqual({ ok: true, value: undefined });
  });

  it('caps notes at 2,000 characters', () => {
    expect(normaliseNotes('x'.repeat(2000)).ok).toBe(true);
    expect(normaliseNotes('x'.repeat(2001))).toMatchObject({
      ok: false,
      error: { details: { field: 'notes' } },
    });
  });
});
