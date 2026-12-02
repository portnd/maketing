import { err, ok, type AppError, type Result } from '@agency-os/kernel';
import { invalid } from './catalogue.js';

/**
 * A customer's personal data (PDPA): stored only encrypted, shown only to roles that may read it,
 * and every read is audited (ADR 0032 §5). Never logged, never in events or audit metadata.
 */
export interface CustomerDetails {
  readonly name: string;
  /** E.164, e.g. +66812345678. */
  readonly phone?: string;
  /** The customer's LINE ID as they gave it, lower case. */
  readonly lineId?: string;
  /** Where home sessions take place. */
  readonly address?: string;
}

export const CUSTOMER_LIMITS = { name: 200, address: 1000, lineId: 50 } as const;

/**
 * A phone number in E.164. Thai numbers as people type them (`081-234-5678`, `0812345678`,
 * `66812345678`) become `+66812345678`; other countries need their `+` prefix.
 */
export function normalisePhone(raw: string): string | undefined {
  const compact = raw.replace(/[\s\-().]/g, '');
  let e164: string;
  if (compact.startsWith('+')) e164 = compact;
  else if (compact.startsWith('0')) e164 = `+66${compact.slice(1)}`;
  else if (compact.startsWith('66')) e164 = `+${compact}`;
  else return undefined;
  return /^\+[1-9]\d{7,14}$/.test(e164) ? e164 : undefined;
}

/** A LINE ID: 1–50 of letters, digits, `.`, `_`, `-` (an optional leading `@` is dropped). */
export function normaliseLineId(raw: string): string | undefined {
  const value = raw.trim().replace(/^@/, '').toLowerCase();
  return new RegExp(`^[a-z0-9._-]{1,${String(CUSTOMER_LIMITS.lineId)}}$`).test(value)
    ? value
    : undefined;
}

function optionalText(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed === undefined || trimmed === '' ? undefined : trimmed;
}

/** Normalised details, or the first problem. A customer needs a name and a way to reach them. */
export function validateCustomerDetails(input: {
  readonly name: string;
  readonly phone?: string | undefined;
  readonly lineId?: string | undefined;
  readonly address?: string | undefined;
}): Result<CustomerDetails, AppError> {
  const name = input.name.trim();
  if (name.length < 1 || name.length > CUSTOMER_LIMITS.name) {
    return err(invalid('name', `name must be 1–${String(CUSTOMER_LIMITS.name)} characters`));
  }
  const rawPhone = optionalText(input.phone);
  const phone = rawPhone === undefined ? undefined : normalisePhone(rawPhone);
  if (rawPhone !== undefined && phone === undefined) {
    return err(
      invalid('phone', 'phone must be a Thai number or start with + and the country code'),
    );
  }
  const rawLineId = optionalText(input.lineId);
  const lineId = rawLineId === undefined ? undefined : normaliseLineId(rawLineId);
  if (rawLineId !== undefined && lineId === undefined) {
    return err(invalid('lineId', 'lineId may use letters, digits, ".", "_" and "-" (up to 50)'));
  }
  if (phone === undefined && lineId === undefined) {
    return err(invalid('phone', 'a phone number or a LINE ID is required'));
  }
  const address = optionalText(input.address);
  if (address !== undefined && address.length > CUSTOMER_LIMITS.address) {
    return err(
      invalid('address', `address must be at most ${String(CUSTOMER_LIMITS.address)} characters`),
    );
  }
  return ok({
    name,
    ...(phone !== undefined && { phone }),
    ...(lineId !== undefined && { lineId }),
    ...(address !== undefined && { address }),
  });
}
