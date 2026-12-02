import { createCipheriv, randomBytes } from 'node:crypto';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { TenantId } from '@agency-os/kernel';
import type { BrandId, CustomerId } from '../domain/ids.js';
import {
  bookingDataKeysSchema,
  bookingLookupKeySchema,
  createCustomerCipher,
  createUnconfiguredCustomerCipher,
  generateBookingKey,
  parseDataKeys,
  parseLookupKey,
} from './customer-cipher.js';

const KEY_A = generateBookingKey();
const KEY_B = generateBookingKey();
const LOOKUP = generateBookingKey();

const BINDING = {
  tenantId: '00000000-0000-7000-8000-00000000000a' as TenantId,
  brandId: '00000000-0000-7000-8000-0000000000b1' as BrandId,
  customerId: '00000000-0000-7000-8000-0000000000c1' as CustomerId,
};
const DETAILS = {
  name: 'สมชาย ใจดี',
  phone: '+66812345678',
  lineId: 'somchai',
  address: '99 ถนนสาทร กรุงเทพฯ',
};

function cipher(active = 'k1', entries = `k1:${KEY_A},k2:${KEY_B}`) {
  const dataKeys = parseDataKeys(entries);
  const lookupKey = parseLookupKey(LOOKUP);
  if (!dataKeys.ok || !lookupKey.ok) throw new Error('test keys');
  return createCustomerCipher({
    dataKeys: dataKeys.value,
    activeKeyId: active,
    lookupKey: lookupKey.value,
  });
}

describe('parseDataKeys and parseLookupKey', () => {
  it('reads one or more id:base64 keys', () => {
    const parsed = parseDataKeys(`k1:${KEY_A}, k2:${KEY_B}`);
    expect(parsed.ok && [...parsed.value.keys()]).toEqual(['k1', 'k2']);
  });

  it.each([
    ['no separator', KEY_A],
    ['a bad id', `bad id:${KEY_A}`],
    ['an empty key', 'k1:'],
    ['a short key', `k1:${Buffer.alloc(16).toString('base64')}`],
    ['a non-base64 key', `k1:${'!'.repeat(44)}`],
    ['a duplicate id', `k1:${KEY_A},k1:${KEY_B}`],
  ])('refuses %s without echoing key material', (_case, value) => {
    const parsed = parseDataKeys(value);
    expect(parsed).toMatchObject({ ok: false, error: { code: 'CONFIG_INVALID' } });
    expect(JSON.stringify(parsed.ok ? null : parsed.error.message)).not.toContain(KEY_A);
  });

  it('reads a lookup key and refuses a wrong-sized one', () => {
    expect(parseLookupKey(LOOKUP).ok).toBe(true);
    expect(parseLookupKey('c2hvcnQ=').ok).toBe(false);
  });

  it('exposes the parsers as config schemas', () => {
    expect(bookingDataKeysSchema.safeParse(`k1:${KEY_A}`).success).toBe(true);
    expect(bookingDataKeysSchema.safeParse('nope').success).toBe(false);
    expect(bookingLookupKeySchema.safeParse(LOOKUP).success).toBe(true);
    expect(bookingLookupKeySchema.safeParse('nope').success).toBe(false);
  });
});

