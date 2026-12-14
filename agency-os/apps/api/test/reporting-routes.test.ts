import { AppError, err } from '@agency-os/kernel';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ROLES, roleGrants, type Permission, type Role } from '../src/auth/permissions.js';
import { ALICE, BRAND_1, createTestApi, TENANT_A, TENANT_B, type TestApi } from './fakes.js';
import { baselineDto, observationDto, progressReportDto } from './reporting-fakes.js';

const BASE = `/v1/tenants/${TENANT_A}/brands/${BRAND_1}/progress`;

interface RouteCase {
  readonly name: string;
  readonly method: 'GET' | 'POST';
  readonly url: string;
  readonly permission: Permission;
  readonly status: number;
  readonly payload?: Record<string, unknown>;
}

const GET_BASELINES: RouteCase = {
  name: 'get baselines',
  method: 'GET',
  url: `${BASE}/baselines`,
  permission: 'analytics.read',
  status: 200,
};
const CAPTURE: RouteCase = {
  name: 'capture baseline',
  method: 'POST',
  url: `${BASE}/baselines`,
  permission: 'analytics.manage',
  status: 201,
  payload: { marketingStart: '2026-11-01' },
};
const LIST_OBSERVATIONS: RouteCase = {
  name: 'list observations',
  method: 'GET',
  url: `${BASE}/observations`,
  permission: 'analytics.read',
  status: 200,
};
const RECORD: RouteCase = {
  name: 'record observation',
  method: 'POST',
  url: `${BASE}/observations`,
  permission: 'analytics.manage',
  status: 200,
  payload: { metric: 'line_friends', from: '2026-11-29', value: 150, source: 'platform_insights' },
};
const REPORT: RouteCase = {
  name: 'progress report',
  method: 'GET',
  url: `${BASE}/report?period=week`,
  permission: 'analytics.read',
  status: 200,
};

/** Every reporting route with a valid request and the permission it must require. */
const ROUTES: readonly RouteCase[] = [GET_BASELINES, CAPTURE, LIST_OBSERVATIONS, RECORD, REPORT];

