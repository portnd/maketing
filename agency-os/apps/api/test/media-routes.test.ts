import { AppError, err } from '@agency-os/kernel';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ROLES, roleGrants, type Permission, type Role } from '../src/auth/permissions.js';
import { ALICE, createTestApi, TENANT_A, TENANT_B, type TestApi } from './fakes.js';
import { BUDGET_PROPOSAL_1, budgetProposalDto, MEDIA_BRAND } from './media-fakes.js';

const BASE = `/v1/tenants/${TENANT_A}/brands/${MEDIA_BRAND}/media`;
const PROPOSAL = `${BASE}/proposals/${BUDGET_PROPOSAL_1}`;
const SCOPE = { tenantId: TENANT_A, userId: ALICE };

interface RouteCase {
  readonly name: string;
  readonly method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  readonly url: string;
  readonly permission: Permission;
  readonly payload?: Record<string, unknown>;
  readonly status?: number;
}

const DRAFT = {
  windowDays: 7,
  changes: [
    { campaignId: '11', currentDailyBudgetMinor: 10_000, proposedDailyBudgetMinor: 12_000 },
  ],
  rationale: 'CPL ลดลงครึ่งหนึ่ง เพิ่มงบ 20%',
};

const SETTINGS = {
  maxChangeBp: 3_000,
  proposalValidityDays: 7,
  spendCaps: [{ currency: 'THB', dailyCapMinor: 50_000, monthlyCapMinor: 1_500_000 }],
  allowedCampaignIds: ['11'],
};

/** Every media route with a valid request and the permission it must require. */
const ROUTES: readonly RouteCase[] = [
  { name: 'get guardrails', method: 'GET', url: `${BASE}/guardrails`, permission: 'media.read' },
  {
    name: 'set guardrails',
    method: 'PUT',
    url: `${BASE}/guardrails`,
    permission: 'media.approve',
    payload: SETTINGS,
  },
  {
    name: 'kill switch',
    method: 'PUT',
    url: `${BASE}/kill-switch`,
    permission: 'media.kill',
    payload: { state: 'stopped', reason: 'overspend' },
  },
  { name: 'performance', method: 'GET', url: `${BASE}/performance`, permission: 'media.read' },
  {
    name: 'preview',
    method: 'POST',
    url: `${BASE}/proposals/preview`,
    permission: 'media.write',
    payload: DRAFT,
  },
  { name: 'list proposals', method: 'GET', url: `${BASE}/proposals`, permission: 'media.read' },
  {
    name: 'draft proposal',
    method: 'POST',
    url: `${BASE}/proposals`,
    permission: 'media.write',
    payload: DRAFT,
    status: 201,
  },
  { name: 'get proposal', method: 'GET', url: PROPOSAL, permission: 'media.read' },
  {
    name: 'update proposal',
    method: 'PUT',
    url: PROPOSAL,
    permission: 'media.write',
    payload: DRAFT,
  },
  {
    name: 'delete proposal',
    method: 'DELETE',
    url: PROPOSAL,
    permission: 'media.write',
    status: 204,
  },
  { name: 'submit', method: 'POST', url: `${PROPOSAL}/submit`, permission: 'media.write' },
  {
    name: 'approve',
    method: 'POST',
    url: `${PROPOSAL}/approve`,
    permission: 'media.approve',
    payload: {},
  },
  {
    name: 'reject',
    method: 'POST',
    url: `${PROPOSAL}/reject`,
    permission: 'media.approve',
    payload: { note: 'ยังไม่ใช่ตอนนี้' },
  },
  {
    name: 'mark applied',
    method: 'POST',
    url: `${PROPOSAL}/mark-applied`,
    permission: 'media.approve',
    payload: { note: 'ปรับใน Ads Manager แล้ว' },
  },
];

