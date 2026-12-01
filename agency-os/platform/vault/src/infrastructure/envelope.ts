import {
  constants,
  createCipheriv,
  createDecipheriv,
  privateDecrypt,
  publicEncrypt,
  randomBytes,
  type KeyObject,
} from 'node:crypto';
import { AppError, err, ok, type Result } from '@agency-os/kernel';

/** A secret as stored: never the plaintext, never the data key in the clear. */
export interface SealedSecret {
  readonly keyId: string;
  /** The data key, wrapped with the vault public key `keyId` (RSA-OAEP, SHA-256). */
  readonly wrappedKey: Buffer;
  readonly iv: Buffer;
  readonly ciphertext: Buffer;
  readonly authTag: Buffer;
}

/** What the API and the console hold: enough to seal, never to open. */
export interface VaultPublicKey {
  readonly keyId: string;
  readonly key: KeyObject;
}

/** What only the worker holds, by key id, so secrets on older keys still open after rotation. */
export type VaultPrivateKeys = ReadonlyMap<string, KeyObject>;

const CIPHER = 'aes-256-gcm';
const DATA_KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

function oaep(key: KeyObject) {
  return { key, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' };
}

/**
 * Encrypts a secret under a fresh data key (AES-256-GCM, random 96-bit IV) bound to `aad`, and
 * wraps the data key with the vault public key. The data key is wiped from memory afterwards.
 */
export function seal(plaintext: string, aad: Uint8Array, key: VaultPublicKey): SealedSecret {
  const dataKey = randomBytes(DATA_KEY_BYTES);
  const iv = randomBytes(IV_BYTES);
  try {
    const cipher = createCipheriv(CIPHER, dataKey, iv, { authTagLength: TAG_BYTES });
    cipher.setAAD(aad);
    const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    return {
      keyId: key.keyId,
      wrappedKey: publicEncrypt(oaep(key.key), dataKey),
      iv,
      ciphertext,
      authTag: cipher.getAuthTag(),
    };
  } finally {
    dataKey.fill(0);
  }
}

function unwrapDataKey(sealed: SealedSecret, keys: VaultPrivateKeys): Result<Buffer, AppError> {
  const privateKey = keys.get(sealed.keyId);
  if (privateKey === undefined) {
    return err(
      new AppError('CONFIG_INVALID', 'The vault key for this credential is not configured', {
        details: { keyId: sealed.keyId },
      }),
    );
  }
  try {
    return ok(privateDecrypt(oaep(privateKey), sealed.wrappedKey));
  } catch {
    return err(integrityFailure());
  }
}

/** Deliberately vague: which check failed is not something to tell a caller (or an attacker). */
function integrityFailure(): AppError {
  return new AppError('INTERNAL', 'A stored credential failed its integrity check');
}

/**
 * Decrypts a sealed secret. Fails if the key is unknown, the data key does not unwrap, or the
 * ciphertext, IV, tag or binding (`aad`) were changed.
 */
export function open(
  sealed: SealedSecret,
  aad: Uint8Array,
  keys: VaultPrivateKeys,
): Result<string, AppError> {
  const dataKey = unwrapDataKey(sealed, keys);
  if (!dataKey.ok) return dataKey;
  try {
    const decipher = createDecipheriv(CIPHER, dataKey.value, sealed.iv, {
      authTagLength: TAG_BYTES,
    });
    decipher.setAAD(aad);
    decipher.setAuthTag(sealed.authTag);
    return ok(
      Buffer.concat([decipher.update(sealed.ciphertext), decipher.final()]).toString('utf8'),
    );
  } catch {
    return err(integrityFailure());
  } finally {
    dataKey.value.fill(0);
  }
}

/**
 * Moves a secret to another vault key without decrypting the secret itself: only the data key is
 * unwrapped and wrapped again. The ciphertext, IV and tag stay the same.
 */
export function rewrap(
  sealed: SealedSecret,
  keys: VaultPrivateKeys,
  to: VaultPublicKey,
): Result<SealedSecret, AppError> {
  const dataKey = unwrapDataKey(sealed, keys);
  if (!dataKey.ok) return dataKey;
  try {
    return ok({
      ...sealed,
      keyId: to.keyId,
      wrappedKey: publicEncrypt(oaep(to.key), dataKey.value),
    });
  } finally {
    dataKey.value.fill(0);
  }
}
