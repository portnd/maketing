import { AppError, err } from '@agency-os/kernel';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ROLES, roleGrants, type Permission, type Role } from '../src/auth/permissions.js';
import { encodeIdCursor } from '../src/http/cursor.js';
import {
  ACCOUNT_1,
  ALICE,
  BRAND_1,
  CONTACT_1,
  createTestApi,
  DEAL_1,
  dealDto,
  DRAFT_1,
  forecastDto,
  PROPOSAL_1,
  settingsDto,
  TENANT_A,
  TENANT_B,
  type TestApi,
} from './fakes.js';

const BASE = `/v1/tenants/${TENANT_A}/brands/${BRAND_1}/pipeline`;
const SCOPE = { tenantId: TENANT_A, userId: ALICE };

interface RouteCase {
  readonly name: string;
  readonly method: 'GET' | 'POST' | 'PUT' | 'PATCH';
  readonly url: string;
  readonly permission: Permission;
  readonly status: number;
  readonly payload?: Record<string, unknown>;
}

const PROPOSAL_BODY = {
  dealId: DEAL_1,
  title: 'Sound bath workshop',
  lines: [{ description: 'Workshop', quantity: 2, unitPriceMinor: 2_500_000 }],
  validUntil: '2026-12-31',
  bodyMarkdown: '# ข้อเสนอ',
};

/** Every pipeline route with a valid request and the permission it must require. */
const ROUTES: readonly RouteCase[] = [
  { name: 'read ICP', method: 'GET', url: `${BASE}/icp`, permission: 'pipeline.read', status: 200 },
  {
    name: 'save ICP',
    method: 'PUT',
    url: `${BASE}/icp`,
    permission: 'pipeline.write',
    status: 200,
    payload: { industries: ['Technology'], sizeBands: ['201_500'], regions: [], roles: [] },
  },
  {
    name: 'list accounts',
    method: 'GET',
    url: `${BASE}/accounts`,
    permission: 'pipeline.read',
    status: 200,
  },
  {
    name: 'create account',
    method: 'POST',
    url: `${BASE}/accounts`,
    permission: 'pipeline.write',
    status: 201,
    payload: { name: 'Siam Tech', source: 'public_website' },
  },
  {
    name: 'get account',
    method: 'GET',
    url: `${BASE}/accounts/${ACCOUNT_1}`,
    permission: 'pipeline.read',
    status: 200,
  },
  {
    name: 'update account',
    method: 'PATCH',
    url: `${BASE}/accounts/${ACCOUNT_1}`,
    permission: 'pipeline.write',
    status: 200,
    payload: { status: 'engaged' },
  },
  {
    name: 'list contacts',
    method: 'GET',
    url: `${BASE}/accounts/${ACCOUNT_1}/contacts`,
    permission: 'pipeline.read',
    status: 200,
  },
  {
    name: 'add contact',
    method: 'POST',
    url: `${BASE}/accounts/${ACCOUNT_1}/contacts`,
    permission: 'pipeline.write',
    status: 201,
    payload: { fullName: 'คุณสมหญิง', source: 'event' },
  },
  {
    name: 'opt out contact',
    method: 'POST',
    url: `${BASE}/contacts/${CONTACT_1}/opt-out`,
    permission: 'pipeline.write',
    status: 200,
  },
  {
    name: 'list deals',
    method: 'GET',
    url: `${BASE}/deals`,
    permission: 'pipeline.read',
    status: 200,
  },
  {
    name: 'create deal',
    method: 'POST',
    url: `${BASE}/deals`,
    permission: 'pipeline.write',
    status: 201,
    payload: { accountId: ACCOUNT_1, title: 'Workshop', valueMinor: 12_000_000 },
  },
  {
    name: 'get deal',
    method: 'GET',
    url: `${BASE}/deals/${DEAL_1}`,
    permission: 'pipeline.read',
    status: 200,
  },
  {
    name: 'update deal',
    method: 'PATCH',
    url: `${BASE}/deals/${DEAL_1}`,
    permission: 'pipeline.write',
    status: 200,
    payload: { valueMinor: 1 },
  },
  {
    name: 'move deal stage',
    method: 'POST',
    url: `${BASE}/deals/${DEAL_1}/stage`,
    permission: 'pipeline.write',
    status: 200,
    payload: { stage: 'contacted' },
  },
  {
    name: 'forecast',
    method: 'GET',
    url: `${BASE}/forecast`,
    permission: 'pipeline.read',
    status: 200,
  },
  {
    name: 'list outreach',
    method: 'GET',
    url: `${BASE}/outreach`,
    permission: 'pipeline.read',
    status: 200,
  },
  {
    name: 'draft outreach',
    method: 'POST',
    url: `${BASE}/outreach`,
    permission: 'pipeline.write',
    status: 201,
    payload: { contactId: CONTACT_1, channel: 'linkedin', body: 'สวัสดีครับ' },
  },
  {
    name: 'get outreach',
    method: 'GET',
    url: `${BASE}/outreach/${DRAFT_1}`,
    permission: 'pipeline.read',
    status: 200,
  },
  {
    name: 'submit outreach',
    method: 'POST',
    url: `${BASE}/outreach/${DRAFT_1}/submission`,
    permission: 'pipeline.write',
    status: 200,
  },
  {
    name: 'decide outreach',
    method: 'POST',
    url: `${BASE}/outreach/${DRAFT_1}/decision`,
    permission: 'pipeline.approve',
    status: 200,
    payload: { decision: 'approve' },
  },
  {
    name: 'mark outreach sent',
    method: 'POST',
    url: `${BASE}/outreach/${DRAFT_1}/sent`,
    permission: 'pipeline.write',
    status: 200,
  },
  {
    name: 'list proposals',
    method: 'GET',
    url: `${BASE}/proposals`,
    permission: 'pipeline.read',
    status: 200,
  },
  {
    name: 'draft proposal',
    method: 'POST',
    url: `${BASE}/proposals`,
    permission: 'pipeline.write',
    status: 201,
    payload: PROPOSAL_BODY,
  },
  {
    name: 'get proposal',
    method: 'GET',
    url: `${BASE}/proposals/${PROPOSAL_1}`,
    permission: 'pipeline.read',
    status: 200,
  },
  {
    name: 'submit proposal',
    method: 'POST',
    url: `${BASE}/proposals/${PROPOSAL_1}/submission`,
    permission: 'pipeline.write',
    status: 200,
  },
  {
    name: 'decide proposal',
    method: 'POST',
    url: `${BASE}/proposals/${PROPOSAL_1}/decision`,
    permission: 'pipeline.approve',
    status: 200,
    payload: { decision: 'reject', note: 'ราคาสูงไป' },
  },
  {
    name: 'mark proposal sent',
    method: 'POST',
    url: `${BASE}/proposals/${PROPOSAL_1}/sent`,
    permission: 'pipeline.write',
    status: 200,
  },
  {
    name: 'record proposal outcome',
    method: 'POST',
    url: `${BASE}/proposals/${PROPOSAL_1}/outcome`,
    permission: 'pipeline.write',
    status: 200,
    payload: { outcome: 'accepted' },
  },
];

