import { AppError, err } from '@agency-os/kernel';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ROLES, roleGrants, type Permission, type Role } from '../src/auth/permissions.js';
import {
  ALICE,
  BRAND_ID,
  createTestApi,
  evidenceDto,
  EVIDENCE_1,
  FINDING_1,
  findingDto,
  ownedAudienceDto,
  PERSONA_1,
  personaDto,
  personaLeadsDto,
  TENANT_A,
  TENANT_B,
  type TestApi,
} from './fakes.js';

const BASE = `/v1/tenants/${TENANT_A}/brands/${BRAND_ID}/insight`;
const SCOPE = { tenantId: TENANT_A, userId: ALICE };

interface RouteCase {
  readonly name: string;
  readonly method: 'GET' | 'POST';
  readonly url: string;
  readonly permission: Permission;
  readonly payload?: Record<string, unknown>;
  readonly status?: number;
}

const EVIDENCE = {
  sourceType: 'pantip',
  method: 'chat_web',
  sourceUrl: 'https://pantip.com/topic/42424242',
  excerpt: 'คนถามว่าซาวด์บาธที่บ้านปลอดภัยไหม',
  observedOn: '2026-12-01',
};

const FINDING = {
  kind: 'objection',
  audience: 'b2c',
  statement: 'กังวลเรื่องความปลอดภัยเมื่อมีคนมาที่บ้าน',
  evidenceIds: [EVIDENCE_1],
};

const PERSONA = {
  name: 'คนทำงานที่อยากพักผ่อนที่บ้าน',
  audience: 'b2c',
  description: 'ทำงานหนัก อยากพักผ่อนอย่างลึก',
  leadGoal: 'booking_request',
  cta: 'จองเซสชันที่บ้าน',
  findingIds: [FINDING_1],
};

/** Every insight route with a valid request and the permission it must require. */
const ROUTES: readonly RouteCase[] = [
  { name: 'list evidence', method: 'GET', url: `${BASE}/evidence`, permission: 'insight.read' },
  {
    name: 'record evidence',
    method: 'POST',
    url: `${BASE}/evidence`,
    permission: 'insight.write',
    payload: EVIDENCE,
    status: 201,
  },
  { name: 'list findings', method: 'GET', url: `${BASE}/findings`, permission: 'insight.read' },
  {
    name: 'propose finding',
    method: 'POST',
    url: `${BASE}/findings`,
    permission: 'insight.write',
    payload: FINDING,
    status: 201,
  },
  {
    name: 'add finding evidence',
    method: 'POST',
    url: `${BASE}/findings/${FINDING_1}/evidence`,
    permission: 'insight.write',
    payload: { evidenceIds: [EVIDENCE_1] },
  },
  { name: 'list personas', method: 'GET', url: `${BASE}/personas`, permission: 'insight.read' },
  {
    name: 'get persona',
    method: 'GET',
    url: `${BASE}/personas/${PERSONA_1}`,
    permission: 'insight.read',
  },
  {
    name: 'propose persona',
    method: 'POST',
    url: `${BASE}/personas`,
    permission: 'insight.write',
    payload: PERSONA,
    status: 201,
  },
  {
    name: 'submit persona',
    method: 'POST',
    url: `${BASE}/personas/${PERSONA_1}/submit`,
    permission: 'insight.write',
  },
  {
    name: 'confirm persona',
    method: 'POST',
    url: `${BASE}/personas/${PERSONA_1}/confirm`,
    permission: 'brand.profile.approve',
    payload: {},
  },
  {
    name: 'reject persona',
    method: 'POST',
    url: `${BASE}/personas/${PERSONA_1}/reject`,
    permission: 'brand.profile.approve',
    payload: { note: 'กว้างไป' },
  },
  {
    name: 'retire persona',
    method: 'POST',
    url: `${BASE}/personas/${PERSONA_1}/retire`,
    permission: 'insight.write',
  },
  {
    name: 'owned audience',
    method: 'GET',
    url: `${BASE}/owned-audience`,
    permission: 'insight.read',
  },
  {
    name: 'persona leads',
    method: 'GET',
    url: `${BASE}/persona-leads`,
    permission: 'insight.read',
  },
];

