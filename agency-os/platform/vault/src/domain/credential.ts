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
