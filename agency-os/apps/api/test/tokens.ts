import {
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
  SignJWT,
  type JWTPayload,
  type JWTVerifyGetKey,
} from 'jose';

export const ISSUER = 'https://idp.test.agency-os.local/';
export const AUDIENCE = 'agency-os-api';
export const NOW = new Date('2026-12-01T03:00:00.000Z');

export interface TestIssuer {
  readonly keys: JWTVerifyGetKey;
  sign(
    claims?: JWTPayload & { sub?: string },
    options?: { expiresInSeconds?: number; alg?: 'ES256' },
  ): Promise<string>;
}

/** A local OIDC issuer: real ES256 keys, real signatures, no network. */
export async function createTestIssuer(): Promise<TestIssuer> {
  const { publicKey, privateKey } = await generateKeyPair('ES256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'test-key-1', alg: 'ES256', use: 'sig' };
  const keys = createLocalJWKSet({ keys: [jwk] });

  return {
    keys,
    sign: (claims = {}, options = {}) => {
      const iat = Math.floor(NOW.getTime() / 1000);
      // Defaults first so a test can override any registered claim (iss, aud, sub).
      return new SignJWT({ iss: ISSUER, aud: AUDIENCE, sub: 'idp|user-1', ...claims })
        .setProtectedHeader({ alg: options.alg ?? 'ES256', kid: 'test-key-1' })
        .setIssuedAt(iat)
        .setExpirationTime(iat + (options.expiresInSeconds ?? 600))
        .sign(privateKey);
    },
  };
}
