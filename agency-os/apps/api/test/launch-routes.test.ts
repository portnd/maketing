import { AppError, err } from '@agency-os/kernel';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ROLES, roleGrants, type Permission, type Role } from '../src/auth/permissions.js';
import { ALICE, BRAND_ID, createTestApi, TENANT_A, TENANT_B, type TestApi } from './fakes.js';
import { projectViewDto } from './launch-fakes.js';

const BASE = `/v1/tenants/${TENANT_A}/brands/${BRAND_ID}/launch`;
const SCOPE = { tenantId: TENANT_A, userId: ALICE };

interface RouteCase {
  readonly name: string;
  readonly method: 'GET' | 'POST' | 'PUT';
  readonly url: string;
  readonly permission: Permission;
  readonly payload?: Record<string, unknown>;
  readonly status?: number;
}

const INTAKE = {
  goals: ['เพิ่มการจอง session ที่บ้าน'],
  audiences: [
    { audience: 'b2c', primaryConversion: 'booking_request', description: 'คนทำงานที่เครียดสะสม' },
  ],
  currentSiteUrl: 'https://brand.example/',
};

/** Every launch route with a valid request and the permission it must require. */
const ROUTES: readonly RouteCase[] = [
  { name: 'get project', method: 'GET', url: BASE, permission: 'web.launch.read' },
  {
    name: 'save intake',
    method: 'PUT',
    url: `${BASE}/intake`,
    permission: 'web.launch.manage',
    payload: INTAKE,
  },
  {
    name: 'approve intake',
    method: 'POST',
    url: `${BASE}/intake/approve`,
    permission: 'web.launch.manage',
  },
  {
    name: 'start strategy',
    method: 'POST',
    url: `${BASE}/strategy/start`,
    permission: 'web.launch.manage',
  },
  {
    name: 'reopen',
    method: 'POST',
    url: `${BASE}/reopen`,
    permission: 'web.launch.manage',
    payload: { to: 'research', reason: 'new_evidence' },
  },
];

describe('launch routes', () => {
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
    api.launchPort.calls.length = 0;
    api.launchPort.next = undefined;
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
      expect(response.statusCode).toBe(route.status ?? 200);
      expect(api.launchPort.calls).toHaveLength(1);
    });

    it.each(denied)(
      '%s as %s is forbidden before the module is called',
      async (_name, role, route) => {
        asRole(role);
        const response = await send(route);
        expect(response.statusCode).toBe(403);
        expect(response.json()).toMatchObject({ code: 'FORBIDDEN' });
        expect(api.launchPort.calls).toHaveLength(0);
      },
    );
  });

  it.each(ROUTES)('$name: anonymous callers get 401 and reach nothing', async (route) => {
    const response = await send(route, false);
    expect(response.statusCode).toBe(401);
    expect(api.launchPort.calls).toHaveLength(0);
  });

  it.each(ROUTES)(
    '$name: a non-member gets 404 for the tenant and reaches nothing',
    async (route) => {
      const response = await send({ ...route, url: route.url.replaceAll(TENANT_A, TENANT_B) });
      expect(response.statusCode).toBe(404);
      expect(api.launchPort.calls).toHaveLength(0);
    },
  );

  it('returns the project as the module gives it', async () => {
    expect((await send({ method: 'GET', url: BASE })).json()).toEqual(projectViewDto());
    expect(api.launchPort.calls[0]?.args).toEqual([SCOPE, BRAND_ID]);
  });

  it('passes the intake and the reopen request as sent', async () => {
    await send({ method: 'PUT', url: `${BASE}/intake`, payload: INTAKE });
    await send({ method: 'POST', url: `${BASE}/intake/approve` });
    await send({ method: 'POST', url: `${BASE}/strategy/start` });
    await send({
      method: 'POST',
      url: `${BASE}/reopen`,
      payload: { to: 'intake', reason: 'brief_changed', note: 'เปลี่ยนเป้า' },
    });
    expect(api.launchPort.calls.map((call) => [call.method, ...call.args.slice(2)])).toEqual([
      ['saveIntake', INTAKE],
      ['approveIntake'],
      ['startStrategy'],
      ['reopen', { to: 'intake', reason: 'brief_changed', note: 'เปลี่ยนเป้า' }],
    ]);
  });

  it.each([
    ['intake', 'PUT', '/intake', { ...INTAKE, goals: [] }],
    ['intake', 'PUT', '/intake', { ...INTAKE, budget: 100 }],
    ['reopen', 'POST', '/reopen', { to: 'strategy', reason: 'new_evidence' }],
    ['reopen', 'POST', '/reopen', { to: 'intake', reason: 'whim' }],
  ] as const)(
    'refuses a malformed %s before the module is called',
    async (_name, method, path, payload) => {
      const response = await send({ method, url: `${BASE}${path}`, payload });
      expect(response.statusCode).toBe(400);
      expect(api.launchPort.calls).toHaveLength(0);
    },
  );

  it.each([
    'gates/research_approved/submit',
    'gates/personas_confirmed/submit',
    'gates/research_approved/decide',
    'gates/personas_confirmed/decide',
  ])('no longer serves the launch gate route %s (ADR 0046)', async (path) => {
    const response = await send({
      method: 'POST',
      url: `${BASE}/${path}`,
      payload: { decision: 'approve' },
    });
    expect(response.statusCode).toBe(404);
    expect(api.launchPort.calls).toHaveLength(0);
  });

  it.each([
    ['NOT_FOUND', 404],
    ['CONFLICT', 409],
    ['VALIDATION_FAILED', 400],
  ] as const)('turns a module %s into %d without leaking the message', async (code, status) => {
    api.launchPort.next = err(
      new AppError(code, 'secret internal detail', {
        details: { reason: 'research_not_approved' },
      }),
    );
    const response = await send({ method: 'POST', url: `${BASE}/strategy/start` });
    expect(response.statusCode).toBe(status);
    expect(response.json()).toMatchObject({ code });
    expect(response.body).not.toContain('secret internal detail');
  });
});