describe('insight routes', () => {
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
    api.insightPort.calls.length = 0;
    api.insightPort.next = undefined;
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
      expect(api.insightPort.calls).toHaveLength(1);
    });

    it.each(denied)(
      '%s as %s is forbidden before the module is called',
      async (_name, role, route) => {
        asRole(role);
        const response = await send(route);
        expect(response.statusCode).toBe(403);
        expect(response.json()).toMatchObject({ code: 'FORBIDDEN' });
        expect(api.insightPort.calls).toHaveLength(0);
      },
    );
  });

  it.each(ROUTES)('$name: anonymous callers get 401 and reach nothing', async (route) => {
    const response = await send(route, false);
    expect(response.statusCode).toBe(401);
    expect(api.insightPort.calls).toHaveLength(0);
  });

  it.each(ROUTES)(
    '$name: a non-member gets 404 for the tenant and reaches nothing',
    async (route) => {
      const response = await send({ ...route, url: route.url.replaceAll(TENANT_A, TENANT_B) });
      expect(response.statusCode).toBe(404);
      expect(api.insightPort.calls).toHaveLength(0);
    },
  );

  it('lists evidence with filters and returns it as the API shows it', async () => {
    const response = await send({
      method: 'GET',
      url: `${BASE}/evidence?sourceType=pantip&limit=5`,
    });
    expect(response.json()).toEqual({ items: [evidenceDto()] });
    expect(api.insightPort.calls[0]?.args).toEqual([
      SCOPE,
      BRAND_ID,
      { sourceType: 'pantip', limit: 5 },
    ]);
    for (const url of [`${BASE}/evidence?sourceType=linkedin`, `${BASE}/evidence?limit=201`]) {
      expect((await send({ method: 'GET', url })).statusCode).toBe(400);
    }
  });

  it.each([
    ['a source off the approved list', { ...EVIDENCE, sourceType: 'linkedin_scrape' }],
    ['a crawler', { ...EVIDENCE, method: 'crawler' }],
    ['an http source', { ...EVIDENCE, sourceUrl: 'http://pantip.com/topic/1' }],
    ['a date that is not a date', { ...EVIDENCE, observedOn: 'yesterday' }],
    ['an unknown field', { ...EVIDENCE, authorName: 'Somchai' }],
    ['an excerpt far too long', { ...EVIDENCE, excerpt: 'ก'.repeat(1001) }],
    ['a metric out of range', { ...EVIDENCE, metric: { label: 'x', value: 1e16 } }],
  ])('refuses evidence with %s before the module is called', async (_name, payload) => {
    const response = await send({ method: 'POST', url: `${BASE}/evidence`, payload });
    expect(response.statusCode).toBe(400);
    expect(api.insightPort.calls).toHaveLength(0);
  });

  it('records evidence and findings as sent, and adds evidence to a finding', async () => {
    const recorded = await send({ method: 'POST', url: `${BASE}/evidence`, payload: EVIDENCE });
    expect(recorded.json()).toEqual(evidenceDto());
    const proposed = await send({ method: 'POST', url: `${BASE}/findings`, payload: FINDING });
    expect(proposed.json()).toEqual(findingDto());
    await send({
      method: 'POST',
      url: `${BASE}/findings/${FINDING_1}/evidence`,
      payload: { evidenceIds: [EVIDENCE_1] },
    });
    expect(api.insightPort.calls.map((call) => call.args.slice(2))).toEqual([
      [EVIDENCE],
      [FINDING],
      [FINDING_1, [EVIDENCE_1]],
    ]);
    for (const payload of [
      { ...FINDING, kind: 'demographic' },
      { ...FINDING, evidenceIds: [] },
      { ...FINDING, audience: 'everyone' },
    ]) {
      expect((await send({ method: 'POST', url: `${BASE}/findings`, payload })).statusCode).toBe(
        400,
      );
    }
    expect((await send({ method: 'GET', url: `${BASE}/findings?kind=channel` })).json()).toEqual({
      items: [findingDto()],
    });
  });

  it('proposes personas (submit defaults to false) and decides them with a note', async () => {
    const proposed = await send({ method: 'POST', url: `${BASE}/personas`, payload: PERSONA });
    expect(proposed.json()).toEqual(personaDto());
    await send({
      method: 'POST',
      url: `${BASE}/personas`,
      payload: { ...PERSONA, submit: true },
    });
    await send({ method: 'POST', url: `${BASE}/personas/${PERSONA_1}/confirm`, payload: {} });
    await send({
      method: 'POST',
      url: `${BASE}/personas/${PERSONA_1}/reject`,
      payload: { note: 'ไม่' },
    });
    expect(api.insightPort.calls.map((call) => call.args.slice(2))).toEqual([
      [PERSONA, false],
      [PERSONA, true],
      [PERSONA_1, 'approve', undefined],
      [PERSONA_1, 'reject', 'ไม่'],
    ]);
    for (const payload of [
      { ...PERSONA, audience: 'b2g' },
      { ...PERSONA, leadGoal: 'likes' },
      { ...PERSONA, findingIds: [] },
      { ...PERSONA, ageRange: '30-40' },
    ]) {
      expect((await send({ method: 'POST', url: `${BASE}/personas`, payload })).statusCode).toBe(
        400,
      );
    }
  });

  it('validates the read-model spans and passes their defaults', async () => {
    expect((await send({ method: 'GET', url: `${BASE}/owned-audience` })).json()).toEqual(
      ownedAudienceDto(),
    );
    expect((await send({ method: 'GET', url: `${BASE}/persona-leads?days=30` })).json()).toEqual(
      personaLeadsDto(),
    );
    expect(api.insightPort.calls.map((call) => call.args[2])).toEqual([90, 30]);
    for (const url of [
      `${BASE}/owned-audience?days=6`,
      `${BASE}/owned-audience?days=181`,
      `${BASE}/persona-leads?days=0`,
    ]) {
      expect((await send({ method: 'GET', url })).statusCode).toBe(400);
    }
  });

  it.each([
    ['NOT_FOUND', 404],
    ['CONFLICT', 409],
    ['VALIDATION_FAILED', 400],
  ] as const)('turns a module %s into %d without leaking the message', async (code, status) => {
    api.insightPort.next = err(
      new AppError(code, 'secret internal detail', {
        details: { reason: 'health_condition_segmentation' },
      }),
    );
    const response = await send({ method: 'POST', url: `${BASE}/personas`, payload: PERSONA });
    expect(response.statusCode).toBe(status);
    expect(response.json()).toMatchObject({ code });
    expect(response.body).not.toContain('secret internal detail');
  });
});
