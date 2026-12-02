import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  createSecretKey,
  randomBytes,
  type KeyObject,
} from 'node:crypto';
import { AppError, err, ok, type Result } from '@agency-os/kernel';
import { z } from 'zod';
import type { CustomerCipher } from '../application/ports.js';
import type { CustomerDetails } from '../domain/customer.js';

/**
 * AES-256-GCM for customer personal data, HMAC-SHA256 for lookups (ADR 0032 §5).
 *
 * Sealed format: 12-byte random nonce ‖ ciphertext ‖ 16-byte tag. The additional authenticated
 * data names the tenant, brand and customer, so a ciphertext copied into another row (or another
 * tenant) fails to open instead of showing someone else's data. The key id is stored next to the
 * ciphertext; rotation adds a key, makes it active and re-seals old rows, then drops the old key.
 *
 * Lookup hashes cover the tenant and brand too, so the same phone number hashes differently in
 * two brands and hashes cannot be joined across clients.
 */

const KEY_ID = /^[A-Za-z0-9_-]{1,64}$/;
const KEY_BYTES = 32;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const AAD_PREFIX = 'agency-os/booking.customer/v1';

function invalid(message: string): AppError {
  return new AppError('CONFIG_INVALID', `Invalid booking data key configuration: ${message}`);
}

function secretKey(encoded: string, name: string): Result<KeyObject, AppError> {
  // 32 bytes are 43 base64 characters and one `=` of padding. Decoding is lenient, so the input
  // must equal the canonical encoding of what it decodes to (with or without the padding).
  const bytes = Buffer.from(encoded, 'base64');
  const canonical = bytes.toString('base64');
  if (bytes.length !== KEY_BYTES || (encoded !== canonical && encoded !== canonical.slice(0, -1))) {
    return err(invalid(`${name} must be ${String(KEY_BYTES)} bytes, base64`));
  }
  return ok(createSecretKey(bytes));
}

/**
 * Parses `id:base64[,id:base64…]` (BOOKING_DATA_KEYS): each a random 32-byte AES key. Messages
 * name key ids, never key material.
 */
export function parseDataKeys(value: string): Result<ReadonlyMap<string, KeyObject>, AppError> {
  const keys = new Map<string, KeyObject>();
  for (const entry of value.split(',')) {
    const separator = entry.indexOf(':');
    const keyId = separator > 0 ? entry.slice(0, separator).trim() : '';
    const encoded = separator > 0 ? entry.slice(separator + 1).trim() : '';
    if (!KEY_ID.test(keyId) || encoded === '') {
      return err(invalid('expected entries of the form <key id>:<base64 key>'));
    }
    if (keys.has(keyId)) return err(invalid(`key ${keyId} appears twice`));
    const key = secretKey(encoded, `key ${keyId}`);
    if (!key.ok) return key;
    keys.set(keyId, key.value);
  }
  return ok(keys);
}

/** Parses BOOKING_LOOKUP_KEY: one random 32-byte HMAC key, base64. */
export function parseLookupKey(value: string): Result<KeyObject, AppError> {
  return secretKey(value.trim(), 'the lookup key');
}

/** Zod schemas for the API's config. */
export const bookingDataKeysSchema = z.string().transform((value, context) => {
  const parsed = parseDataKeys(value);
  if (!parsed.ok) {
    context.addIssue({ code: 'custom', message: parsed.error.message });
    return z.NEVER;
  }
  return parsed.value;
});

export const bookingLookupKeySchema = z.string().transform((value, context) => {
  const parsed = parseLookupKey(value);
  if (!parsed.ok) {
    context.addIssue({ code: 'custom', message: parsed.error.message });
    return z.NEVER;
  }
  return parsed.value;
});

/** A new random key, base64: for BOOKING_DATA_KEYS entries and BOOKING_LOOKUP_KEY. */
export function generateBookingKey(): string {
  return randomBytes(KEY_BYTES).toString('base64');
}

const detailsSchema = z.strictObject({
  name: z.string().min(1),
  phone: z.string().min(1).optional(),
  lineId: z.string().min(1).optional(),
  address: z.string().min(1).optional(),
});

function additionalData(binding: {
  readonly tenantId: string;
  readonly brandId: string;
  readonly customerId: string;
}): Buffer {
  return Buffer.from(
    `${AAD_PREFIX}|${binding.tenantId}|${binding.brandId}|${binding.customerId}`,
    'utf8',
  );
}

const cannotOpen = () =>
  new AppError('INTERNAL', 'Customer data could not be decrypted (wrong key or tampered)');

export function createCustomerCipher(keys: {
  readonly dataKeys: ReadonlyMap<string, KeyObject>;
  readonly activeKeyId: string;
  readonly lookupKey: KeyObject;
}): CustomerCipher {
  const active = keys.dataKeys.get(keys.activeKeyId);
  if (active === undefined) {
    throw invalid(`active key ${keys.activeKeyId} is not among the configured keys`);
  }
  return {
    seal(details, binding) {
      const nonce = randomBytes(NONCE_BYTES);
      const cipher = createCipheriv('aes-256-gcm', active, nonce, { authTagLength: TAG_BYTES });
      cipher.setAAD(additionalData(binding));
      const plain: CustomerDetails = {
        name: details.name,
        ...(details.phone !== undefined && { phone: details.phone }),
        ...(details.lineId !== undefined && { lineId: details.lineId }),
        ...(details.address !== undefined && { address: details.address }),
      };
      const body = Buffer.concat([cipher.update(JSON.stringify(plain), 'utf8'), cipher.final()]);
      return ok({
        keyId: keys.activeKeyId,
        ciphertext: Buffer.concat([nonce, body, cipher.getAuthTag()]),
      });
    },

    open(sealed, binding) {
      const key = keys.dataKeys.get(sealed.keyId);
      if (key === undefined) {
        return err(
          new AppError('CONFIG_INVALID', `Booking data key ${sealed.keyId} is not configured`),
        );
      }
      const data = Buffer.from(sealed.ciphertext);
      if (data.length < NONCE_BYTES + TAG_BYTES + 1) return err(cannotOpen());
      try {
        const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, NONCE_BYTES), {
          authTagLength: TAG_BYTES,
        });
        decipher.setAAD(additionalData(binding));
        decipher.setAuthTag(data.subarray(data.length - TAG_BYTES));
        const plain = Buffer.concat([
          decipher.update(data.subarray(NONCE_BYTES, data.length - TAG_BYTES)),
          decipher.final(),
        ]).toString('utf8');
        const parsed = detailsSchema.safeParse(JSON.parse(plain));
        if (!parsed.success) return err(cannotOpen());
        const { name, phone, lineId, address } = parsed.data;
        return ok({
          name,
          ...(phone !== undefined && { phone }),
          ...(lineId !== undefined && { lineId }),
          ...(address !== undefined && { address }),
        });
      } catch {
        return err(cannotOpen());
      }
    },

    lookup(kind, normalised, scope) {
      return ok(
        createHmac('sha256', keys.lookupKey)
          .update(`${AAD_PREFIX}|${kind}|${scope.tenantId}|${scope.brandId}|${normalised}`, 'utf8')
          .digest(),
      );
    },
  };
}

/** Without keys (local development only), customer data fails closed: never stored in plain. */
export function createUnconfiguredCustomerCipher(): CustomerCipher {
  const missing = () =>
    err(
      new AppError(
        'CONFIG_INVALID',
        'Customer data encryption is not configured (BOOKING_DATA_KEYS, BOOKING_LOOKUP_KEY)',
      ),
    );
  return { seal: missing, open: missing, lookup: missing };
}
