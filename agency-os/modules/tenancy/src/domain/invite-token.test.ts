import fc from 'fast-check';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  encodeInviteToken,
  hashInviteToken,
  INVITE_TOKEN_BYTES,
  parseInviteToken,
} from './invite-token.js';

describe('invite tokens', () => {
  it('encodes 32 bytes as 43 base64url characters that parse back', () => {
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 32, maxLength: 32 }), (bytes) => {
        const token = encodeInviteToken(bytes);
        expect(token).toHaveLength(43);
        expect(parseInviteToken(token)).toEqual({ ok: true, value: token });
      }),
    );
  });

  it.each([0, 16, 31, 33, 64])('refuses to encode %i bytes', (length) => {
    expect(() => encodeInviteToken(new Uint8Array(length))).toThrow(RangeError);
  });

  it.each([
    '',
    'short',
    'a'.repeat(42),
    'a'.repeat(44),
    `${'a'.repeat(42)}=`,
    `${'a'.repeat(42)}+`,
  ])('answers a malformed token %j like an unknown one', (raw) => {
    const result = parseInviteToken(raw);
    expect(result.ok ? undefined : result.error.code).toBe('NOT_FOUND');
  });

  it('hashes with SHA-256 as lower-case hex, the form the database reads', () => {
    const token = encodeInviteToken(new Uint8Array(INVITE_TOKEN_BYTES).fill(7));
    expect(hashInviteToken(token)).toBe(createHash('sha256').update(token).digest('hex'));
    expect(hashInviteToken(token)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('gives different tokens different hashes', () => {
    fc.assert(
      fc.property(
        fc.uint8Array({ minLength: 32, maxLength: 32 }),
        fc.uint8Array({ minLength: 32, maxLength: 32 }),
        (a, b) => {
          fc.pre(Buffer.compare(Buffer.from(a), Buffer.from(b)) !== 0);
          expect(hashInviteToken(encodeInviteToken(a))).not.toBe(
            hashInviteToken(encodeInviteToken(b)),
          );
        },
      ),
    );
  });
});
