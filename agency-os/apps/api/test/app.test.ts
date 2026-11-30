import { AppError, err } from '@agency-os/kernel';
import { z } from 'zod';
import { access } from '../src/http/access.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ALICE, createTestApi, TENANT_A, TENANT_B, type TestApi } from './fakes.js';

let api: TestApi;

beforeEach(async () => {
  api = await createTestApi();
});

afterEach(async () => {
  await api.app.close();
});

const bearer = async (subject = 'idp|alice') => ({
  authorization: `Bearer ${await api.tokenFor(subject)}`,
});

describe('health probes', () => {
  it('reports liveness without authentication', async () => {
    const response = await api.app.inject({ method: 'GET', url: '/health/live' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok' });
  });

  it('reports readiness from the dependency probe', async () => {
    expect((await api.app.inject({ method: 'GET', url: '/health/ready' })).statusCode).toBe(200);
    api.world.ready = false;
    const response = await api.app.inject({ method: 'GET', url: '/health/ready' });
    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ status: 'unavailable' });
  });
});

describe('cross-cutting HTTP behaviour', () => {
  it('sets strict security headers and disables caching', async () => {
    const response = await api.app.inject({ method: 'GET', url: '/health/live' });
    expect(response.headers['content-security-policy']).toContain("default-src 'none'");
    expect(response.headers).toMatchObject({
      'strict-transport-security': 'max-age=63072000; includeSubDomains; preload',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'cache-control': 'no-store',
    });
    expect(response.headers).not.toHaveProperty('x-powered-by');
  });

  it('generates a request id and echoes a well-formed upstream one', async () => {
    const generated = await api.app.inject({ method: 'GET', url: '/health/live' });
    expect(generated.headers['x-request-id']).toMatch(/^00000000-0000-7000-8000-/);

    const propagated = await api.app.inject({
      method: 'GET',
      url: '/health/live',
      headers: { 'x-request-id': 'alb-trace-1234' },
    });
    expect(propagated.headers['x-request-id']).toBe('alb-trace-1234');
  });

  it('replaces an unsafe upstream request id (log injection guard)', async () => {
    const response = await api.app.inject({
      method: 'GET',
      url: '/health/live',
      headers: { 'x-request-id': 'bad id\n{"level":"fatal"}' },
    });
    expect(response.headers['x-request-id']).toMatch(/^00000000-0000-7000-8000-/);
  });

  it('answers unknown routes with a 404 problem document', async () => {
    const response = await api.app.inject({ method: 'GET', url: '/v1/nope' });
    expect(response.statusCode).toBe(404);
    expect(response.headers['content-type']).toContain('application/problem+json');
    expect(response.json()).toMatchObject({ code: 'NOT_FOUND', status: 404 });
  });

  it('refuses to register a route that does not declare an access policy', () => {
    expect(() => api.app.get('/naked', () => 'exposed')).toThrow(/must declare config.access/);
  });

  it('publishes an OpenAPI 3.1 contract without the health probes', async () => {
    const response = await api.app.inject({ method: 'GET', url: '/openapi.json' });
    const document = response.json<{ openapi: string; paths: Record<string, unknown> }>();
    expect(document.openapi).toBe('3.1.0');
    expect(Object.keys(document.paths).sort()).toEqual([
      '/v1/me',
      '/v1/tenants/{tenantId}',
      '/v1/tenants/{tenantId}/audit/verification',
    ]);
  });
});

