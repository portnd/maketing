import type { AppError, Result } from '@agency-os/kernel';
import { PLAYBOOKS, resolvePlaybook } from '@agency-os/onboarding/contract';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  CONTACT_KINDS,
  defaultRequestMessage,
  FREQUENCY_CAP_DAYS,
  GATING_PHRASES,
  INCENTIVE_PHRASES,
  isCapped,
  MAX_EXTERNAL_REF_CHARS,
  MAX_REQUEST_MESSAGE_CHARS,
  REQUEST_STATUSES,
  triggerApplies,
  validateContact,
  validateRequestMessage,
  type RequestStatus,
} from './review-request.js';

const NOW = new Date('2026-12-04T03:00:00.000Z');
const ID = '0190a1b2-0000-7000-8000-000000000abc';
const DAY = 86_400_000;

function refusal(result: Result<unknown, AppError>): AppError {
  if (result.ok) throw new Error('expected a refusal');
  return result.error;
}

describe('validateContact', () => {
  it('takes the record id for booking customers and pipeline records', () => {
    for (const kind of CONTACT_KINDS.filter((k) => k !== 'external')) {
      expect(validateContact({ kind, ref: ` ${ID} ` })).toEqual({
        ok: true,
        value: { kind, ref: ID },
      });
    }
  });

  it('refuses anything but a lower-case UUID for those kinds', () => {
    for (const ref of [ID.toUpperCase(), 'INV-1', `${ID}x`, `x${ID}`]) {
      const error = refusal(validateContact({ kind: 'booking_customer', ref }));
      expect(error.message).toBe('Invalid review request: ref must be the id of the record');
      expect(error.details).toEqual({ field: 'contact.ref' });
    }
  });

  it('takes an opaque external reference of letters, digits, _ and -', () => {
    expect(validateContact({ kind: 'external', ref: 'INV-2026_001' })).toEqual({
      ok: true,
      value: { kind: 'external', ref: 'INV-2026_001' },
    });
    expect(validateContact({ kind: 'external', ref: 'a'.repeat(MAX_EXTERNAL_REF_CHARS) }).ok).toBe(
      true,
    );
  });

  it('refuses an external reference that is empty, too long, odd or a phone number', () => {
    for (const ref of [
      '',
      ' ',
      'a'.repeat(MAX_EXTERNAL_REF_CHARS + 1),
      'a b',
      'a@b',
      'ก',
      '0812345678',
    ]) {
      const error = refusal(validateContact({ kind: 'external', ref }));
      expect(error.message).toBe(
        'Invalid review request: an external ref is 1–64 letters, digits, _ or - and never a phone number',
      );
      expect(error.details).toEqual({ field: 'contact.ref' });
    }
  });

  it('refuses an unknown kind', () => {
    const error = refusal(validateContact({ kind: 'phone', ref: ID }));
    expect(error.message).toBe(
      'Invalid review request: kind must be one of booking_customer, pipeline_account, pipeline_contact, external',
    );
    expect(error.details).toEqual({ field: 'contact.kind' });
  });
});

