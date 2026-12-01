import { generateKeyPairSync } from 'node:crypto';
import { Secret } from '@agency-os/config';
import { ManualClock } from '@agency-os/testing';
import { decodeProtectedHeader, importSPKI, jwtVerify } from 'jose';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  createGoogleTokenProvider,
  GOOGLE_TOKEN_URL,
  parseServiceAccountKey,
  SCOPES,
  type ServiceAccountKey,
} from './google-service-account.js';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const PRIVATE_PEM = privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
const PUBLIC_PEM = publicKey.export({ format: 'pem', type: 'spki' }).toString();
const KEY_FILE = JSON.stringify({
  type: 'service_account',
  project_id: 'agency-os',
  private_key_id: 'abc123',
  private_key: PRIVATE_PEM,
  client_email: 'agency-os-sync@agency-os.iam.gserviceaccount.com',
});

function key(): ServiceAccountKey {
  const parsed = parseServiceAccountKey(KEY_FILE);
  if (!parsed.ok) throw parsed.error;
  return parsed.value;
}

describe('parseServiceAccountKey', () => {
  it('reads the email, key id and key, keeping the key secret', () => {
    const parsed = key();
    expect(parsed.clientEmail).toBe('agency-os-sync@agency-os.iam.gserviceaccount.com');
    expect(parsed.privateKeyId).toBe('abc123');
    expect(JSON.stringify(parsed)).not.toContain('PRIVATE KEY');
  });

  it.each([
    ['not JSON', '{', 'not JSON'],
    [
      'another credential type',
      JSON.stringify({ type: 'authorized_user' }),
      'not a service account',
    ],
    [
      'a key without a private key',
      JSON.stringify({ type: 'service_account', client_email: 'a@b.co' }),
      'not a service account',
    ],
  ])('rejects %s without quoting it', (_case, json, message) => {
    const parsed = parseServiceAccountKey(json);
    expect(parsed).toMatchObject({
      ok: false,
      error: { code: 'CONFIG_INVALID', message: expect.stringContaining(message) as string },
    });
    expect(JSON.stringify(parsed)).not.toContain('authorized_user');
  });
});

describe('createGoogleTokenProvider', () => {
  let clock: ManualClock;
  let requests: { url: string; body: URLSearchParams }[];
  let reply: () => Response;

  beforeEach(() => {
    clock = new ManualClock('2026-12-01T03:00:00Z');
    requests = [];
    reply = () =>
      Response.json({ access_token: 'test-access-token', expires_in: 3599, token_type: 'Bearer' });
  });

  const fakeFetch: typeof fetch = (input, init) => {
    const body = init?.body;
    requests.push({
      url: input instanceof Request ? input.url : input.toString(),
      body: new URLSearchParams(
        body instanceof URLSearchParams || typeof body === 'string' ? body : '',
      ),
    });
    return Promise.resolve(reply());
  };

  const provider = () =>
    createGoogleTokenProvider({
      key: key(),
      scopes: [SCOPES.searchConsole, SCOPES.analytics],
      clock,
      fetch: fakeFetch,
    });

  it('exchanges an RS256 assertion with the documented claims for an access token', async () => {
    const token = await provider().accessToken();
    expect(token.ok && token.value.reveal()).toBe('test-access-token');
    const [request] = requests;
    expect(request?.url).toBe(GOOGLE_TOKEN_URL);
    expect(request?.body.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer');

    const assertion = request?.body.get('assertion') ?? '';
    expect(decodeProtectedHeader(assertion)).toEqual({ alg: 'RS256', typ: 'JWT', kid: 'abc123' });
    const { payload } = await jwtVerify(assertion, await importSPKI(PUBLIC_PEM, 'RS256'), {
      currentDate: clock.now(),
      audience: GOOGLE_TOKEN_URL,
      issuer: 'agency-os-sync@agency-os.iam.gserviceaccount.com',
    });
    expect(payload['scope']).toBe(`${SCOPES.searchConsole} ${SCOPES.analytics}`);
    expect((payload.exp ?? 0) - (payload.iat ?? 0)).toBe(3600);
  });

  it('reuses the token until a minute before it expires', async () => {
    const tokens = provider();
    await tokens.accessToken();
    clock.advance(3599_000 - 61_000);
    await tokens.accessToken();
    expect(requests).toHaveLength(1);
    clock.advance(2_000);
    await tokens.accessToken();
    expect(requests).toHaveLength(2);
  });

  it.each([
    [429, 'RATE_LIMITED'],
    [503, 'DEPENDENCY_UNAVAILABLE'],
    [400, 'CONFIG_INVALID'],
    [401, 'CONFIG_INVALID'],
  ])('maps a %i from the token endpoint to %s', async (status, code) => {
    reply = () => Response.json({ error: 'invalid_grant' }, { status });
    expect(await provider().accessToken()).toMatchObject({ ok: false, error: { code } });
  });

  it('treats an unexpected token response as a provider failure', async () => {
    reply = () => Response.json({ token: 'x' });
    expect(await provider().accessToken()).toMatchObject({
      ok: false,
      error: { code: 'DEPENDENCY_UNAVAILABLE' },
    });
    reply = () => new Response('<html>', { status: 200 });
    expect(await provider().accessToken()).toMatchObject({
      ok: false,
      error: { code: 'DEPENDENCY_UNAVAILABLE' },
    });
  });

  it('reports an unreachable endpoint', async () => {
    const tokens = createGoogleTokenProvider({
      key: key(),
      scopes: [SCOPES.searchConsole],
      clock,
      fetch: () => Promise.reject(new TypeError('fetch failed')),
    });
    expect(await tokens.accessToken()).toMatchObject({
      ok: false,
      error: { code: 'DEPENDENCY_UNAVAILABLE' },
    });
  });

  it('reports a key that cannot sign', async () => {
    const broken: ServiceAccountKey = {
      ...key(),
      privateKeyId: undefined,
      privateKey: new Secret('-----BEGIN PRIVATE KEY-----\nnope\n-----END PRIVATE KEY-----'),
    };
    const tokens = createGoogleTokenProvider({
      key: broken,
      scopes: [SCOPES.searchConsole],
      clock,
      fetch: fakeFetch,
    });
    expect(await tokens.accessToken()).toMatchObject({
      ok: false,
      error: { code: 'CONFIG_INVALID' },
    });
    expect(requests).toEqual([]);
  });

  it('omits the key id header when the key file has none', async () => {
    const withoutId: ServiceAccountKey = { ...key(), privateKeyId: undefined };
    await createGoogleTokenProvider({
      key: withoutId,
      scopes: [SCOPES.searchConsole],
      clock,
      fetch: fakeFetch,
      tokenUrl: 'https://token.test/',
    }).accessToken();
    expect(requests[0]?.url).toBe('https://token.test/');
    expect(decodeProtectedHeader(requests[0]?.body.get('assertion') ?? '')).toEqual({
      alg: 'RS256',
      typ: 'JWT',
    });
  });
});
