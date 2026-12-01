import { createPrivateKey, createPublicKey } from 'node:crypto';
import fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
import { open, rewrap, seal, type VaultPrivateKeys, type VaultPublicKey } from './envelope.js';
import { generateVaultKey } from './keys.js';

const AAD = new TextEncoder().encode(
  'agency-os/vault/v1\u001ftenant\u001fcredential\u001fmeta\u001fread',
);
const OTHER_AAD = new TextEncoder().encode(
  'agency-os/vault/v1\u001fother\u001fcredential\u001fmeta\u001fread',
);

function load(keyId: string) {
  const generated = generateVaultKey(keyId);
  const publicKey: VaultPublicKey = {
    keyId,
    key: createPublicKey({
      key: Buffer.from(generated.publicKey, 'base64'),
      format: 'der',
      type: 'spki',
    }),
  };
  const privateKey = createPrivateKey({
    key: Buffer.from(generated.privateKey, 'base64'),
    format: 'der',
    type: 'pkcs8',
  });
  return { publicKey, privateKey };
}

describe('envelope encryption', () => {
  let first: ReturnType<typeof load>;
  let second: ReturnType<typeof load>;
  let keys: VaultPrivateKeys;

  beforeAll(() => {
    first = load('k1');
    second = load('k2');
    keys = new Map([
      ['k1', first.privateKey],
      ['k2', second.privateKey],
    ]);
  });

  it('round-trips a secret, including non-ASCII text', () => {
    const plaintext = 'EAAG-token-ภาษาไทย-🔑';
    const sealed = seal(plaintext, AAD, first.publicKey);
    expect(sealed.keyId).toBe('k1');
    expect(sealed.iv).toHaveLength(12);
    expect(sealed.authTag).toHaveLength(16);
    expect(sealed.wrappedKey).toHaveLength(384);
    expect(sealed.ciphertext.toString('utf8')).not.toContain('EAAG');
    expect(open(sealed, AAD, keys)).toEqual({ ok: true, value: plaintext });
  });

  it('uses a fresh data key and IV every time', () => {
    const one = seal('same', AAD, first.publicKey);
    const two = seal('same', AAD, first.publicKey);
    expect(one.iv.equals(two.iv)).toBe(false);
    expect(one.wrappedKey.equals(two.wrappedKey)).toBe(false);
    expect(one.ciphertext.equals(two.ciphertext)).toBe(false);
  });

  it('round-trips any string', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 500, unit: 'binary' }), (secret) => {
        expect(open(seal(secret, AAD, first.publicKey), AAD, keys)).toEqual({
          ok: true,
          value: secret,
        });
      }),
      { numRuns: 25 },
    );
  });

  it.each([
    ['ciphertext', 'ciphertext'],
    ['auth tag', 'authTag'],
    ['IV', 'iv'],
    ['wrapped key', 'wrappedKey'],
  ] as const)('fails the integrity check when the %s is altered', (_name, field) => {
    const sealed = seal('secret-value', AAD, first.publicKey);
    const altered = Buffer.from(sealed[field]);
    altered[0] = (altered[0] ?? 0) ^ 0xff;
    const result = open({ ...sealed, [field]: altered }, AAD, keys);
    expect(result).toMatchObject({ ok: false, error: { code: 'INTERNAL' } });
    expect(JSON.stringify(result)).not.toContain('secret-value');
  });

  it('does not decrypt under another binding (a row copied elsewhere)', () => {
    const sealed = seal('secret-value', AAD, first.publicKey);
    expect(open(sealed, OTHER_AAD, keys)).toMatchObject({ ok: false, error: { code: 'INTERNAL' } });
  });

  it('reports a key that is not configured', () => {
    const sealed = seal('secret-value', AAD, first.publicKey);
    expect(open(sealed, AAD, new Map([['k2', second.privateKey]]))).toMatchObject({
      ok: false,
      error: { code: 'CONFIG_INVALID', details: { keyId: 'k1' } },
    });
  });

  it('does not decrypt with the wrong private key under the same id', () => {
    const sealed = seal('secret-value', AAD, first.publicKey);
    expect(open(sealed, AAD, new Map([['k1', second.privateKey]]))).toMatchObject({
      ok: false,
      error: { code: 'INTERNAL' },
    });
  });

  it('moves a secret to a new key without changing its ciphertext', () => {
    const sealed = seal('secret-value', AAD, first.publicKey);
    const moved = rewrap(sealed, keys, second.publicKey);
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    expect(moved.value.keyId).toBe('k2');
    expect(moved.value.ciphertext.equals(sealed.ciphertext)).toBe(true);
    expect(moved.value.wrappedKey.equals(sealed.wrappedKey)).toBe(false);
    expect(open(moved.value, AAD, new Map([['k2', second.privateKey]]))).toEqual({
      ok: true,
      value: 'secret-value',
    });
  });

  it('cannot rewrap without the old private key', () => {
    const sealed = seal('secret-value', AAD, first.publicKey);
    expect(rewrap(sealed, new Map(), second.publicKey)).toMatchObject({
      ok: false,
      error: { code: 'CONFIG_INVALID' },
    });
  });

  it('fails cleanly when the wrapped key does not unwrap during a rewrap', () => {
    const sealed = seal('secret-value', AAD, first.publicKey);
    const corrupt = { ...sealed, wrappedKey: Buffer.alloc(384, 1) };
    expect(rewrap(corrupt, keys, second.publicKey)).toMatchObject({
      ok: false,
      error: { code: 'INTERNAL' },
    });
  });
});
