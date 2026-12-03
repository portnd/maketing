import { AppError, err } from '@agency-os/kernel';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ROLES, roleGrants, type Permission, type Role } from '../src/auth/permissions.js';
import { ALICE, BRAND_ID, createTestApi, TENANT_A, TENANT_B, type TestApi } from './fakes.js';
import {
  COMPETITOR_1,
  competitorBoardDto,
  dossierDto,
  EVIDENCE_A,
  geoBoardDto,
  KEYWORD_1,
  keywordDto,
  OPPORTUNITY_1,
  opportunityDto,
  performanceBoardDto,
  projectViewDto,
  runDto,
  universeDto,
} from './launch-fakes.js';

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

const KEYWORD = {
  query: 'ซาวด์บาธ ราคา',
  language: 'th',
  intent: 'commercial',
  cluster: 'price',
  source: 'search_console',
};

const OPPORTUNITY = {
  title: 'ซาวด์บาธที่บ้าน ราคาเท่าไหร่',
  cluster: 'price',
  intent: 'commercial',
  audience: 'b2c',
  keywordIds: [KEYWORD_1],
  evidenceIds: [EVIDENCE_A],
};

const GEO = {
  question: 'ซาวด์บาธ กรุงเทพ ที่ไหนดี',
  language: 'th',
  assistant: 'chatgpt',
  observedOn: '2026-12-02',
  brandMentioned: true,
  position: 2,
  competitorsMentioned: ['Rival'],
};

