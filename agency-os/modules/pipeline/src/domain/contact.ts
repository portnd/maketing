import { AppError, err, ok, type Result } from '@agency-os/kernel';
import { validateSource, type DataSource } from './account.js';
import type { AccountId, BrandId, ContactId } from './ids.js';
import { charLength, invalid, optionalText, requiredText } from './validation.js';

/**
 * People at an account. Their name, role, business email and phone are personal data under
 * the PDPA (ACTION_PLAN §3.3): every contact records its source, and an opt-out is honoured
 * for good: an opted-out contact never gets another outreach draft (enforced here and by the
 * database). Contact details never go into logs, audit metadata or events.
 */

export const MAX_CONTACT_NAME_CHARS = 200;
export const MAX_CONTACT_ROLE_CHARS = 200;
export const MAX_EMAIL_LENGTH = 254;
export const MAX_PHONE_LENGTH = 32;

export interface Contact {
  readonly id: ContactId;
  readonly brandId: BrandId;
  readonly accountId: AccountId;
  readonly fullName: string;
  readonly role: string | null;
  readonly email: string | null;
  readonly phone: string | null;
  readonly source: DataSource;
  readonly sourceNote: string | null;
  readonly optedOut: boolean;
  readonly optedOutAt: Date | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface NewContactInput {
  readonly fullName: string;
  readonly role?: string | undefined;
  readonly email?: string | undefined;
  readonly phone?: string | undefined;
  readonly source: string;
  readonly sourceNote?: string | undefined;
}

export type ValidContact = Pick<
  Contact,
  'fullName' | 'role' | 'email' | 'phone' | 'source' | 'sourceNote'
>;

// One @, no spaces, a dot in the domain: the shape a mail server accepts, not RFC 5322 in full
// (quoted local parts are not business addresses). Linear: the classes cannot overlap '@'.
const EMAIL_FORMAT = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Digits with an optional leading +, and the separators people type (space, dash, dot, parens).
const PHONE_FORMAT = /^\+?[0-9][0-9 ().-]*[0-9]$/;

function email(value: string | undefined): Result<string | null, AppError> {
  const trimmed = value?.trim() ?? '';
  if (trimmed === '') return ok(null);
  if (charLength(trimmed) > MAX_EMAIL_LENGTH || !EMAIL_FORMAT.test(trimmed)) {
    return err(invalid('contact', 'email', 'email must be a business email address'));
  }
  // Domains are case-insensitive; local parts in practice too. One spelling avoids duplicates.
  return ok(trimmed.toLowerCase());
}

function phone(value: string | undefined): Result<string | null, AppError> {
  const trimmed = value?.trim() ?? '';
  if (trimmed === '') return ok(null);
  const digits = trimmed.replace(/\D/g, '').length;
  if (trimmed.length > MAX_PHONE_LENGTH || !PHONE_FORMAT.test(trimmed) || digits < 6) {
    return err(invalid('contact', 'phone', 'phone must be a phone number'));
  }
  return ok(trimmed);
}

export function validateNewContact(input: NewContactInput): Result<ValidContact, AppError> {
  const fullName = requiredText('contact', 'fullName', input.fullName, MAX_CONTACT_NAME_CHARS);
  if (!fullName.ok) return fullName;
  const role = optionalText('contact', 'role', input.role, MAX_CONTACT_ROLE_CHARS);
  if (!role.ok) return role;
  const mail = email(input.email);
  if (!mail.ok) return mail;
  const tel = phone(input.phone);
  if (!tel.ok) return tel;
  const source = validateSource('contact', input.source, input.sourceNote);
  if (!source.ok) return source;
  return ok({
    fullName: fullName.value,
    role: role.value,
    email: mail.value,
    phone: tel.value,
    ...source.value,
  });
}

/**
 * Records an opt-out. One-way in v1: opting back in needs recorded consent, which belongs to
 * the PDPA consent work the founder has paused. Opting out twice keeps the first time.
 */
export function optOut(contact: Contact, now: Date): Contact {
  if (contact.optedOut) return contact;
  return { ...contact, optedOut: true, optedOutAt: now, updatedAt: now };
}

/** Refuses any outward step towards a contact who opted out. */
export function ensureReachable(contact: Pick<Contact, 'optedOut'>): Result<void, AppError> {
  return contact.optedOut
    ? err(
        new AppError(
          'CONFLICT',
          'The contact opted out of being contacted; no outreach can be drafted, approved or sent',
          { details: { reason: 'contact_opted_out' } },
        ),
      )
    : ok(undefined);
}
