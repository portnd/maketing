import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  type KeyObject,
} from 'node:crypto';
import { AppError, err, ok, type Result } from '@agency-os/kernel';
import { z } from 'zod';
import type { VaultPrivateKeys, VaultPublicKey } from './envelope.js';

/** NIST SP 800-57: 3072-bit RSA for protection beyond 2030. */
export const MIN_MODULUS_BITS = 3072;
const KEY_ID = /^[A-Za-z0-9_-]{1,64}$/;

function invalid(message: string): AppError {
  return new AppError('CONFIG_INVALID', `Invalid vault key configuration: ${message}`);
}

function checkRsa(key: KeyObject, keyId: string): Result<KeyObject, AppError> {
  if (key.asymmetricKeyType !== 'rsa') return err(invalid(`key ${keyId} is not an RSA key`));
  const bits = Number(key.asymmetricKeyDetails?.modulusLength);
  if (!(bits >= MIN_MODULUS_BITS)) {
    return err(
      invalid(
        `key ${keyId} has ${String(bits)} bits; at least ${String(MIN_MODULUS_BITS)} are required`,
      ),
    );
  }
  return ok(key);
}

/**
 * Parses `id:base64der[,id:base64der…]`: the format of the VAULT_PUBLIC_KEYS (SPKI DER) and
 * VAULT_PRIVATE_KEYS (PKCS#8 DER) settings. Error messages name key ids, never key material.
 */
function parseKeyList(
  value: string,
  load: (der: Buffer) => KeyObject,
): Result<ReadonlyMap<string, KeyObject>, AppError> {
  const malformed = () => err(invalid('expected entries of the form <key id>:<base64 DER>'));
  const keys = new Map<string, KeyObject>();
  for (const entry of value.split(',')) {
    const separator = entry.indexOf(':');
    if (separator === -1) return malformed();
    const keyId = entry.slice(0, separator).trim();
    const encoded = entry.slice(separator + 1).trim();
    if (!KEY_ID.test(keyId) || encoded === '') return malformed();
    if (keys.has(keyId)) return err(invalid(`key ${keyId} appears twice`));
    let key: KeyObject;
    try {
      key = load(Buffer.from(encoded, 'base64'));
    } catch {
      return err(invalid(`key ${keyId} could not be read`));
    }
    const checked = checkRsa(key, keyId);
    if (!checked.ok) return checked;
    keys.set(keyId, checked.value);
  }
  return ok(keys);
}

export function parsePublicKeys(value: string): Result<ReadonlyMap<string, KeyObject>, AppError> {
  return parseKeyList(value, (der) => createPublicKey({ key: der, format: 'der', type: 'spki' }));
}

export function parsePrivateKeys(value: string): Result<VaultPrivateKeys, AppError> {
  return parseKeyList(value, (der) => createPrivateKey({ key: der, format: 'der', type: 'pkcs8' }));
}

/** The key new secrets are sealed with: the active id must be one of the configured keys. */
export function activePublicKey(
  keys: ReadonlyMap<string, KeyObject>,
  activeKeyId: string,
): Result<VaultPublicKey, AppError> {
  const key = keys.get(activeKeyId);
  return key === undefined
    ? err(invalid(`active key ${activeKeyId} is not among the configured keys`))
    : ok({ keyId: activeKeyId, key });
}

/** Zod schemas for application configs (the API seals, the worker opens). */
export const vaultPublicKeysSchema = z.string().transform((value, context) => {
  const parsed = parsePublicKeys(value);
  if (!parsed.ok) {
    context.addIssue({ code: 'custom', message: parsed.error.message });
    return z.NEVER;
  }
  return parsed.value;
});

export const vaultPrivateKeysSchema = z.string().transform((value, context) => {
  const parsed = parsePrivateKeys(value);
  if (!parsed.ok) {
    context.addIssue({ code: 'custom', message: parsed.error.message });
    return z.NEVER;
  }
  return parsed.value;
});

export interface GeneratedVaultKey {
  readonly keyId: string;
  /** Base64 SPKI DER: the value for VAULT_PUBLIC_KEYS. */
  readonly publicKey: string;
  /** Base64 PKCS#8 DER: the value for VAULT_PRIVATE_KEYS. Worker only. */
  readonly privateKey: string;
}

/** A new RSA-3072 vault key pair, encoded for configuration. */
export function generateVaultKey(keyId: string): GeneratedVaultKey {
  if (!KEY_ID.test(keyId)) throw new RangeError('key id must match [A-Za-z0-9_-]{1,64}');
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: MIN_MODULUS_BITS });
  return {
    keyId,
    publicKey: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
    privateKey: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
  };
}