const GAP = {
  topic: 'ราคาแพ็กเกจองค์กร',
  cluster: 'corporate',
  pageUrl: 'https://rival.example/corporate',
  evidenceId: EVIDENCE_A,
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
    name: 'submit research',
    method: 'POST',
    url: `${BASE}/gates/research_approved/submit`,
    permission: 'web.launch.manage',
  },
  {
    name: 'submit personas',
    method: 'POST',
    url: `${BASE}/gates/personas_confirmed/submit`,
    permission: 'web.launch.manage',
  },
  {
    name: 'decide research',
    method: 'POST',
    url: `${BASE}/gates/research_approved/decide`,
    permission: 'web.launch.manage',
    payload: { decision: 'approve' },
  },
  {
    name: 'decide personas',
    method: 'POST',
    url: `${BASE}/gates/personas_confirmed/decide`,
    permission: 'web.launch.approve_client',
    payload: { decision: 'reject', note: 'ยังไม่ตรง' },
  },
  {
    name: 'reopen',
    method: 'POST',
    url: `${BASE}/reopen`,
    permission: 'web.launch.manage',
    payload: { to: 'research', reason: 'new_evidence' },
  },
  {
    name: 'waive performance',
    method: 'PUT',
    url: `${BASE}/performance/waiver`,
    permission: 'web.launch.manage',
    payload: { reason: 'ยังไม่มีเว็บเดิม เริ่มใหม่' },
  },
  { name: 'dossier', method: 'GET', url: `${BASE}/dossier`, permission: 'web.launch.read' },
  { name: 'list keywords', method: 'GET', url: `${BASE}/keywords`, permission: 'web.launch.read' },
  {
    name: 'record keyword',
    method: 'POST',
    url: `${BASE}/keywords`,
    permission: 'web.launch.manage',
    payload: KEYWORD,
    status: 201,
  },
  {
    name: 'keyword metrics',
    method: 'POST',
    url: `${BASE}/keyword-metrics`,
    permission: 'web.launch.manage',
    status: 503,
  },
  {
    name: 'list competitors',
    method: 'GET',
    url: `${BASE}/competitors`,
    permission: 'web.launch.read',
  },
  {
    name: 'record competitor',
    method: 'POST',
    url: `${BASE}/competitors`,
    permission: 'web.launch.manage',
    payload: { name: 'Rival', siteUrl: 'https://rival.example/' },
    status: 201,
  },
  {
    name: 'record gap',
    method: 'POST',
    url: `${BASE}/competitors/${COMPETITOR_1}/gaps`,
    permission: 'web.launch.manage',
    payload: GAP,
    status: 201,
  },
  {
    name: 'list opportunities',
    method: 'GET',
    url: `${BASE}/opportunities`,
    permission: 'web.launch.read',
  },
  {
    name: 'record opportunity',
    method: 'POST',
    url: `${BASE}/opportunities`,
    permission: 'web.launch.manage',
    payload: OPPORTUNITY,
    status: 201,
  },
  {
    name: 'send to content',
    method: 'POST',
    url: `${BASE}/opportunities/${OPPORTUNITY_1}/send-to-content`,
    permission: 'web.launch.manage',
  },
  { name: 'geo', method: 'GET', url: `${BASE}/geo`, permission: 'web.launch.read' },
  {
    name: 'record geo observation',
    method: 'POST',
    url: `${BASE}/geo/observations`,
    permission: 'web.launch.manage',
    payload: GEO,
    status: 201,
  },
  {
    name: 'capture geo baseline',
    method: 'POST',
    url: `${BASE}/geo/baseline`,
    permission: 'web.launch.manage',
    status: 201,
  },
  {
    name: 'performance',
    method: 'GET',
    url: `${BASE}/performance`,
    permission: 'web.launch.read',
  },
  {
    name: 'request performance run',
    method: 'POST',
    url: `${BASE}/performance/runs`,
    permission: 'web.launch.manage',
    payload: { strategy: 'mobile' },
    status: 202,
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

  it('returns the project, the dossier and the boards as the module gives them', async () => {
    expect((await send({ method: 'GET', url: BASE })).json()).toEqual(projectViewDto());
    expect((await send({ method: 'GET', url: `${BASE}/dossier` })).json()).toEqual(dossierDto());
    expect((await send({ method: 'GET', url: `${BASE}/competitors` })).json()).toEqual(
      competitorBoardDto(),
    );
    expect((await send({ method: 'GET', url: `${BASE}/opportunities` })).json()).toEqual({
      items: [opportunityDto()],
    });
    expect((await send({ method: 'GET', url: `${BASE}/geo` })).json()).toEqual(geoBoardDto());
    expect((await send({ method: 'GET', url: `${BASE}/performance` })).json()).toEqual(
      performanceBoardDto(),
    );
    expect(api.launchPort.calls.every((call) => call.args[0] !== undefined)).toBe(true);
    expect(api.launchPort.calls[0]?.args).toEqual([SCOPE, BRAND_ID]);
  });

  it('passes the intake, the gates and the reopen request as sent', async () => {
    await send({ method: 'PUT', url: `${BASE}/intake`, payload: INTAKE });
    await send({ method: 'POST', url: `${BASE}/gates/research_approved/submit` });
    await send({
      method: 'POST',
      url: `${BASE}/gates/research_approved/decide`,
      payload: { decision: 'approve', note: 'ตรง' },
    });
    await send({
      method: 'POST',
      url: `${BASE}/reopen`,
      payload: { to: 'intake', reason: 'brief_changed', note: 'เปลี่ยนเป้า' },
    });
    await send({ method: 'PUT', url: `${BASE}/performance/waiver`, payload: { reason: null } });
    expect(api.launchPort.calls.map((call) => [call.method, ...call.args.slice(2)])).toEqual([
      ['saveIntake', INTAKE],
      ['submitGate', 'research_approved'],
      ['decideGate', 'research_approved', 'approve', 'ตรง'],
      ['reopen', { to: 'intake', reason: 'brief_changed', note: 'เปลี่ยนเป้า' }],
      ['setPerformanceWaiver', null],
    ]);
  });

  it('lists keywords with filters and defaults, and records them', async () => {
    expect((await send({ method: 'GET', url: `${BASE}/keywords` })).json()).toEqual(universeDto());
    await send({ method: 'GET', url: `${BASE}/keywords?cluster=price&intent=local&limit=10` });
    expect(api.launchPort.calls.map((call) => call.args[2])).toEqual([
      { cluster: undefined, intent: undefined, limit: 500 },
      { cluster: 'price', intent: 'local', limit: 10 },
    ]);
    const recorded = await send({ method: 'POST', url: `${BASE}/keywords`, payload: KEYWORD });
    expect(recorded.json()).toEqual(keywordDto());
    for (const url of [`${BASE}/keywords?intent=viral`, `${BASE}/keywords?limit=2001`]) {
      expect((await send({ method: 'GET', url })).statusCode).toBe(400);
    }
  });

  it.each([
    ['intake', 'PUT', '/intake', { ...INTAKE, goals: [] }],
    ['intake', 'PUT', '/intake', { ...INTAKE, currentSiteUrl: 'http://brand.example/' }],
    [
      'intake',
      'PUT',
      '/intake',
      {
        ...INTAKE,
        audiences: [{ audience: 'b2g', primaryConversion: 'b2b_quote', description: 'x' }],
      },
    ],
    ['intake', 'PUT', '/intake', { ...INTAKE, budget: 100 }],
    ['keyword', 'POST', '/keywords', { ...KEYWORD, source: 'ahrefs' }],
    [
      'keyword',
      'POST',
      '/keywords',
      { ...KEYWORD, volume: { min: -1, max: 2, source: 'chat_recorded' } },
    ],
    ['competitor', 'POST', '/competitors', { name: 'X', siteUrl: 'http://x.example' }],
    ['gap', 'POST', `/competitors/${COMPETITOR_1}/gaps`, { ...GAP, evidenceId: 'nope' }],
    ['opportunity', 'POST', '/opportunities', { ...OPPORTUNITY, keywordIds: [] }],
    [
      'opportunity',
      'POST',
      '/opportunities',
      { ...OPPORTUNITY, exclude: { reason: 'health_condition' } },
    ],
    ['geo', 'POST', '/geo/observations', { ...GEO, assistant: 'bard' }],
    ['geo', 'POST', '/geo/observations', { ...GEO, position: 0 }],
    ['reopen', 'POST', '/reopen', { to: 'strategy', reason: 'new_evidence' }],
    ['decision', 'POST', '/gates/research_approved/decide', { decision: 'maybe' }],
    ['run', 'POST', '/performance/runs', { strategy: 'tablet' }],
  ] as const)(
    'refuses a malformed %s before the module is called',
    async (_name, method, path, payload) => {
      const response = await send({ method, url: `${BASE}${path}`, payload });
      expect(response.statusCode).toBe(400);
      expect(api.launchPort.calls).toHaveLength(0);
    },
  );

  it('sends opportunities to content and requests measurements', async () => {
    expect(
      (
        await send({
          method: 'POST',
          url: `${BASE}/opportunities/${OPPORTUNITY_1}/send-to-content`,
        })
      ).json<{ contentItemId: string }>().contentItemId,
    ).not.toBeNull();
    expect(
      (
        await send({
          method: 'POST',
          url: `${BASE}/performance/runs`,
          payload: { strategy: 'desktop' },
        })
      ).json(),
    ).toEqual(runDto());
    expect(api.launchPort.calls.map((call) => call.args[2])).toEqual([OPPORTUNITY_1, 'desktop']);
  });

  it.each([
    ['NOT_FOUND', 404],
    ['CONFLICT', 409],
    ['VALIDATION_FAILED', 400],
  ] as const)('turns a module %s into %d without leaking the message', async (code, status) => {
    api.launchPort.next = err(
      new AppError(code, 'secret internal detail', {
        details: { reason: 'dossier_checks_failed' },
      }),
    );
    const response = await send({ method: 'POST', url: `${BASE}/gates/research_approved/submit` });
    expect(response.statusCode).toBe(status);
    expect(response.json()).toMatchObject({ code });
    expect(response.body).not.toContain('secret internal detail');
  });
});
