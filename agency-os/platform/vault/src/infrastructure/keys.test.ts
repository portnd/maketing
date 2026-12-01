import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  activePublicKey,
  generateVaultKey,
  parsePrivateKeys,
  parsePublicKeys,
  vaultPrivateKeysSchema,
  vaultPublicKeysSchema,
} from './keys.js';

const k1 = generateVaultKey('k1');
const k2 = generateVaultKey('k-2_b');

function der(type: 'rsa2048' | 'ec') {
  const pair =
    type === 'ec'
      ? generateKeyPairSync('ec', { namedCurve: 'P-256' })
      : generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    publicKey: pair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
    privateKey: pair.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
  };
}

describe('vault key configuration', () => {
  it('parses several keys by id', () => {
    const parsed = parsePublicKeys(`k1:${k1.publicKey}, k-2_b:${k2.publicKey}`);
    expect(parsed.ok && [...parsed.value.keys()]).toEqual(['k1', 'k-2_b']);
    const privates = parsePrivateKeys(`k1:${k1.privateKey}`);
    expect(privates.ok && privates.value.get('k1')?.type).toBe('private');
  });

  it.each([
    ['an entry without an id', `:${k1.publicKey}`, 'expected entries'],
    ['an entry without a key', 'k1:', 'expected entries'],
    ['an id with spaces', `my key:${k1.publicKey}`, 'expected entries'],
    ['a duplicate id', `k1:${k1.publicKey},k1:${k2.publicKey}`, 'appears twice'],
    ['garbage', 'k1:bm90IGEga2V5', 'could not be read'],
    ['a private key where a public one belongs', `k1:${k1.privateKey}`, 'could not be read'],
    ['an RSA-2048 key', `k1:${der('rsa2048').publicKey}`, 'at least 3072'],
    ['an elliptic-curve key', `k1:${der('ec').publicKey}`, 'not an RSA key'],
  ])('rejects %s', (_case, value, message) => {
    const parsed = parsePublicKeys(value);
    expect(parsed).toMatchObject({
      ok: false,
      error: { code: 'CONFIG_INVALID', message: expect.stringContaining(message) as string },
    });
    expect(JSON.stringify(parsed)).not.toContain(k1.publicKey.slice(0, 20));
  });

  it('rejects a small private key too', () => {
    expect(parsePrivateKeys(`k1:${der('rsa2048').privateKey}`).ok).toBe(false);
  });

  it('selects the active key, or says which id is missing', () => {
    const keys = parsePublicKeys(`k1:${k1.publicKey}`);
    if (!keys.ok) throw keys.error;
    expect(activePublicKey(keys.value, 'k1')).toMatchObject({ ok: true, value: { keyId: 'k1' } });
    expect(activePublicKey(keys.value, 'k9')).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining('active key k9') as string },
    });
  });

  it('validates through the config schemas', () => {
    expect(vaultPublicKeysSchema.safeParse(`k1:${k1.publicKey}`).success).toBe(true);
    expect(vaultPrivateKeysSchema.safeParse(`k1:${k1.privateKey}`).success).toBe(true);
    const bad = vaultPublicKeysSchema.safeParse('nope');
    expect(bad.success).toBe(false);
    expect(vaultPrivateKeysSchema.safeParse('nope').success).toBe(false);
  });

  it('generates RSA-3072 key pairs with a valid id only', () => {
    expect(Buffer.from(k1.publicKey, 'base64').length).toBeGreaterThan(400);
    expect(() => generateVaultKey('bad id')).toThrow(RangeError);
  });
});
