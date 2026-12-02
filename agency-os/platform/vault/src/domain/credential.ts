/**
 * What a credential is, independent of how it is stored (ADR 0028 decision 4). Pure: no I/O, no
 * crypto, no clock.
 */

/** `read` tokens can only fetch; `write` tokens can change things (ads, posts) and are rarer. */
export type CredentialPurpose = 'read' | 'write';

export const CREDENTIAL_PURPOSES: readonly CredentialPurpose[] = ['read', 'write'];

/** Lower snake case, as stored: `meta`, `line_oa`, `google_business_profile`. */
export const PROVIDER_FORMAT = /^[a-z][a-z0-9_]{1,39}$/;

/** 64 KiB of ciphertext is the table's limit; secrets are tokens and small JSON documents. */
export const MAX_SECRET_BYTES = 32 * 1024;

export const MAX_LABEL_LENGTH = 200;

export const MAX_ACTOR_ID_LENGTH = 200;

/** Provider credentials are rotated at least this often (ADR 0026 decision 3). */
export const ROTATION_INTERVAL_DAYS = 90;

/** Everything a ciphertext is bound to. Changing any of these makes it undecryptable. */
export interface CredentialBinding {
  readonly tenantId: string;
  readonly credentialId: string;
  readonly provider: string;
  readonly purpose: CredentialPurpose;
}

const AAD_VERSION = 'agency-os/vault/v1';
/** The unit separator cannot occur in uuids, providers or purposes. */
const SEPARATOR = '\u001f';

/**
 * The AES-GCM additional authenticated data for a credential: a versioned, unambiguous encoding
 * of its binding. A ciphertext moved to another row, tenant, provider or purpose fails its
 * integrity check instead of decrypting there.
 */
export function associatedData(binding: CredentialBinding): Uint8Array {
  const parts = [
    AAD_VERSION,
    binding.tenantId,
    binding.credentialId,
    binding.provider,
    binding.purpose,
  ];
  if (parts.some((part) => part.includes(SEPARATOR))) {
    throw new RangeError('credential binding must not contain the unit separator');
  }
  return new TextEncoder().encode(parts.join(SEPARATOR));
}

/** When a credential stored at `storedAt` is due for rotation. */
export function rotationDue(storedAt: Date): Date {
  return new Date(storedAt.getTime() + ROTATION_INTERVAL_DAYS * 24 * 60 * 60 * 1000);
}

export function isCredentialPurpose(value: string): value is CredentialPurpose {
  return (CREDENTIAL_PURPOSES as readonly string[]).includes(value);
}

/** A credential as submitted, before it is sealed. `secret` is the plaintext. */
export interface CredentialDraft {
  readonly provider: string;
  readonly purpose: string;
  readonly label: string;
  readonly actorId: string;
  readonly secret: string;
}

export type CredentialField = 'provider' | 'purpose' | 'label' | 'createdBy' | 'secret';

export interface CredentialViolation {
  readonly field: CredentialField;
  readonly message: string;
}

/** Characters as PostgreSQL's `char_length` counts them: code points, not UTF-16 units. */
function characters(value: string): number {
  return Array.from(value).length;
}

/** UTF-8 bytes: what AES-GCM encrypts and what the ciphertext column stores. */
function utf8Bytes(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

/**
 * The first rule a draft breaks, or `undefined` when it may be stored. Mirrors the
 * `vault.credentials` constraints, so a bad draft is a validation error and never a database
 * error. Messages never contain the secret.
 */
export function credentialViolation(draft: CredentialDraft): CredentialViolation | undefined {
  if (!PROVIDER_FORMAT.test(draft.provider)) {
    return { field: 'provider', message: 'unknown provider format' };
  }
  if (!isCredentialPurpose(draft.purpose)) return { field: 'purpose', message: 'unknown purpose' };
  const label = characters(draft.label.trim());
  if (label === 0 || label > MAX_LABEL_LENGTH) {
    return { field: 'label', message: `label must be 1 to ${String(MAX_LABEL_LENGTH)} characters` };
  }
  const actorId = characters(draft.actorId);
  if (actorId === 0 || actorId > MAX_ACTOR_ID_LENGTH) {
    return {
      field: 'createdBy',
      message: `actor id must be 1 to ${String(MAX_ACTOR_ID_LENGTH)} characters`,
    };
  }
  const bytes = utf8Bytes(draft.secret);
  if (bytes === 0 || bytes > MAX_SECRET_BYTES) {
    return { field: 'secret', message: `secret must be 1 to ${String(MAX_SECRET_BYTES)} bytes` };
  }
  return undefined;
}
