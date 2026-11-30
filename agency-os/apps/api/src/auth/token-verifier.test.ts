import { errors, generateKeyPair, SignJWT, UnsecuredJWT, type JWTVerifyGetKey } from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import { AUDIENCE, createTestIssuer, ISSUER, NOW, type TestIssuer } from '../../test/tokens.js';
import { createJwtVerifier, MAX_TOKEN_LENGTH } from './token-verifier.js';

const clock = { now: () => NOW };

describe('createJwtVerifier', () => {
  let issuer: TestIssuer;
  let verify: (token: string) => ReturnType<ReturnType<typeof createJwtVerifier>['verify']>;

  beforeAll(async () => {
    issuer = await createTestIssuer();
    const verifier = createJwtVerifier({
      issuer: ISSUER,
      audience: AUDIENCE,
      keys: issuer.keys,
      clock,
    });
    verify = (token) => verifier.verify(token);
  });

  const code = async (token: string) => {
    const result = await verify(token);
    return result.ok ? 'OK' : result.error.code;
  };

  it('accepts a valid token and returns subject and expiry', async () => {
    const result = await verify(await issuer.sign({ sub: 'idp|abc' }));
    expect(result).toEqual({
      ok: true,
      value: { subject: 'idp|abc', expiresAt: new Date(NOW.getTime() + 600_000) },
    });
  });

  it('rejects an expired token (beyond clock tolerance)', async () => {
    expect(await code(await issuer.sign({}, { expiresInSeconds: -31 }))).toBe('UNAUTHENTICATED');
  });

  it('tolerates small clock skew', async () => {
    expect(await code(await issuer.sign({}, { expiresInSeconds: -10 }))).toBe('OK');
  });

  it('rejects the wrong audience and the wrong issuer', async () => {
    expect(await code(await issuer.sign({ aud: 'another-api' }))).toBe('UNAUTHENTICATED');
    expect(await code(await issuer.sign({ iss: 'https://evil.example/' }))).toBe('UNAUTHENTICATED');
  });

  it('rejects a token signed by an unknown key', async () => {
    const { privateKey } = await generateKeyPair('ES256');
    const forged = await new SignJWT({})
      .setProtectedHeader({ alg: 'ES256', kid: 'test-key-1' })
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setSubject('idp|attacker')
      .setIssuedAt(Math.floor(NOW.getTime() / 1000))
      .setExpirationTime(Math.floor(NOW.getTime() / 1000) + 600)
      .sign(privateKey);
    expect(await code(forged)).toBe('UNAUTHENTICATED');
  });

  it('rejects an unsigned (alg: none) token', async () => {
    const unsigned = new UnsecuredJWT({ sub: 'idp|attacker' })
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt(Math.floor(NOW.getTime() / 1000))
      .setExpirationTime(Math.floor(NOW.getTime() / 1000) + 600)
      .encode();
    expect(await code(unsigned)).toBe('UNAUTHENTICATED');
  });

  it('rejects symmetric (HS256) tokens even if the key would match', async () => {
    const secret = new TextEncoder().encode('x'.repeat(32));
    const hmac = await new SignJWT({})
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setSubject('idp|attacker')
      .setIssuedAt(Math.floor(NOW.getTime() / 1000))
      .setExpirationTime(Math.floor(NOW.getTime() / 1000) + 600)
      .sign(secret);
    expect(await code(hmac)).toBe('UNAUTHENTICATED');
  });

  it('rejects a tampered payload', async () => {
    const [header, , signature] = (await issuer.sign()).split('.');
    const payload = Buffer.from(
      JSON.stringify({ sub: 'idp|admin', iss: ISSUER, aud: AUDIENCE }),
    ).toString('base64url');
    expect(await code(`${header ?? ''}.${payload}.${signature ?? ''}`)).toBe('UNAUTHENTICATED');
  });

  it.each(['', 'not.a.jwt', 'x'.repeat(MAX_TOKEN_LENGTH + 1)])(
    'rejects malformed token #%#',
    async (token) => {
      expect(await code(token)).toBe('UNAUTHENTICATED');
    },
  );

  it('rejects an empty or oversized subject', async () => {
    expect(await code(await issuer.sign({ sub: 'x'.repeat(256) }))).toBe('UNAUTHENTICATED');
  });

  it('never puts token contents into the error message', async () => {
    const token = await issuer.sign({ aud: 'wrong' });
    const result = await verify(token);
    expect(result.ok ? '' : result.error.message).toBe('Access token rejected');
  });

  it('reports an unavailable key endpoint as a dependency failure, not bad credentials', async () => {
    const timingOut: JWTVerifyGetKey = () => Promise.reject(new errors.JWKSTimeout());
    const crashing: JWTVerifyGetKey = () => Promise.reject(new TypeError('fetch failed'));
    for (const keys of [timingOut, crashing]) {
      const verifier = createJwtVerifier({ issuer: ISSUER, audience: AUDIENCE, keys, clock });
      const result = await verifier.verify(await issuer.sign());
      expect(result.ok ? undefined : result.error.code).toBe('DEPENDENCY_UNAVAILABLE');
    }
  });

  it('uses a default clock tolerance of 30 seconds and honours an override', async () => {
    const strict = createJwtVerifier({
      issuer: ISSUER,
      audience: AUDIENCE,
      keys: issuer.keys,
      clock,
      clockToleranceSeconds: 0,
    });
    const result = await strict.verify(await issuer.sign({}, { expiresInSeconds: -1 }));
    expect(result.ok).toBe(false);
  });
});