describe('authentication', () => {
  const expectUnauthenticated = async (headers: Record<string, string>) => {
    const response = await api.app.inject({ method: 'GET', url: '/v1/me', headers });
    expect(response.statusCode).toBe(401);
    expect(response.headers['content-type']).toContain('application/problem+json');
    expect(response.json()).toMatchObject({ code: 'UNAUTHENTICATED', status: 401 });
  };

  it('rejects a missing Authorization header', async () => {
    await expectUnauthenticated({});
  });

  it.each(['Basic dXNlcjpwYXNz', 'Bearer', 'Bearer not-a-jwt', 'bearer a.b.c'])(
    'rejects malformed credentials %j',
    async (authorization) => {
      await expectUnauthenticated({ authorization });
    },
  );

  it('rejects a token from an untrusted signer', async () => {
    const other = await createTestApi();
    try {
      await expectUnauthenticated({ authorization: `Bearer ${await other.tokenFor('idp|alice')}` });
    } finally {
      await other.app.close();
    }
  });

  it('treats unknown and disabled users exactly like bad tokens', async () => {
    await expectUnauthenticated(await bearer('idp|stranger'));
    await expectUnauthenticated(await bearer('idp|disabled'));
  });

  it('returns 503 when the identity provider keys are unavailable', async () => {
    const down = await createTestApi({
      tokenVerifier: {
        verify: () => Promise.resolve(err(new AppError('DEPENDENCY_UNAVAILABLE', 'jwks down'))),
      },
    });
    try {
      const response = await down.app.inject({
        method: 'GET',
        url: '/v1/me',
        headers: { authorization: 'Bearer a.b.c' },
      });
      expect(response.statusCode).toBe(503);
      expect(response.json()).toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
    } finally {
      await down.app.close();
    }
  });

  it('never writes the bearer token to the logs', async () => {
    const headers = await bearer();
    await api.app.inject({ method: 'GET', url: '/v1/me', headers });
    const token = headers.authorization.slice('Bearer '.length);
    expect(JSON.stringify(api.logs)).not.toContain(token);
  });
});

describe('GET /v1/me', () => {
  it('returns the caller and their memberships', async () => {
    const response = await api.app.inject({
      method: 'GET',
      url: '/v1/me',
      headers: await bearer(),
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      userId: ALICE,
      memberships: [{ tenantId: TENANT_A, tenantName: 'Sound Healing', role: 'strategist' }],
    });
  });

  it('fails closed with a generic 500 when the response would violate its schema', async () => {
    api.world.memberships = [{ tenantId: TENANT_A, tenantName: 'X', role: 'root' as 'ops' }];
    const response = await api.app.inject({
      method: 'GET',
      url: '/v1/me',
      headers: await bearer(),
    });
    expect(response.statusCode).toBe(500);
    expect(response.json()).toMatchObject({ code: 'INTERNAL' });
  });
});

describe('tenant authorization', () => {
  it('returns the tenant to a member with tenant.read', async () => {
    const response = await api.app.inject({
      method: 'GET',
      url: `/v1/tenants/${TENANT_A}`,
      headers: await bearer(),
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      id: TENANT_A,
      slug: 'sound-healing',
      name: 'Sound Healing',
      status: 'active',
    });
  });

  it('answers 404 — not 403 — for tenants the caller is not a member of', async () => {
    const response = await api.app.inject({
      method: 'GET',
      url: `/v1/tenants/${TENANT_B}`,
      headers: await bearer(),
    });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ code: 'NOT_FOUND' });
  });

  it('answers 403 when the role lacks the permission', async () => {
    const response = await api.app.inject({
      method: 'GET',
      url: `/v1/tenants/${TENANT_A}/audit/verification`,
      headers: await bearer(),
    });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ code: 'FORBIDDEN' });
  });

  it('allows audit verification for a role that holds audit.verify', async () => {
    api.world.roles.set(`${ALICE}:${TENANT_A}`, 'client_admin');
    const response = await api.app.inject({
      method: 'GET',
      url: `/v1/tenants/${TENANT_A}/audit/verification`,
      headers: await bearer(),
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ verified: true, lastVerifiedSeq: '42' });
  });

  it('rejects a malformed tenant id with a 400 that lists the issue', async () => {
    const response = await api.app.inject({
      method: 'GET',
      url: '/v1/tenants/not-a-uuid',
      headers: await bearer(),
    });
    expect(response.statusCode).toBe(400);
    const problem = response.json<{ code: string; issues: { path: string }[] }>();
    expect(problem.code).toBe('VALIDATION_FAILED');
    expect(problem.issues.map((issue) => issue.path)).toEqual(['/tenantId']);
  });

  it('returns 404 when the tenant disappears between authorization and read', async () => {
    api.world.tenants.clear();
    const response = await api.app.inject({
      method: 'GET',
      url: `/v1/tenants/${TENANT_A}`,
      headers: await bearer(),
    });
    expect(response.statusCode).toBe(404);
  });

  it('checks authentication before validation, so anonymous probing learns nothing', async () => {
    const response = await api.app.inject({ method: 'GET', url: '/v1/tenants/not-a-uuid' });
    expect(response.statusCode).toBe(401);
  });
});

