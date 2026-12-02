/**
 * Data keys are wiped from memory as soon as they have been used, on success and on failure, so
 * a heap dump or a reused buffer never holds one. node:crypto is wrapped (not replaced) to see the
 * buffers the envelope gets back from it.
 */
import * as crypto from 'node:crypto';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { open, rewrap, seal, type VaultPrivateKeys, type VaultPublicKey } from './envelope.js';
import { generateVaultKey } from './keys.js';

vi.mock('node:crypto', async (importOriginal) => {
  const actual = await importOriginal<typeof crypto>();
  return {
    ...actual,
    randomBytes: vi.fn(actual.randomBytes),
    privateDecrypt: vi.fn(actual.privateDecrypt),
  };
});

const { createPrivateKey, createPublicKey } = crypto;
const AAD = new TextEncoder().encode('agency-os/vault/v1\u001ft\u001fc\u001fmeta\u001fread');

function load(keyId: string): { publicKey: VaultPublicKey; keys: VaultPrivateKeys } {
  const generated = generateVaultKey(keyId);
  return {
    publicKey: {
      keyId,
      key: createPublicKey({
        key: Buffer.from(generated.publicKey, 'base64'),
        format: 'der',
        type: 'spki',
      }),
    },
    keys: new Map([
      [
        keyId,
        createPrivateKey({
          key: Buffer.from(generated.privateKey, 'base64'),
          format: 'der',
          type: 'pkcs8',
        }),
      ],
    ]),
  };
}

/** The buffers the most recent calls of a wrapped node:crypto function returned. */
function returned(fn: unknown): Buffer[] {
  return vi.mocked(fn as () => Buffer).mock.results.map((result) => result.value as Buffer);
}

const zeroed = (buffer: Buffer | undefined) =>
  buffer?.length === 32 && buffer.every((byte) => byte === 0);

describe('data key hygiene', () => {
  let k1: ReturnType<typeof load>;
  let k2: ReturnType<typeof load>;

  beforeAll(() => {
    k1 = load('k1');
    k2 = load('k2');
  });

  afterEach(() => {
    vi.mocked(crypto.randomBytes).mockClear();
    vi.mocked(crypto.privateDecrypt).mockClear();
  });

  it('wipes the data key after sealing, and keeps the IV it returns', () => {
    const sealed = seal('secret-value', AAD, k1.publicKey);
    const [dataKey, iv] = returned(crypto.randomBytes);
    expect(zeroed(dataKey)).toBe(true);
    expect(iv).toBe(sealed.iv);
    expect(open(sealed, AAD, k1.keys)).toEqual({ ok: true, value: 'secret-value' });
  });

  it('wipes the unwrapped data key after opening', () => {
    const sealed = seal('secret-value', AAD, k1.publicKey);
    expect(open(sealed, AAD, k1.keys)).toEqual({ ok: true, value: 'secret-value' });
    expect(returned(crypto.privateDecrypt).map(zeroed)).toEqual([true]);
  });

  it('wipes the unwrapped data key when the ciphertext fails its integrity check', () => {
    const sealed = seal('secret-value', AAD, k1.publicKey);
    const ciphertext = Buffer.from(sealed.ciphertext);
    ciphertext[0] = (ciphertext[0] ?? 0) ^ 0xff;
    expect(open({ ...sealed, ciphertext }, AAD, k1.keys)).toMatchObject({ ok: false });
    expect(returned(crypto.privateDecrypt).map(zeroed)).toEqual([true]);
  });

  it('wipes the unwrapped data key after rewrapping it', () => {
    const sealed = seal('secret-value', AAD, k1.publicKey);
    const moved = rewrap(sealed, k1.keys, k2.publicKey);
    if (!moved.ok) throw moved.error;
    expect(returned(crypto.privateDecrypt).map(zeroed)).toEqual([true]);
    expect(open(moved.value, AAD, k2.keys)).toEqual({ ok: true, value: 'secret-value' });
  });
});