describe('createCustomerCipher', () => {
  it('refuses an active key id that is not configured', () => {
    expect(() => cipher('k9')).toThrow(/k9/);
  });

  it('round-trips personal data, and the ciphertext contains none of it', () => {
    const subject = cipher();
    const sealed = subject.seal(DETAILS, BINDING);
    if (!sealed.ok) throw sealed.error;
    expect(sealed.value.keyId).toBe('k1');
    const bytes = Buffer.from(sealed.value.ciphertext);
    for (const value of Object.values(DETAILS)) {
      expect(bytes.includes(Buffer.from(value, 'utf8'))).toBe(false);
    }
    expect(subject.open(sealed.value, BINDING)).toEqual({ ok: true, value: DETAILS });
  });

  it('round-trips any details (property)', () => {
    const subject = cipher();
    fc.assert(
      fc.property(
        fc.record(
          {
            name: fc.string({ minLength: 1, maxLength: 200 }),
            phone: fc.string({ minLength: 1, maxLength: 20 }),
            lineId: fc.string({ minLength: 1, maxLength: 50 }),
            address: fc.string({ minLength: 1, maxLength: 300 }),
          },
          { requiredKeys: ['name'] },
        ),
        (details) => {
          const sealed = subject.seal(details, BINDING);
          if (!sealed.ok) throw sealed.error;
          expect(subject.open(sealed.value, BINDING)).toEqual({ ok: true, value: details });
        },
      ),
      { numRuns: 100 },
    );
  });

  it('uses a fresh nonce every time', () => {
    const subject = cipher();
    const first = subject.seal(DETAILS, BINDING);
    const second = subject.seal(DETAILS, BINDING);
    expect(
      first.ok &&
        second.ok &&
        Buffer.from(first.value.ciphertext).equals(Buffer.from(second.value.ciphertext)),
    ).toBe(false);
  });

  it('opens data sealed under an older key after rotation', () => {
    const sealed = cipher('k1').seal(DETAILS, BINDING);
    if (!sealed.ok) throw sealed.error;
    expect(cipher('k2').open(sealed.value, BINDING)).toEqual({ ok: true, value: DETAILS });
  });

  it('refuses data bound to another customer, brand or tenant', () => {
    const subject = cipher();
    const sealed = subject.seal(DETAILS, BINDING);
    if (!sealed.ok) throw sealed.error;
    for (const other of [
      { ...BINDING, customerId: '00000000-0000-7000-8000-0000000000c2' as CustomerId },
      { ...BINDING, brandId: '00000000-0000-7000-8000-0000000000b2' as BrandId },
      { ...BINDING, tenantId: '00000000-0000-7000-8000-00000000000b' as TenantId },
    ]) {
      expect(subject.open(sealed.value, other)).toMatchObject({
        ok: false,
        error: { code: 'INTERNAL' },
      });
    }
  });

  it('refuses tampered or truncated ciphertext and an unknown key id', () => {
    const subject = cipher();
    const sealed = subject.seal(DETAILS, BINDING);
    if (!sealed.ok) throw sealed.error;
    const tampered = Buffer.from(sealed.value.ciphertext);
    tampered[20] = (tampered[20] ?? 0) ^ 0xff;
    expect(subject.open({ keyId: 'k1', ciphertext: tampered }, BINDING).ok).toBe(false);
    expect(subject.open({ keyId: 'k1', ciphertext: tampered.subarray(0, 20) }, BINDING).ok).toBe(
      false,
    );
    expect(
      subject.open({ keyId: 'k9', ciphertext: sealed.value.ciphertext }, BINDING),
    ).toMatchObject({
      ok: false,
      error: { code: 'CONFIG_INVALID' },
    });
  });

  it('refuses a genuine ciphertext whose content is not customer details', () => {
    // Sealed with the right key and binding but holding something else: decrypts, fails the shape.
    const nonce = randomBytes(12);
    const forge = createCipheriv('aes-256-gcm', Buffer.from(KEY_A, 'base64'), nonce);
    forge.setAAD(
      Buffer.from(
        `agency-os/booking.customer/v1|${BINDING.tenantId}|${BINDING.brandId}|${BINDING.customerId}`,
      ),
    );
    const body = Buffer.concat([forge.update('{"name":"x","role":"admin"}'), forge.final()]);
    const ciphertext = Buffer.concat([nonce, body, forge.getAuthTag()]);
    expect(cipher().open({ keyId: 'k1', ciphertext }, BINDING)).toMatchObject({
      ok: false,
      error: { code: 'INTERNAL' },
    });
  });

  it('hashes lookups per kind, tenant and brand, deterministically', () => {
    const subject = cipher();
    const scope = { tenantId: BINDING.tenantId, brandId: BINDING.brandId };
    const phone = subject.lookup('phone', '+66812345678', scope);
    const again = subject.lookup('phone', '+66812345678', scope);
    const asLine = subject.lookup('line_id', '+66812345678', scope);
    const otherBrand = subject.lookup('phone', '+66812345678', {
      ...scope,
      brandId: '00000000-0000-7000-8000-0000000000b2' as BrandId,
    });
    if (!phone.ok || !again.ok || !asLine.ok || !otherBrand.ok) throw new Error('lookup');
    expect(phone.value).toHaveLength(32);
    expect(Buffer.from(phone.value).equals(Buffer.from(again.value))).toBe(true);
    expect(Buffer.from(phone.value).equals(Buffer.from(asLine.value))).toBe(false);
    expect(Buffer.from(phone.value).equals(Buffer.from(otherBrand.value))).toBe(false);
  });
});

describe('createUnconfiguredCustomerCipher', () => {
  it('fails closed on every operation', () => {
    const subject = createUnconfiguredCustomerCipher();
    const scope = { tenantId: BINDING.tenantId, brandId: BINDING.brandId };
    for (const result of [
      subject.seal(DETAILS, BINDING),
      subject.open({ keyId: 'k1', ciphertext: Buffer.alloc(40) }, BINDING),
      subject.lookup('phone', '+66812345678', scope),
    ]) {
      expect(result).toMatchObject({ ok: false, error: { code: 'CONFIG_INVALID' } });
    }
  });
});
