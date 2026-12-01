import { ManualClock } from '@agency-os/testing';
import { exportJWK, generateKeyPair, SignJWT, type CryptoKey } from 'jose';
import type { CustomFetch } from 'openid-client';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openIdProvider, type IdentityProvider } from './identity-provider';

const ISSUER = 'https://login.example/realms/agency-os';
const CLIENT_ID = 'agency-os-console';
const CLIENT_CREDENTIAL = 'test-only-client-credential';
const REDIRECT = new URL('https://app.example/auth/callback');

/** A minimal Keycloak: discovery, JWKS and a token endpoint that records its requests. */
class FakeKeycloak {
  readonly requests: { url: string; body: URLSearchParams; authorization: string | null }[] = [];
  discoveryCalls = 0;
  failDiscovery = false;
  tokenStatus = 200;
  nonce = 'unset';
  includeIdToken = true;
  expiresIn: number | undefined = 300;
  #privateKey!: CryptoKey;
  #jwk!: Record<string, unknown>;

  async init(): Promise<void> {
    const { privateKey, publicKey } = await generateKeyPair('RS256');
    this.#privateKey = privateKey;
    this.#jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
  }

  readonly fetch: CustomFetch = async (url, options) => {
    if (url === `${ISSUER}/.well-known/openid-configuration`) {
      this.discoveryCalls += 1;
      if (this.failDiscovery) return new Response('down', { status: 503 });
      return Response.json({
        issuer: ISSUER,
        authorization_endpoint: `${ISSUER}/protocol/openid-connect/auth`,
        token_endpoint: `${ISSUER}/protocol/openid-connect/token`,
        jwks_uri: `${ISSUER}/protocol/openid-connect/certs`,
        end_session_endpoint: `${ISSUER}/protocol/openid-connect/logout`,
        response_types_supported: ['code'],
        id_token_signing_alg_values_supported: ['RS256'],
        code_challenge_methods_supported: ['S256'],
      });
    }
    if (url === `${ISSUER}/protocol/openid-connect/certs`) {
      return Response.json({ keys: [this.#jwk] });
    }
    if (url === `${ISSUER}/protocol/openid-connect/token`) {
      const headers = new Headers(options.headers);
      this.requests.push({
        url,
        body:
          options.body instanceof URLSearchParams
            ? options.body
            : new URLSearchParams(typeof options.body === 'string' ? options.body : ''),
        authorization: headers.get('authorization'),
      });
      if (this.tokenStatus !== 200) {
        return Response.json({ error: 'invalid_grant' }, { status: this.tokenStatus });
      }
      const now = Math.floor(Date.now() / 1000);
      const idToken = await new SignJWT({ nonce: this.nonce })
        .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
        .setIssuer(ISSUER)
        .setSubject('user-sub-1')
        .setAudience(CLIENT_ID)
        .setIssuedAt(now)
        .setExpirationTime(now + 300)
        .sign(this.#privateKey);
      return Response.json({
        access_token: 'access-token',
        token_type: 'Bearer',
        ...(this.expiresIn === undefined ? {} : { expires_in: this.expiresIn }),
        refresh_token: 'refresh-token',
        ...(this.includeIdToken ? { id_token: idToken } : {}),
      });
    }
    return new Response('not found', { status: 404 });
  };
}

describe('openIdProvider (Keycloak through openid-client)', () => {
  const keycloak = new FakeKeycloak();
  let clock: ManualClock;
  let idp: IdentityProvider;

  beforeAll(async () => {
    await keycloak.init();
  });

  beforeEach(() => {
    keycloak.requests.length = 0;
    keycloak.discoveryCalls = 0;
    keycloak.failDiscovery = false;
    keycloak.tokenStatus = 200;
    keycloak.includeIdToken = true;
    keycloak.expiresIn = 300;
    clock = new ManualClock('2026-12-01T10:00:00Z');
    idp = openIdProvider({
      issuer: new URL(ISSUER),
      clientId: CLIENT_ID,
      clientSecret: CLIENT_CREDENTIAL,
      redirectUri: REDIRECT,
      clock,
      fetch: keycloak.fetch,
    });
  });

  async function callbackFor(state: string): Promise<URL> {
    const url = new URL(REDIRECT);
    url.searchParams.set('code', 'the-code');
    url.searchParams.set('state', state);
    return Promise.resolve(url);
  }

  it('starts a code flow with PKCE S256, state and nonce', async () => {
    const start = await idp.startLogin();
    const params = start.authorizationUrl.searchParams;
    expect(start.authorizationUrl.origin + start.authorizationUrl.pathname).toBe(
      `${ISSUER}/protocol/openid-connect/auth`,
    );
    expect(params.get('client_id')).toBe(CLIENT_ID);
    expect(params.get('response_type')).toBe('code');
    expect(params.get('redirect_uri')).toBe(REDIRECT.href);
    expect(params.get('scope')).toBe('openid');
    expect(params.get('code_challenge_method')).toBe('S256');
    expect(params.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(params.get('code_challenge')).not.toBe(start.codeVerifier);
    expect(params.get('state')).toBe(start.state);
    expect(params.get('nonce')).toBe(start.nonce);
    expect(params.has('client_secret')).toBe(false);
  });

  it('uses fresh random checks for every sign-in', async () => {
    const [first, second] = await Promise.all([idp.startLogin(), idp.startLogin()]);
    expect(first.state).not.toBe(second.state);
    expect(first.nonce).not.toBe(second.nonce);
    expect(first.codeVerifier).not.toBe(second.codeVerifier);
  });

  it('caches discovery across calls', async () => {
    await idp.startLogin();
    await idp.startLogin();
    expect(keycloak.discoveryCalls).toBe(1);
  });

  it('retries discovery after a failure instead of caching it', async () => {
    keycloak.failDiscovery = true;
    await expect(idp.startLogin()).rejects.toThrow();
    keycloak.failDiscovery = false;
    await expect(idp.startLogin()).resolves.toBeDefined();
    expect(keycloak.discoveryCalls).toBe(2);
  });

  it('exchanges the code with the verifier and client secret, and returns the subject', async () => {
    const start = await idp.startLogin();
    keycloak.nonce = start.nonce;
    const login = await idp.completeLogin(await callbackFor(start.state), start);
    expect(login.subject).toBe('user-sub-1');
    expect(login.tokens).toEqual({
      accessToken: 'access-token',
      accessTokenExpiresAt: Date.parse('2026-12-01T10:05:00Z'),
      refreshToken: 'refresh-token',
      idToken: expect.any(String) as string,
    });
    const [request] = keycloak.requests;
    expect(request?.body.get('grant_type')).toBe('authorization_code');
    expect(request?.body.get('code')).toBe('the-code');
    expect(request?.body.get('code_verifier')).toBe(start.codeVerifier);
    expect(request?.body.get('redirect_uri')).toBe(REDIRECT.href);
    // client_secret_basic: id and secret are form-encoded, then Base64 (RFC 6749 §2.3.1).
    const [scheme, encoded = ''] = (request?.authorization ?? '').split(' ');
    const [id = '', secret = ''] = Buffer.from(encoded, 'base64').toString().split(':');
    expect(scheme).toBe('Basic');
    expect([decodeURIComponent(id), decodeURIComponent(secret)]).toEqual([
      CLIENT_ID,
      CLIENT_CREDENTIAL,
    ]);
    expect(request?.body.has('client_secret')).toBe(false);
  });

  it('rejects a callback whose state does not match', async () => {
    const start = await idp.startLogin();
    keycloak.nonce = start.nonce;
    await expect(idp.completeLogin(await callbackFor('forged'), start)).rejects.toThrow();
    expect(keycloak.requests).toHaveLength(0);
  });

  it('rejects an ID token whose nonce does not match', async () => {
    const start = await idp.startLogin();
    keycloak.nonce = 'replayed';
    await expect(idp.completeLogin(await callbackFor(start.state), start)).rejects.toThrow();
  });

  it('rejects a token response without an ID token', async () => {
    const start = await idp.startLogin();
    keycloak.includeIdToken = false;
    await expect(idp.completeLogin(await callbackFor(start.state), start)).rejects.toThrow();
  });

  it('refreshes with the refresh grant', async () => {
    keycloak.nonce = 'ignored';
    const refreshed = await idp.refresh('old-refresh');
    expect(refreshed.accessToken).toBe('access-token');
    expect(refreshed.refreshToken).toBe('refresh-token');
    expect(keycloak.requests[0]?.body.get('grant_type')).toBe('refresh_token');
    expect(keycloak.requests[0]?.body.get('refresh_token')).toBe('old-refresh');
  });

  it('assumes a five-minute access token when the response has no expiry', async () => {
    keycloak.expiresIn = undefined;
    const refreshed = await idp.refresh('old-refresh');
    expect(refreshed.accessTokenExpiresAt).toBe(Date.parse('2026-12-01T10:05:00Z'));
  });

  it('fails a refresh the provider refuses', async () => {
    keycloak.tokenStatus = 400;
    await expect(idp.refresh('revoked')).rejects.toThrow();
  });

  it('builds an end-session URL with the ID token hint and where to return', async () => {
    const after = new URL('https://app.example/auth/signed-out');
    const url = await idp.logoutUrl('the-id-token', after);
    expect(url.origin + url.pathname).toBe(`${ISSUER}/protocol/openid-connect/logout`);
    expect(url.searchParams.get('id_token_hint')).toBe('the-id-token');
    expect(url.searchParams.get('post_logout_redirect_uri')).toBe(after.href);
    expect(url.searchParams.get('client_id')).toBe(CLIENT_ID);
  });

  it('builds an end-session URL without a hint when there is no ID token', async () => {
    const url = await idp.logoutUrl(undefined, new URL('https://app.example/auth/signed-out'));
    expect(url.searchParams.has('id_token_hint')).toBe(false);
  });

  it('accepts a plain-http issuer for local development', async () => {
    const local = 'http://localhost:8180/realms/agency-os';
    const fetch: CustomFetch = (url) =>
      Promise.resolve(
        url.endsWith('/.well-known/openid-configuration')
          ? Response.json({
              issuer: local,
              authorization_endpoint: `${local}/auth`,
              token_endpoint: `${local}/token`,
            })
          : new Response('', { status: 404 }),
      );
    const dev = openIdProvider({
      issuer: new URL(local),
      clientId: CLIENT_ID,
      clientSecret: CLIENT_CREDENTIAL,
      redirectUri: new URL('http://localhost:3000/auth/callback'),
      clock,
      fetch,
    });
    expect((await dev.startLogin()).authorizationUrl.href).toContain(`${local}/auth`);
  });
});