describe('progress reporting routes', () => {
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
    api.reportingPort.calls.length = 0;
    api.reportingPort.next = undefined;
    api.world.roles.set(`${ALICE}:${TENANT_A}`, 'agency_owner');
  });

  const send = (route: Pick<RouteCase, 'method' | 'url' | 'payload'>, auth = true) =>
    api.app.inject({
      method: route.method,
      url: route.url,
      ...(auth && { headers: { authorization: `Bearer ${token}` } }),
      ...(route.payload !== undefined && { payload: route.payload }),
    });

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

    it.each(allowed)('%s as %s is allowed', async (_name, role: Role, route) => {
      api.world.roles.set(`${ALICE}:${TENANT_A}`, role);
      const response = await send(route);
      expect(response.statusCode).toBe(route.status);
      expect(api.reportingPort.calls).toHaveLength(1);
    });

    it.each(denied)(
      '%s as %s is forbidden before the module is called',
      async (_name, role: Role, route) => {
        api.world.roles.set(`${ALICE}:${TENANT_A}`, role);
        const response = await send(route);
        expect(response.statusCode).toBe(403);
        expect(response.json()).toMatchObject({ code: 'FORBIDDEN' });
        expect(api.reportingPort.calls).toHaveLength(0);
      },
    );
  });

  it.each(ROUTES)('$name: anonymous callers get 401 and reach nothing', async (route) => {
    expect((await send(route, false)).statusCode).toBe(401);
    expect(api.reportingPort.calls).toHaveLength(0);
  });

  it.each(ROUTES)(
    '$name: a non-member gets 404 for the tenant and reaches nothing',
    async (route) => {
      const response = await send({ ...route, url: route.url.replace(TENANT_A, TENANT_B) });
      expect(response.statusCode).toBe(404);
      expect(api.reportingPort.calls).toHaveLength(0);
    },
  );

  const scope = { tenantId: TENANT_A, userId: ALICE };

  it('returns the current baseline and its history', async () => {
    const response = await send(GET_BASELINES);
    const { metrics: _metrics, ...summary } = baselineDto();
    expect(response.json()).toEqual({ current: baselineDto(), history: [summary] });
    expect(api.reportingPort.calls).toEqual([{ method: 'getBaselines', args: [scope, BRAND_1] }]);
  });

  it('captures a baseline with the validated body', async () => {
    const body = {
      marketingStart: '2026-11-01',
      windowDays: 56,
      note: 'เริ่มยิงโฆษณา',
      replaceReason: 'วันเริ่มจริงคือ 1 พ.ย.',
    };
    const response = await send({ ...CAPTURE, payload: body });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toEqual(baselineDto());
    expect(api.reportingPort.calls).toEqual([
      { method: 'captureBaseline', args: [scope, BRAND_1, body] },
    ]);
  });

  it.each([
    ['a window that is not 28, 56 or 90 days', { marketingStart: '2026-11-01', windowDays: 30 }],
    ['a date that is not a date', { marketingStart: '2026-13-01' }],
    ['a note over 1,000 characters', { marketingStart: '2026-11-01', note: 'ก'.repeat(1001) }],
    [
      'a reason over 500 characters',
      { marketingStart: '2026-11-01', replaceReason: 'ก'.repeat(501) },
    ],
    ['an extra field', { marketingStart: '2026-11-01', capturedBy: 'someone' }],
    ['no start', {}],
  ])('refuses a baseline with %s before the module is called', async (_name, payload) => {
    const response = await send({ ...CAPTURE, payload });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(api.reportingPort.calls).toHaveLength(0);
  });

  it('records an observation and says whether it corrected one', async () => {
    const body = {
      metric: 'inquiries',
      from: '2026-11-23',
      to: '2026-11-29',
      value: 21,
      source: 'public_page',
      sourceUrl: 'https://www.facebook.com/progress',
      note: 'นับจากแชท',
    };
    const response = await send({ ...RECORD, payload: body });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ observation: observationDto(), corrected: false });
    expect(api.reportingPort.calls).toEqual([
      { method: 'recordObservation', args: [scope, BRAND_1, body] },
    ]);
  });

  it.each([
    ['a metric a connector already measures', { metric: 'search_clicks' }],
    ['a negative count', { value: -1 }],
    ['a fractional count', { value: 1.5 }],
    ['a count over a trillion', { value: 1e12 + 1 }],
    ['an unknown source', { source: 'rumour' }],
    ['a plain-http page', { sourceUrl: 'http://example.com/page' }],
    ['a note over 500 characters', { note: 'ก'.repeat(501) }],
    ['an extra field', { recordedBy: 'someone' }],
  ])('refuses an observation with %s before the module is called', async (_name, change) => {
    const response = await send({ ...RECORD, payload: { ...RECORD.payload, ...change } });
    expect(response.statusCode).toBe(400);
    expect(api.reportingPort.calls).toHaveLength(0);
  });

  it('lists observations with the paging query', async () => {
    const before = '00000000-0000-7000-8000-0000000000d9';
    const response = await send({
      ...LIST_OBSERVATIONS,
      url: `${LIST_OBSERVATIONS.url}?metric=inquiries&limit=20&before=${before}`,
    });
    expect(response.json()).toEqual({ items: [observationDto()] });
    expect(api.reportingPort.calls).toEqual([
      {
        method: 'listObservations',
        args: [scope, BRAND_1, { metric: 'inquiries', limit: 20, before }],
      },
    ]);
  });

  it.each(['limit=0', 'limit=201', 'metric=sessions', 'before=nope', 'extra=1'])(
    'refuses the observation query %s',
    async (query) => {
      const response = await send({
        ...LIST_OBSERVATIONS,
        url: `${LIST_OBSERVATIONS.url}?${query}`,
      });
      expect(response.statusCode).toBe(400);
      expect(api.reportingPort.calls).toHaveLength(0);
    },
  );

  it('reports a period, with an optional start', async () => {
    const response = await send({ ...REPORT, url: `${BASE}/report?period=month&start=2026-11-01` });
    expect(response.json()).toEqual(progressReportDto());
    expect(api.reportingPort.calls).toEqual([
      {
        method: 'progressReport',
        args: [scope, BRAND_1, { period: 'month', start: '2026-11-01' }],
      },
    ]);
  });

  it.each(['', '?period=year', '?period=week&start=Monday', '?period=week&brand=x'])(
    'refuses the report query "%s"',
    async (query) => {
      const response = await send({ ...REPORT, url: `${BASE}/report${query}` });
      expect(response.statusCode).toBe(400);
      expect(api.reportingPort.calls).toHaveLength(0);
    },
  );

  it.each([
    ['NOT_FOUND', 404],
    ['VALIDATION_FAILED', 400],
    ['CONFLICT', 409],
  ] as const)('maps a module %s to %i', async (code, status) => {
    api.reportingPort.next = err(new AppError(code, 'refused'));
    const response = await send(CAPTURE);
    expect(response.statusCode).toBe(status);
    expect(response.json()).toMatchObject({ code });
  });

  it('documents every route in the OpenAPI contract under the reporting tag', async () => {
    const response = await api.app.inject({ method: 'GET', url: '/openapi.json' });
    const paths = response.json<{ paths: Record<string, Record<string, { tags?: string[] }>> }>()
      .paths;
    const base = '/v1/tenants/{tenantId}/brands/{brandId}/progress';
    for (const [path, method] of [
      ['baselines', 'get'],
      ['baselines', 'post'],
      ['observations', 'get'],
      ['observations', 'post'],
      ['report', 'get'],
    ] as const) {
      expect(paths[`${base}/${path}`]?.[method]?.tags).toEqual(['reporting']);
    }
  });
});
