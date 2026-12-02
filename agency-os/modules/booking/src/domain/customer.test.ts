import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { normaliseLineId, normalisePhone, validateCustomerDetails } from './customer.js';

describe('normalisePhone', () => {
  it.each([
    ['081-234-5678', '+66812345678'],
    ['0812345678', '+66812345678'],
    ['66812345678', '+66812345678'],
    ['+66 81 234 5678', '+66812345678'],
    ['(02) 123 4567', '+6621234567'],
    ['+44 20 7946 0958', '+442079460958'],
  ])('reads %j as %s', (raw, e164) => {
    expect(normalisePhone(raw)).toBe(e164);
  });

  it.each(['812345678', '+0812345678', '0812', 'call me', '+66812345678901234', ''])(
    'rejects %j',
    (raw) => {
      expect(normalisePhone(raw)).toBeUndefined();
    },
  );

  it('is idempotent: a normalised number normalises to itself (property)', () => {
    fc.assert(
      fc.property(fc.stringMatching(/^0[689]\d{8}$/), (raw) => {
        const once = normalisePhone(raw);
        expect(once).toBeDefined();
        expect(normalisePhone(once ?? '')).toBe(once);
      }),
    );
  });
});

describe('normaliseLineId', () => {
  it('lower-cases, trims and drops a leading @', () => {
    expect(normaliseLineId('  @Sound.Healing_BKK ')).toBe('sound.healing_bkk');
  });

  it.each(['', 'has space', 'ไทย', 'x'.repeat(51)])('rejects %j', (raw) => {
    expect(normaliseLineId(raw)).toBeUndefined();
  });
});

describe('validateCustomerDetails', () => {
  it('normalises every field and drops blank optional ones', () => {
    expect(
      validateCustomerDetails({
        name: '  Somchai  ',
        phone: '081 234 5678',
        lineId: ' ',
        address: '  99 Sathorn Rd ',
      }),
    ).toEqual({
      ok: true,
      value: { name: 'Somchai', phone: '+66812345678', address: '99 Sathorn Rd' },
    });
  });

  it('accepts a LINE ID without a phone', () => {
    expect(validateCustomerDetails({ name: 'A', lineId: '@abc' })).toEqual({
      ok: true,
      value: { name: 'A', lineId: 'abc' },
    });
  });

  it.each([
    ['name', { name: ' ' }],
    ['name', { name: 'x'.repeat(201), phone: '0812345678' }],
    ['phone', { name: 'A', phone: 'nope' }],
    ['lineId', { name: 'A', lineId: 'not valid' }],
    ['phone', { name: 'A' }],
    ['address', { name: 'A', phone: '0812345678', address: 'x'.repeat(1001) }],
  ])('rejects a bad %s', (field, input) => {
    expect(validateCustomerDetails(input)).toMatchObject({
      ok: false,
      error: { details: { field } },
    });
  });
});
