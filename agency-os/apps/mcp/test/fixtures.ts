import { exportJWK, generateKeyPair, SignJWT, createLocalJWKSet, type JWTVerifyGetKey } from 'jose';
import type { AgencyApi } from '../src/api.js';

export const ISSUER = 'https://login.example.test/realms/agency-os';
export const AUDIENCE = 'agency-os-api';
export const TENANT = '01938f3e-0000-7000-8000-000000000001';
export const BRAND = '01938f3e-0000-7000-8000-000000000003';

/** A signing key and its JWKS, like a Keycloak realm's. */
export async function testIssuer(): Promise<{
  keys: JWTVerifyGetKey;
  token: (
    claims?: Record<string, unknown>,
    options?: { expiresIn?: string; audience?: string; issuer?: string },
  ) => Promise<string>;
}> {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'test', alg: 'RS256', use: 'sig' };
  return {
    keys: createLocalJWKSet({ keys: [jwk] }),
    token: (claims = {}, options = {}) =>
      new SignJWT({ ...claims })
        .setProtectedHeader({ alg: 'RS256', kid: 'test' })
        .setIssuer(options.issuer ?? ISSUER)
        .setAudience(options.audience ?? AUDIENCE)
        .setSubject('user-1')
        .setIssuedAt()
        .setExpirationTime(options.expiresIn ?? '5m')
        .sign(privateKey),
  };
}

/** Records calls; answers with fixed data. */
export function fakeApi(): AgencyApi & { calls: { method: string; args: unknown[] }[] } {
  const calls: { method: string; args: unknown[] }[] = [];
  const record = <T>(method: string, args: unknown[], value: T) => {
    calls.push({ method, args });
    return Promise.resolve(value);
  };
  return {
    calls,
    workspaces: (...args) =>
      record('workspaces', args, [
        { tenantId: TENANT, tenantName: 'Sound Healing', role: 'agency_owner' },
      ]),
    brands: (...args) => record('brands', args, [{ id: BRAND, name: 'บ้านเสียงบำบัด' }]),
    dataConnections: (...args) =>
      record('dataConnections', args, [
        {
          id: '01938f3e-0000-7000-8000-0000000000c1',
          provider: 'search_console',
          externalAccount: 'sc-domain:example.com',
          status: 'active',
          historyStart: '2025-08-01',
          syncedThrough: '2026-11-28',
        },
        {
          id: '01938f3e-0000-7000-8000-0000000000c2',
          provider: 'ga4',
          externalAccount: 'properties/1',
          status: 'active',
          historyStart: '2025-10-01',
        },
      ]),
    marketingDaily: (...args) =>
      record('marketingDaily', args, [
        {
          date: '2026-11-01',
          searchClicks: 31,
          searchImpressions: 1200,
          sessions: 107,
          engagedSessions: 55,
          keyEvents: 2,
          revenueMinor: 350000,
          currency: 'THB',
        },
      ]),
    seoPageTwo: (...args) =>
      record('seoPageTwo', args, {
        window: { start: '2026-11-01', end: '2026-11-28' },
        targetPosition: 5,
        items: [
          {
            query: 'sound bath กรุงเทพ',
            page: 'https://example.com/a',
            clicks: 2,
            impressions: 400,
            ctr: 0.005,
            position: 13.2,
            potentialClicks: 26,
          },
        ],
      }),
  };
}