const byName = (name: string): RouteCase => {
  const route = ROUTES.find((candidate) => candidate.name === name);
  if (route === undefined) throw new Error(`no route ${name}`);
  return route;
};

describe('pipeline routes', () => {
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
    api.pipelinePort.calls.length = 0;
    api.pipelinePort.next = undefined;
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

    it('exercises both outcomes and every route', () => {
      expect(allowed.length).toBeGreaterThan(0);
      expect(denied.length).toBeGreaterThan(0);
      expect(ROUTES).toHaveLength(28);
    });

    it.each(allowed)('%s as %s is allowed', async (_name, role, route) => {
      asRole(role);
      const response = await send(route);
      expect(response.statusCode).toBe(route.status);
      expect(api.pipelinePort.calls).toHaveLength(1);
    });

    it.each(denied)(
      '%s as %s is forbidden before the module is called',
      async (_name, role, route) => {
        asRole(role);
        const response = await send(route);
        expect(response.statusCode).toBe(403);
        expect(response.json()).toMatchObject({ code: 'FORBIDDEN' });
        expect(api.pipelinePort.calls).toHaveLength(0);
      },
    );
  });

  it.each(ROUTES)('$name: anonymous callers get 401 and reach nothing', async (route) => {
    const response = await send(route, false);
    expect(response.statusCode).toBe(401);
    expect(api.pipelinePort.calls).toHaveLength(0);
  });

  it.each(ROUTES)(
    '$name: a non-member gets 404 for the tenant and reaches nothing',
    async (route) => {
      const response = await send({ ...route, url: route.url.replace(TENANT_A, TENANT_B) });
      expect(response.statusCode).toBe(404);
      expect(api.pipelinePort.calls).toHaveLength(0);
    },
  );

  it('passes the caller scope, brand and validated body to the module', async () => {
    const response = await send({
      ...byName('create account'),
      payload: {
        name: 'Siam Tech',
        website: 'https://siamtech.example',
        fitScore: 80,
        fitReason: 'มีโปรแกรม wellbeing',
        source: 'linkedin_manual',
      },
    });
    expect(response.statusCode).toBe(201);
    expect(api.pipelinePort.calls).toEqual([
      {
        method: 'createAccount',
        args: [
          SCOPE,
          BRAND_1,
          {
            name: 'Siam Tech',
            website: 'https://siamtech.example',
            fitScore: 80,
            fitReason: 'มีโปรแกรม wellbeing',
            source: 'linkedin_manual',
          },
        ],
      },
    ]);
  });

  it('returns settings, the forecast and a deal page with an opaque cursor', async () => {
    expect((await send(byName('read ICP'))).json()).toEqual(settingsDto());
    expect((await send(byName('forecast'))).json()).toEqual(forecastDto());
    const deals = await send({
      method: 'GET',
      url: `${BASE}/deals?stage=lead&accountId=${ACCOUNT_1}&limit=10`,
    });
    expect(deals.json()).toEqual({ items: [dealDto()], nextCursor: encodeIdCursor(DEAL_1) });
    expect(api.pipelinePort.calls.at(-1)).toEqual({
      method: 'listDeals',
      args: [SCOPE, BRAND_1, { stage: 'lead', accountId: ACCOUNT_1 }, { limit: 10 }],
    });
  });

  it('decodes a cursor into the last id seen and refuses a forged one', async () => {
    await send({
      method: 'GET',
      url: `${BASE}/accounts?cursor=${encodeIdCursor(ACCOUNT_1)}&status=engaged`,
    });
    expect(api.pipelinePort.calls.at(-1)).toEqual({
      method: 'listAccounts',
      args: [SCOPE, BRAND_1, { status: 'engaged' }, { limit: 50, after: ACCOUNT_1 }],
    });
    for (const list of ['accounts', 'deals', 'outreach', 'proposals']) {
      const response = await send({ method: 'GET', url: `${BASE}/${list}?cursor=not-a-cursor` });
      expect(response.statusCode).toBe(400);
    }
  });

  it('passes list filters for outreach and proposals', async () => {
    await send({
      method: 'GET',
      url: `${BASE}/outreach?status=pending_approval&accountId=${ACCOUNT_1}`,
    });
    await send({ method: 'GET', url: `${BASE}/proposals?status=sent&dealId=${DEAL_1}` });
    expect(api.pipelinePort.calls.map((call) => call.args.slice(2))).toEqual([
      [{ status: 'pending_approval', accountId: ACCOUNT_1 }, { limit: 50 }],
      [{ status: 'sent', dealId: DEAL_1 }, { limit: 50 }],
    ]);
  });

  it('passes ids from the path and the decision to the module', async () => {
    await send(byName('decide proposal'));
    await send(byName('record proposal outcome'));
    await send(byName('move deal stage'));
    await send(byName('opt out contact'));
    expect(api.pipelinePort.calls).toEqual([
      {
        method: 'decideProposal',
        args: [SCOPE, BRAND_1, PROPOSAL_1, { decision: 'reject', note: 'ราคาสูงไป' }],
      },
      { method: 'recordProposalOutcome', args: [SCOPE, BRAND_1, PROPOSAL_1, 'accepted'] },
      { method: 'moveDealStage', args: [SCOPE, BRAND_1, DEAL_1, { stage: 'contacted' }] },
      { method: 'optOutContact', args: [SCOPE, BRAND_1, CONTACT_1] },
    ]);
  });

  it.each([
    ['account without a source', 'create account', { name: 'X' }],
    ['account with an unknown source', 'create account', { name: 'X', source: 'scraped' }],
    [
      'account with a plain-http website',
      'create account',
      { name: 'X', source: 'referral', website: 'http://x.example' },
    ],
    [
      'account with a fit score over 100',
      'create account',
      { name: 'X', source: 'referral', fitScore: 101 },
    ],
    [
      'account with an extra field',
      'create account',
      { name: 'X', source: 'referral', ownerId: 'u' },
    ],
    [
      'ICP with an unknown size band',
      'save ICP',
      { industries: [], sizeBands: ['huge'], regions: [], roles: [] },
    ],
    [
      'ICP with a fractional probability',
      'save ICP',
      {
        industries: [],
        sizeBands: [],
        regions: [],
        roles: [],
        stageProbabilities: { lead: 1.5, contacted: 20, proposal_sent: 50, negotiating: 70 },
      },
    ],
    ['contact without a source', 'add contact', { fullName: 'A' }],
    [
      'deal with a fractional value',
      'create deal',
      { accountId: ACCOUNT_1, title: 'x', valueMinor: 10.5 },
    ],
    [
      'deal with a negative value',
      'create deal',
      { accountId: ACCOUNT_1, title: 'x', valueMinor: -1 },
    ],
    [
      'deal with a lowercase currency',
      'create deal',
      { accountId: ACCOUNT_1, title: 'x', valueMinor: 1, currency: 'thb' },
    ],
    [
      'deal with a malformed date',
      'create deal',
      { accountId: ACCOUNT_1, title: 'x', valueMinor: 1, expectedCloseDate: '31/12/2026' },
    ],
    ['stage move to an unknown stage', 'move deal stage', { stage: 'closed' }],
    [
      'outreach on an unknown channel',
      'draft outreach',
      { contactId: CONTACT_1, channel: 'sms', body: 'x' },
    ],
    [
      'outreach to a malformed contact id',
      'draft outreach',
      { contactId: 'nope', channel: 'email', body: 'x' },
    ],
    ['decision other than approve or reject', 'decide outreach', { decision: 'maybe' }],
    ['proposal without lines', 'draft proposal', { ...PROPOSAL_BODY, lines: [] }],
    [
      'proposal with a fractional quantity',
      'draft proposal',
      {
        ...PROPOSAL_BODY,
        lines: [{ description: 'x', quantity: 1.5, unitPriceMinor: 1 }],
      },
    ],
    [
      'proposal with a VAT rate above 30%',
      'draft proposal',
      { ...PROPOSAL_BODY, vatRateBp: 3_001 },
    ],
    ['proposal that sets its own totals', 'draft proposal', { ...PROPOSAL_BODY, totalMinor: 1 }],
    ['outcome other than accepted or declined', 'record proposal outcome', { outcome: 'ghosted' }],
  ] as const)('rejects %s before the module is called', async (_name, routeName, payload) => {
    const response = await send({ ...byName(routeName), payload });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(api.pipelinePort.calls).toHaveLength(0);
  });

  it('rejects malformed ids in the path before the module is called', async () => {
    const response = await send({ method: 'GET', url: `${BASE}/deals/not-a-uuid` });
    expect(response.statusCode).toBe(400);
    expect(api.pipelinePort.calls).toHaveLength(0);
  });

  it.each([
    ['NOT_FOUND', 404],
    ['CONFLICT', 409],
    ['VALIDATION_FAILED', 400],
  ] as const)('maps a module %s to %i without its message', async (code, status) => {
    api.pipelinePort.next = err(new AppError(code, 'The contact opted out (secret detail)'));
    const response = await send(byName('draft outreach'));
    expect(response.statusCode).toBe(status);
    expect(response.json()).toMatchObject({ code });
    expect(response.body).not.toContain('secret detail');
  });

  it('never logs contact personal data from requests or responses', async () => {
    api.logs.length = 0;
    await send({
      ...byName('add contact'),
      payload: { fullName: 'คุณสมหญิง', email: 'somying@siamtech.example', source: 'event' },
    });
    await send(byName('list contacts'));
    const logged = JSON.stringify(api.logs);
    expect(logged).not.toContain('somying');
    expect(logged).not.toContain('สมหญิง');
  });

  it('documents every route in the OpenAPI contract under the pipeline tag', async () => {
    const response = await api.app.inject({ method: 'GET', url: '/openapi.json' });
    const paths = response.json<{
      paths: Record<string, Record<string, { tags?: string[] }>>;
    }>().paths;
    const pipelinePaths = Object.entries(paths).filter(([path]) => path.includes('/pipeline/'));
    const operations = pipelinePaths.flatMap(([, methods]) => Object.values(methods));
    expect(operations).toHaveLength(ROUTES.length);
    for (const operation of operations) expect(operation.tags).toEqual(['pipeline']);
  });
});