describe('validateRequestMessage', () => {
  it('accepts a polite ask with the review link', () => {
    expect(validateRequestMessage('  ขอบคุณที่ใช้บริการค่ะ รีวิวได้ที่ https://g.page/r/abc/review ')).toEqual(
      {
        ok: true,
        value: 'ขอบคุณที่ใช้บริการค่ะ รีวิวได้ที่ https://g.page/r/abc/review',
      },
    );
    expect(validateRequestMessage('ก'.repeat(MAX_REQUEST_MESSAGE_CHARS)).ok).toBe(true);
  });

  it('refuses a blank or over-long message', () => {
    for (const message of [' ', 'ก'.repeat(MAX_REQUEST_MESSAGE_CHARS + 1)]) {
      const error = refusal(validateRequestMessage(message));
      expect(error.message).toBe('Invalid review request: message must be 1–1000 characters');
      expect(error.details).toEqual({ field: 'message' });
    }
  });

  it('refuses incentives and gating, every phrase, whatever the case', () => {
    for (const phrase of INCENTIVE_PHRASES) {
      expect(refusal(validateRequestMessage(`รีวิวให้เรา ${phrase.toUpperCase()}x`)).details).toEqual({
        field: 'message',
        reason: 'request_rules',
        rules: ['incentive'],
      });
    }
    for (const phrase of GATING_PHRASES) {
      expect(refusal(validateRequestMessage(`รีวิวให้เรา ${phrase.toUpperCase()}`)).details).toEqual({
        field: 'message',
        reason: 'request_rules',
        rules: ['review_gating'],
      });
    }
  });

  it('lists every broken rule at once', () => {
    const error = refusal(validateRequestMessage('ถ้าพอใจ รีวิว 5 ดาว รับส่วนลด โทร 0812345678'));
    expect(error.message).toBe('Invalid review request: it breaks the review policy');
    expect(error.details).toEqual({
      field: 'message',
      reason: 'request_rules',
      rules: ['personal_data', 'incentive', 'review_gating'],
    });
  });
});

describe('defaultRequestMessage', () => {
  it('thanks the customer and gives the listing review link, keeping the policy', () => {
    const message = defaultRequestMessage({
      name: 'Sonora',
      reviewUrl: 'https://g.page/r/abc/review',
    });
    expect(message).toContain('Sonora');
    expect(message).toContain('https://g.page/r/abc/review');
    expect(validateRequestMessage(message ?? '').ok).toBe(true);
  });

  it('has nothing to say without a listing or its review link', () => {
    expect(defaultRequestMessage(null)).toBeNull();
    expect(defaultRequestMessage({ name: 'Sonora', reviewUrl: null })).toBeNull();
  });
});

describe('isCapped', () => {
  const at = (days: number, status: RequestStatus = 'sent') => ({
    status,
    createdAt: new Date(NOW.getTime() - days * DAY),
  });

  it('caps a contact asked inside the window, not one asked before it', () => {
    expect(isCapped([], NOW)).toBe(false);
    expect(isCapped([at(1)], NOW)).toBe(true);
    expect(isCapped([at(FREQUENCY_CAP_DAYS - 1)], NOW)).toBe(true);
    expect(isCapped([at(FREQUENCY_CAP_DAYS)], NOW)).toBe(false);
    expect(isCapped([at(FREQUENCY_CAP_DAYS + 1)], NOW)).toBe(false);
  });

  it('ignores skipped and rejected requests', () => {
    expect(isCapped([at(1, 'skipped'), at(2, 'rejected')], NOW)).toBe(false);
    expect(isCapped([at(1, 'draft')], NOW)).toBe(true);
  });

  it('caps exactly when a counting request is younger than the window', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            status: fc.constantFrom(...REQUEST_STATUSES),
            age: fc.integer({ min: 0, max: 400 * DAY }),
          }),
          { maxLength: 10 },
        ),
        (history) => {
          const previous = history.map((row) => ({
            status: row.status,
            createdAt: new Date(NOW.getTime() - row.age),
          }));
          const expected = history.some(
            (row) =>
              row.status !== 'skipped' &&
              row.status !== 'rejected' &&
              row.age < FREQUENCY_CAP_DAYS * DAY,
          );
          expect(isCapped(previous, NOW)).toBe(expected);
        },
      ),
    );
  });
});

describe('triggerApplies', () => {
  it('follows the brand playbook', () => {
    expect(triggerApplies(PLAYBOOKS.service_booking, 'booking_completed')).toBe(true);
    expect(triggerApplies(PLAYBOOKS.service_booking, 'deal_won')).toBe(false);
    expect(triggerApplies(PLAYBOOKS.quote_project, 'deal_won')).toBe(true);
    expect(triggerApplies(PLAYBOOKS.ecommerce, 'booking_completed')).toBe(false);
    expect(
      triggerApplies(resolvePlaybook({ businessModel: null, claimPacks: [] }), 'booking_completed'),
    ).toBe(true);
  });
});