describe('failure handling', () => {
  it('masks unexpected errors as a generic 500 and logs the detail server-side', async () => {
    api.world.failIdentity = true;
    const response = await api.app.inject({
      method: 'GET',
      url: '/v1/me',
      headers: await bearer(),
    });

    expect(response.statusCode).toBe(500);
    expect(response.json()).toEqual({
      type: 'urn:agency-os:problem:internal',
      title: 'An unexpected error occurred.',
      status: 500,
      code: 'INTERNAL',
      requestId: response.headers['x-request-id'],
    });
    expect(response.body).not.toContain('hunter2');
    expect(
      api.logs.some((line) => line['level'] === 'error' && line['message'] === 'request failed'),
    ).toBe(true);
  });
});

describe('request validation', () => {
  it('reports body issues, including a wrong top-level type, without echoing input', async () => {
    api.app.post(
      '/v1/test-echo',
      {
        config: { access: access.public() },
        schema: { body: z.object({ name: z.string().min(1) }) },
      },
      () => ({ ok: true }),
    );
    const wrongField = await api.app.inject({
      method: 'POST',
      url: '/v1/test-echo',
      payload: { name: 42 },
    });
    expect(wrongField.statusCode).toBe(400);
    expect(wrongField.json<{ issues: { path: string }[] }>().issues.map((i) => i.path)).toEqual([
      '/name',
    ]);

    const wrongRoot = await api.app.inject({
      method: 'POST',
      url: '/v1/test-echo',
      payload: ['secret-value'],
    });
    expect(wrongRoot.statusCode).toBe(400);
    expect(wrongRoot.json<{ issues: { path: string }[] }>().issues[0]?.path).toBe('(body)');
    expect(wrongRoot.body).not.toContain('secret-value');
  });

  it('rejects malformed JSON with a 400 problem', async () => {
    api.app.post('/v1/test-json', { config: { access: access.public() } }, () => ({ ok: true }));
    const response = await api.app.inject({
      method: 'POST',
      url: '/v1/test-json',
      headers: { 'content-type': 'application/json' },
      payload: '{"unterminated',
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});

describe('tenant authorization wiring', () => {
  it('fails closed with a 500 when a tenant route has no :tenantId parameter', async () => {
    api.app.get('/v1/misconfigured', { config: { access: access.tenant('tenant.read') } }, () => ({
      leaked: true,
    }));
    const response = await api.app.inject({
      method: 'GET',
      url: '/v1/misconfigured',
      headers: await bearer(),
    });
    expect(response.statusCode).toBe(500);
    expect(response.body).not.toContain('leaked');
  });

  it('fails closed with a 500 when the role lookup fails', async () => {
    api.world.failRoleLookup = true;
    const response = await api.app.inject({
      method: 'GET',
      url: `/v1/tenants/${TENANT_A}`,
      headers: await bearer(),
    });
    expect(response.statusCode).toBe(500);
  });
});

describe('rate limiting', () => {
  it('returns 429 once the per-client budget is spent, but never limits health probes', async () => {
    const limited = await createTestApi({ rateLimit: { max: 2, timeWindowMs: 60_000 } });
    try {
      const statuses: number[] = [];
      for (let i = 0; i < 3; i += 1) {
        statuses.push(
          (await limited.app.inject({ method: 'GET', url: '/openapi.json' })).statusCode,
        );
      }
      expect(statuses).toEqual([200, 200, 429]);

      const limitedResponse = await limited.app.inject({ method: 'GET', url: '/openapi.json' });
      expect(limitedResponse.json()).toMatchObject({ code: 'RATE_LIMITED', status: 429 });
      expect(limitedResponse.headers['retry-after']).toBeDefined();

      for (let i = 0; i < 5; i += 1) {
        expect((await limited.app.inject({ method: 'GET', url: '/health/live' })).statusCode).toBe(
          200,
        );
      }
    } finally {
      await limited.app.close();
    }
  });
});