describe('media routes', () => {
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
    api.mediaPort.calls.length = 0;
    api.mediaPort.next = undefined;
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
      expect(api.mediaPort.calls).toHaveLength(1);
    });

    it.each(denied)(
      '%s as %s is forbidden before the module is called',
      async (_name, role, route) => {
        asRole(role);
        const response = await send(route);
        expect(response.statusCode).toBe(403);
        expect(response.json()).toMatchObject({ code: 'FORBIDDEN' });
        expect(api.mediaPort.calls).toHaveLength(0);
      },
    );

    it('lets the client admin stop its ads, and keeps money decisions narrow', () => {
      expect(ROLES.filter((role) => roleGrants(role, 'media.kill'))).toEqual([
        'agency_owner',
        'performance',
        'client_admin',
      ]);
      expect(ROLES.filter((role) => roleGrants(role, 'media.approve'))).toEqual([
        'agency_owner',
        'performance',
        'client_admin',
      ]);
    });
  });

  it.each(ROUTES)('$name: anonymous callers get 401 and reach nothing', async (route) => {
    const response = await send(route, false);
    expect(response.statusCode).toBe(401);
    expect(api.mediaPort.calls).toHaveLength(0);
  });

  it.each(ROUTES)(
    '$name: a non-member gets 404 for the tenant and reaches nothing',
    async (route) => {
      const response = await send({ ...route, url: route.url.replaceAll(TENANT_A, TENANT_B) });
      expect(response.statusCode).toBe(404);
      expect(api.mediaPort.calls).toHaveLength(0);
    },
  );

  it('reads performance over 7 days by default, 28 on request, and refuses other windows', async () => {
    const week = await send({ method: 'GET', url: `${BASE}/performance` });
    expect(week.json()).toMatchObject({
      asOf: '2026-11-30',
      campaigns: [{ campaignId: '11', automationAllowed: true, current: { cplMinor: 10_000 } }],
      killSwitch: { state: 'active' },
    });
    await send({ method: 'GET', url: `${BASE}/performance?window=28` });
    expect(api.mediaPort.calls.map((call) => call.args)).toEqual([
      [SCOPE, MEDIA_BRAND, 7],
      [SCOPE, MEDIA_BRAND, 28],
    ]);
    expect((await send({ method: 'GET', url: `${BASE}/performance?window=14` })).statusCode).toBe(
      400,
    );
    expect(api.mediaPort.calls).toHaveLength(2);
  });

  it('passes guardrails and the kill switch through, validated', async () => {
    await send({ method: 'PUT', url: `${BASE}/guardrails`, payload: SETTINGS });
    await send({
      method: 'PUT',
      url: `${BASE}/kill-switch`,
      payload: { state: 'active', reason: 'issue_resolved' },
    });
    expect(api.mediaPort.calls.map((call) => call.args[2])).toEqual([
      SETTINGS,
      { state: 'active', reason: 'issue_resolved' },
    ]);
    for (const [url, payload] of [
      [`${BASE}/guardrails`, { ...SETTINGS, maxChangeBp: 10_001 }],
      [`${BASE}/guardrails`, { ...SETTINGS, allowedCampaignIds: ['act_1'] }],
      [
        `${BASE}/guardrails`,
        { ...SETTINGS, spendCaps: [{ currency: 'thb', dailyCapMinor: 1, monthlyCapMinor: 1 }] },
      ],
      [`${BASE}/kill-switch`, { state: 'stopped', reason: 'because I said so' }],
      [`${BASE}/kill-switch`, { state: 'paused', reason: 'overspend' }],
    ] as const) {
      expect((await send({ method: 'PUT', url, payload })).statusCode).toBe(400);
    }
    expect(api.mediaPort.calls).toHaveLength(2);
  });

  it('defaults the proposal window to 7 days and passes the changes through', async () => {
    const { windowDays: _window, ...withoutWindow } = DRAFT;
    await send({ method: 'POST', url: `${BASE}/proposals`, payload: withoutWindow });
    await send({ method: 'PUT', url: PROPOSAL, payload: { ...DRAFT, windowDays: 28 } });
    expect(api.mediaPort.calls.map((call) => call.args.slice(2))).toEqual([
      [DRAFT],
      [BUDGET_PROPOSAL_1, { ...DRAFT, windowDays: 28 }],
    ]);
  });

  it.each([
    ['no changes', { ...DRAFT, changes: [] }],
    ['a window of 14 days', { ...DRAFT, windowDays: 14 }],
    [
      'a campaign id that is not a Meta id',
      { ...DRAFT, changes: [{ ...DRAFT.changes[0], campaignId: 'act_1' }] },
    ],
    ['a zero budget', { ...DRAFT, changes: [{ ...DRAFT.changes[0], currentDailyBudgetMinor: 0 }] }],
    [
      'a fractional budget',
      { ...DRAFT, changes: [{ ...DRAFT.changes[0], proposedDailyBudgetMinor: 1.5 }] },
    ],
    ['an empty rationale', { ...DRAFT, rationale: '' }],
    ['an unknown field', { ...DRAFT, applyNow: true }],
  ])('refuses a proposal with %s before the module is called', async (_name, payload) => {
    for (const url of [`${BASE}/proposals`, `${BASE}/proposals/preview`]) {
      expect((await send({ method: 'POST', url, payload })).statusCode).toBe(400);
    }
    expect(api.mediaPort.calls).toHaveLength(0);
  });

  it('previews with every violation and the cited numbers', async () => {
    const response = await send({
      method: 'POST',
      url: `${BASE}/proposals/preview`,
      payload: DRAFT,
    });
    expect(response.json()).toMatchObject({
      allowed: false,
      violations: [{ code: 'max_change_exceeded', campaignId: '11', limit: 3_000, actual: 5_000 }],
      changes: [{ campaignId: '11', cited: { current: { cplMinor: 10_000 } } }],
    });
  });

  it('lists with an opaque cursor and a status filter', async () => {
    const first = await send({ method: 'GET', url: `${BASE}/proposals?status=expired&limit=1` });
    const body = first.json<{ items: unknown[]; nextCursor: string; killSwitch: unknown }>();
    expect(body.items).toEqual([budgetProposalDto()]);
    expect(body.killSwitch).toEqual({ state: 'active' });
    await send({
      method: 'GET',
      url: `${BASE}/proposals?cursor=${encodeURIComponent(body.nextCursor)}`,
    });
    expect(api.mediaPort.calls.map((call) => call.args[2])).toEqual([
      { status: 'expired', limit: 1, before: undefined },
      { status: undefined, limit: 50, before: BUDGET_PROPOSAL_1 },
    ]);
    expect(
      (await send({ method: 'GET', url: `${BASE}/proposals?cursor=garbage` })).statusCode,
    ).toBe(400);
  });

  it('returns one proposal with its snapshot', async () => {
    const response = await send({ method: 'GET', url: PROPOSAL });
    expect(response.json()).toMatchObject({
      id: BUDGET_PROPOSAL_1,
      snapshot: { asOf: '2026-11-30', campaigns: [{ campaignId: '11' }] },
      killSwitch: { state: 'active' },
    });
  });

  it('decides with an optional note and marks applied with a required one', async () => {
    await send({ method: 'POST', url: `${PROPOSAL}/approve`, payload: { note: 'ok' } });
    await send({ method: 'POST', url: `${PROPOSAL}/reject`, payload: {} });
    await send({ method: 'POST', url: `${PROPOSAL}/mark-applied`, payload: { note: 'เสร็จ' } });
    expect(api.mediaPort.calls.map((call) => [call.method, call.args[3]])).toEqual([
      ['decideProposal', { decision: 'approve', note: 'ok' }],
      ['decideProposal', { decision: 'reject', note: undefined }],
      ['markApplied', 'เสร็จ'],
    ]);
    for (const [url, payload] of [
      [`${PROPOSAL}/mark-applied`, {}],
      [`${PROPOSAL}/mark-applied`, { note: '' }],
      [`${PROPOSAL}/approve`, { note: 'ก'.repeat(2_001) }],
    ] as const) {
      expect((await send({ method: 'POST', url, payload })).statusCode).toBe(400);
    }
    expect(api.mediaPort.calls).toHaveLength(3);
  });

  it.each([
    ['NOT_FOUND', 404],
    ['CONFLICT', 409],
    ['VALIDATION_FAILED', 400],
  ] as const)('turns a module %s into %d without leaking the message', async (code, status) => {
    api.mediaPort.next = err(new AppError(code, 'secret internal detail'));
    const response = await send({ method: 'POST', url: `${PROPOSAL}/submit` });
    expect(response.statusCode).toBe(status);
    expect(response.json()).toMatchObject({ code });
    expect(response.body).not.toContain('secret internal detail');
  });
});
