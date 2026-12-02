import { AppError, err } from '@agency-os/kernel';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ROLES, roleGrants, type Permission, type Role } from '../src/auth/permissions.js';
import {
  ALICE,
  BRAND_1,
  createTestApi,
  readinessDto,
  TENANT_A,
  TENANT_B,
  type TestApi,
} from './fakes.js';

const BASE = `/v1/tenants/${TENANT_A}/brands/${BRAND_1}/onboarding`;

interface RouteCase {
  readonly name: string;
  readonly method: 'GET' | 'PUT';
  readonly url: string;
  readonly permission: Permission;
  readonly payload?: Record<string, unknown>;
}

const READINESS: RouteCase = {
  name: 'readiness report',
  method: 'GET',
  url: `${BASE}/readiness`,
  permission: 'brand.read',
};
const SET_STATUS: RouteCase = {
  name: 'set requirement status',
  method: 'PUT',
  url: `${BASE}/requirements/media.approved_budget`,
  permission: 'brand.write',
  payload: { status: 'verified', note: 'อนุมัติทางอีเมล 2 ธ.ค.' },
};

/** Every onboarding route with a valid request and the permission it must require. */
const ROUTES: readonly RouteCase[] = [READINESS, SET_STATUS];

describe('onboarding routes', () => {
  let api: TestApi;
  let token: string;

  beforeAll(async () => {
    api = await createTestApi();
    token = await api.tokenFor('idp|alice');
  });

  afterAll(async () => {
    await api.app.close();
  });

  beforeEach(() => {
    api.onboardingPort.calls.length = 0;
    api.onboardingPort.next = undefined;
    api.world.roles.set(`${ALICE}:${TENANT_A}`, 'agency_owner');
  });

  const send = (route: Pick<RouteCase, 'method' | 'url' | 'payload'>, auth = true) =>
    api.app.inject({
      method: route.method,
      url: route.url,
      ...(auth && { headers: { authorization: `Bearer ${token}` } }),
      ...(route.payload !== undefined && { payload: route.payload }),
    });

  const asRole = (role: Role) => {
    api.world.roles.set(`${ALICE}:${TENANT_A}`, role);
  };

  describe('authorization matrix (every role × every route)', () => {
    const cases = ROUTES.flatMap((route) =>
      ROLES.map((role) => ({ route, role, allowed: roleGrants(role, route.permission) })),
    );
    const allowed = cases
      .filter((c) => c.allowed)
      .map((c) => [c.route.name, c.role, c.route] as const);
    const denied = cases
      .filter((c) => !c.allowed)
      .map((c) => [c.route.name, c.role, c.route] as const);

    it('exercises both outcomes', () => {
      expect(allowed.length).toBeGreaterThan(0);
      expect(denied.length).toBeGreaterThan(0);
    });

    it.each(allowed)('%s as %s is allowed', async (_name, role, route) => {
      asRole(role);
      const response = await send(route);
      expect(response.statusCode).toBe(200);
      expect(api.onboardingPort.calls).toHaveLength(1);
    });

    it.each(denied)(
      '%s as %s is forbidden before the module is called',
      async (_name, role, route) => {
        asRole(role);
        const response = await send(route);
        expect(response.statusCode).toBe(403);
        expect(response.json()).toMatchObject({ code: 'FORBIDDEN' });
        expect(api.onboardingPort.calls).toHaveLength(0);
      },
    );
  });

  it.each(ROUTES)('$name: anonymous callers get 401 and reach nothing', async (route) => {
    const response = await send(route, false);
    expect(response.statusCode).toBe(401);
    expect(api.onboardingPort.calls).toHaveLength(0);
  });

  it.each(ROUTES)(
    '$name: a non-member gets 404 for the tenant and reaches nothing',
    async (route) => {
      const response = await send({ ...route, url: route.url.replace(TENANT_A, TENANT_B) });
      expect(response.statusCode).toBe(404);
      expect(api.onboardingPort.calls).toHaveLength(0);
    },
  );

  it('returns the readiness report of the brand in the caller scope', async () => {
    const response = await send(READINESS);
    expect(response.json()).toEqual(readinessDto());
    expect(api.onboardingPort.calls).toEqual([
      {
        method: 'getReadiness',
        args: [{ tenantId: TENANT_A, userId: ALICE }, BRAND_1],
      },
    ]);
  });

  it('records a status with the validated body', async () => {
    const response = await send({
      ...SET_STATUS,
      payload: {
        status: 'provided',
        owner: 'agency',
        note: 'ลูกค้าส่งงบมาแล้ว',
        evidenceUrl: 'https://drive.example.com/budget.pdf',
      },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ key: 'media.approved_budget', status: 'verified' });
    expect(api.onboardingPort.calls).toEqual([
      {
        method: 'setRequirementStatus',
        args: [
          { tenantId: TENANT_A, userId: ALICE },
          BRAND_1,
          'media.approved_budget',
          {
            status: 'provided',
            owner: 'agency',
            note: 'ลูกค้าส่งงบมาแล้ว',
            evidenceUrl: 'https://drive.example.com/budget.pdf',
          },
        ],
      },
    ]);
  });

  it.each([
    ['an unknown status', { status: 'done' }],
    ['an unknown owner', { status: 'provided', owner: 'vendor' }],
    ['a plain-http evidence link', { status: 'provided', evidenceUrl: 'http://example.com/x' }],
    ['a note over 1,000 characters', { status: 'provided', note: 'ก'.repeat(1001) }],
    ['an extra field', { status: 'provided', updatedBy: 'someone' }],
    ['no status', {}],
  ])('rejects %s before the module is called', async (_name, payload) => {
    const response = await send({ ...SET_STATUS, payload });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(api.onboardingPort.calls).toHaveLength(0);
  });

  it.each(['Media.budget', 'media', 'media.budget%3Bdrop'])(
    'rejects the malformed key %s before the module is called',
    async (key) => {
      const response = await send({ ...SET_STATUS, url: `${BASE}/requirements/${key}` });
      expect(response.statusCode).toBe(400);
      expect(api.onboardingPort.calls).toHaveLength(0);
    },
  );

  it.each([
    ['NOT_FOUND', 404],
    ['VALIDATION_FAILED', 400],
  ] as const)('maps a module %s to %i', async (code, status) => {
    api.onboardingPort.next = err(new AppError(code, 'refused'));
    const response = await send(SET_STATUS);
    expect(response.statusCode).toBe(status);
    expect(response.json()).toMatchObject({ code });
  });

  it('answers 404 for a brand the module does not find', async () => {
    api.onboardingPort.next = err(new AppError('NOT_FOUND', 'Brand not found'));
    expect((await send(READINESS)).statusCode).toBe(404);
  });

  it('documents both routes in the OpenAPI contract under the onboarding tag', async () => {
    const response = await api.app.inject({ method: 'GET', url: '/openapi.json' });
    const paths = response.json<{
      paths: Record<string, Record<string, { tags?: string[] }>>;
    }>().paths;
    expect(
      paths['/v1/tenants/{tenantId}/brands/{brandId}/onboarding/readiness']?.['get']?.tags,
    ).toEqual(['onboarding']);
    expect(
      paths['/v1/tenants/{tenantId}/brands/{brandId}/onboarding/requirements/{key}']?.['put']?.tags,
    ).toEqual(['onboarding']);
  });
});
