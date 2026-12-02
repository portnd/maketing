import { AppError, err } from '@agency-os/kernel';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  PERMISSIONS,
  ROLES,
  roleGrants,
  type Permission,
  type Role,
} from '../src/auth/permissions.js';
import {
  ALICE,
  ANOMALY_1,
  anomalyDto,
  BRAND_1,
  CONNECTION_1,
  connectionDto,
  createTestApi,
  marketingDayDto,
  metaAdsCampaignDayDto,
  pageTwoReportDto,
  TENANT_A,
  weeklySummaryDto,
  type TestApi,
} from './fakes.js';

const BASE = `/v1/tenants/${TENANT_A}/brands/${BRAND_1}/connections`;

interface RouteCase {
  readonly name: string;
  readonly method: 'GET' | 'POST';
  readonly url: string;
  readonly permission: Permission;
  readonly payload?: Record<string, unknown>;
  readonly status: number;
}

const LIST: RouteCase = {
  name: 'list connections',
  method: 'GET',
  url: BASE,
  permission: 'analytics.read',
  status: 200,
};
const ADD: RouteCase = {
  name: 'add connection',
  method: 'POST',
  url: BASE,
  permission: 'analytics.manage',
  payload: { provider: 'search_console', externalAccount: 'sc-domain:example.com' },
  status: 201,
};
const SET_STATUS: RouteCase = {
  name: 'set connection status',
  method: 'POST',
  url: `${BASE}/${CONNECTION_1}/status`,
  permission: 'analytics.manage',
  payload: { status: 'paused' },
  status: 200,
};

const PAGE_TWO: RouteCase = {
  name: 'SEO page-two report',
  method: 'GET',
  url: `/v1/tenants/${TENANT_A}/brands/${BRAND_1}/reports/seo-page-two`,
  permission: 'analytics.read',
  status: 200,
};

const MARKETING_DAILY: RouteCase = {
  name: 'marketing daily report',
  method: 'GET',
  url: `/v1/tenants/${TENANT_A}/brands/${BRAND_1}/reports/marketing-daily?from=2026-11-01&to=2026-11-28`,
  permission: 'analytics.read',
  status: 200,
};

const META_ADS_PATH = `/v1/tenants/${TENANT_A}/brands/${BRAND_1}/reports/meta-ads-daily`;
const META_ADS_DAILY: RouteCase = {
  name: 'Meta Ads daily report',
  method: 'GET',
  url: `${META_ADS_PATH}?from=2026-11-01&to=2026-11-28`,
  permission: 'analytics.read',
  status: 200,
};

const BRAND_PATH = `/v1/tenants/${TENANT_A}/brands/${BRAND_1}`;
const WEEKLY: RouteCase = {
  name: 'weekly summary',
  method: 'GET',
  url: `${BRAND_PATH}/reports/weekly`,
  permission: 'analytics.read',
  status: 200,
};
const ANOMALIES: RouteCase = {
  name: 'list anomalies',
  method: 'GET',
  url: `${BRAND_PATH}/anomalies`,
  permission: 'analytics.read',
  status: 200,
};
const ACKNOWLEDGE: RouteCase = {
  name: 'acknowledge anomaly',
  method: 'POST',
  url: `${BRAND_PATH}/anomalies/${ANOMALY_1}/acknowledge`,
  permission: 'analytics.manage',
  status: 200,
};

/** Every analytics route with a valid request and the permission it must require. */
const ROUTES: readonly RouteCase[] = [
  LIST,
  ADD,
  SET_STATUS,
  PAGE_TWO,
  MARKETING_DAILY,
  META_ADS_DAILY,
  WEEKLY,
  ANOMALIES,
  ACKNOWLEDGE,
];

describe('analytics routes', () => {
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
    api.analyticsPort.calls.length = 0;
    api.analyticsPort.next = undefined;
    api.analyticsPort.nextPageTwo = undefined;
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

  it('declares an analytics permission for every route', () => {
    const analyticsPermissions = PERMISSIONS.filter((p) => p.startsWith('analytics.'));
    expect(new Set(ROUTES.map((r) => r.permission))).toEqual(new Set(analyticsPermissions));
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

    it.each(allowed)('%s as %s is allowed', async (_name, role, route) => {
      asRole(role);
      const response = await send(route);
      expect(response.statusCode).toBe(route.status);
      expect(api.analyticsPort.calls).toHaveLength(1);
    });

    it.each(denied)(
      '%s as %s is forbidden before the module is called',
      async (_name, role, route) => {
        asRole(role);
        const response = await send(route);
        expect(response.statusCode).toBe(403);
        expect(response.json()).toMatchObject({ code: 'FORBIDDEN' });
        expect(api.analyticsPort.calls).toHaveLength(0);
      },
    );
  });

  it.each(ROUTES)('$name: anonymous callers get 401 and reach nothing', async (route) => {
    const response = await send(route, false);
    expect(response.statusCode).toBe(401);
    expect(api.analyticsPort.calls).toHaveLength(0);
  });

  it('lists connections with their progress and passes the scope down', async () => {
    const response = await send(LIST);
    expect(response.json()).toEqual({ items: [connectionDto()] });
    expect(api.analyticsPort.calls[0]?.args).toEqual([
      { tenantId: TENANT_A, userId: ALICE },
      BRAND_1,
    ]);
  });

  it.each([
    ['search_console', 'sc-domain:example.com'],
    ['ga4', '123456789'],
  ])('adds a %s connection with the account as given', async (provider, externalAccount) => {
    const response = await send({ ...ADD, payload: { provider, externalAccount } });
    expect(response.statusCode).toBe(201);
    expect(api.analyticsPort.calls[0]).toEqual({
      method: 'addConnection',
      args: [{ tenantId: TENANT_A, userId: ALICE }, BRAND_1, { provider, externalAccount }],
    });
  });

  it('adds a Meta ad account with its token and never sends the token back', async () => {
    const accessToken = `EAAB${'t'.repeat(60)}`;
    const response = await send({
      ...ADD,
      payload: { provider: 'meta_ads', externalAccount: 'act_1', accessToken },
    });
    expect(response.statusCode).toBe(201);
    expect(response.body).not.toContain(accessToken);
    expect(api.analyticsPort.calls[0]?.args[2]).toEqual({
      provider: 'meta_ads',
      externalAccount: 'act_1',
      accessToken,
    });
  });

  it('pauses and resumes', async () => {
    const response = await send(SET_STATUS);
    expect(response.json()).toMatchObject({ status: 'paused' });
    expect(api.analyticsPort.calls[0]?.args.slice(1)).toEqual([BRAND_1, CONNECTION_1, 'paused']);
  });

  it.each([
    ['another provider', { provider: 'tiktok_ads', externalAccount: '1' }],
    [
      'an over-long token',
      { provider: 'meta_ads', externalAccount: 'act_1', accessToken: 'x'.repeat(1025) },
    ],
    ['an empty token', { provider: 'meta_ads', externalAccount: 'act_1', accessToken: '' }],
    ['an empty account', { provider: 'search_console', externalAccount: '' }],
    ['an over-long account', { provider: 'search_console', externalAccount: 'x'.repeat(501) }],
    [
      'an unknown field',
      { provider: 'search_console', externalAccount: 'sc-domain:a.co', credential: 'x' },
    ],
  ])('rejects %s before the module is called', async (_case, payload) => {
    const response = await send({ method: 'POST', url: BASE, payload });
    expect(response.statusCode).toBe(400);
    expect(api.analyticsPort.calls).toHaveLength(0);
  });

  it.each([
    ['a status people cannot set', { status: 'needs_attention' }],
    ['a revoked status', { status: 'revoked' }],
  ])('rejects %s', async (_case, payload) => {
    const response = await send({ method: 'POST', url: `${BASE}/${CONNECTION_1}/status`, payload });
    expect(response.statusCode).toBe(400);
  });

  describe('SEO page-two report', () => {
    it('applies the default period, threshold and size', async () => {
      const response = await send(PAGE_TWO);
      expect(response.json()).toEqual(pageTwoReportDto());
      expect(api.analyticsPort.calls[0]).toEqual({
        method: 'pageTwoKeywords',
        args: [
          { tenantId: TENANT_A, userId: ALICE },
          BRAND_1,
          { days: 28, minImpressions: 10, limit: 100 },
        ],
      });
    });

    it('passes the parameters through', async () => {
      await send({ ...PAGE_TWO, url: `${PAGE_TWO.url}?days=90&minImpressions=1&limit=500` });
      expect(api.analyticsPort.calls[0]?.args[2]).toEqual({
        days: 90,
        minImpressions: 1,
        limit: 500,
      });
    });

    it.each([
      'days=6',
      'days=91',
      'days=abc',
      'minImpressions=0',
      'limit=501',
      'limit=2.5',
      'brand=other',
    ])('rejects ?%s before the module is called', async (query) => {
      const response = await send({ ...PAGE_TWO, url: `${PAGE_TWO.url}?${query}` });
      expect(response.statusCode).toBe(400);
      expect(api.analyticsPort.calls).toHaveLength(0);
    });

    it('leaves the window out when nothing has synced', async () => {
      api.analyticsPort.nextPageTwo = { targetPosition: 5, items: [] };
      const response = await send(PAGE_TWO);
      expect(response.json()).toEqual({ targetPosition: 5, items: [] });
    });
  });

  describe('marketing daily report', () => {
    it('passes the range through and lists the days', async () => {
      const response = await send(MARKETING_DAILY);
      expect(response.json()).toEqual({ items: [marketingDayDto()] });
      expect(api.analyticsPort.calls[0]?.args.slice(1)).toEqual([
        BRAND_1,
        { from: '2026-11-01', to: '2026-11-28' },
      ]);
    });

    it.each([
      '',
      '?from=2026-11-01',
      '?from=2026-11-01&to=28-11-2026',
      '?from=2026-11-01&to=2026-11-28&x=1',
    ])('rejects %j before the module is called', async (query) => {
      const response = await send({
        ...MARKETING_DAILY,
        url: `/v1/tenants/${TENANT_A}/brands/${BRAND_1}/reports/marketing-daily${query}`,
      });
      expect(response.statusCode).toBe(400);
      expect(api.analyticsPort.calls).toHaveLength(0);
    });
  });

  describe('Meta Ads daily report', () => {
    it('passes the range through and lists the campaign days', async () => {
      const response = await send(META_ADS_DAILY);
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ items: [metaAdsCampaignDayDto()] });
      expect(api.analyticsPort.calls[0]).toEqual({
        method: 'metaAdsDaily',
        args: [
          { tenantId: TENANT_A, userId: ALICE },
          BRAND_1,
          { from: '2026-11-01', to: '2026-11-28' },
        ],
      });
    });

    it.each([
      '',
      '?from=2026-11-01',
      '?from=2026-11-01&to=28-11-2026',
      '?from=2026-11-01&to=2026-11-28&x=1',
    ])('rejects %j before the module is called', async (query) => {
      const response = await send({ ...META_ADS_DAILY, url: `${META_ADS_PATH}${query}` });
      expect(response.statusCode).toBe(400);
      expect(api.analyticsPort.calls).toHaveLength(0);
    });

    it.each([
      ['a backwards range', 'from=2026-11-28&to=2026-11-01'],
      ['more than 366 days', 'from=2025-11-28&to=2026-11-29'],
    ])('answers 400 when the module refuses %s', async (_case, query) => {
      api.analyticsPort.next = err(
        new AppError('VALIDATION_FAILED', 'The range must run forwards', {
          details: { fields: ['from', 'to'] },
        }),
      );
      const response = await send({ ...META_ADS_DAILY, url: `${META_ADS_PATH}?${query}` });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ code: 'VALIDATION_FAILED' });
    });

    it('answers 404 when the module does not know the brand', async () => {
      api.analyticsPort.next = err(new AppError('NOT_FOUND', 'Brand not found'));
      const response = await send(META_ADS_DAILY);
      expect(response.statusCode).toBe(404);
      expect(response.json()).toMatchObject({ code: 'NOT_FOUND' });
    });

    it('rejects a malformed brand id before the module is called', async () => {
      const response = await send({
        ...META_ADS_DAILY,
        url: `/v1/tenants/${TENANT_A}/brands/not-a-uuid/reports/meta-ads-daily?from=2026-11-01&to=2026-11-28`,
      });
      expect(response.statusCode).toBe(400);
      expect(api.analyticsPort.calls).toHaveLength(0);
    });
  });

  it('rejects a malformed connection id', async () => {
    const response = await send({
      method: 'POST',
      url: `${BASE}/not-a-uuid/status`,
      payload: { status: 'paused' },
    });
    expect(response.statusCode).toBe(400);
  });

  it.each([
    ['CONFLICT', 409],
    ['NOT_FOUND', 404],
    ['VALIDATION_FAILED', 400],
  ] as const)('maps the module refusing with %s to %i', async (code, status) => {
    api.analyticsPort.next = err(new AppError(code, 'no'));
    const response = await send(ADD);
    expect(response.statusCode).toBe(status);
    expect(response.json()).toMatchObject({ code });
  });
  describe('weekly summary', () => {
    it('passes the week through and returns the summary as is', async () => {
      const response = await send({ ...WEEKLY, url: `${WEEKLY.url}?weekStart=2026-11-23` });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual(weeklySummaryDto());
      expect(api.analyticsPort.calls[0]).toEqual({
        method: 'weeklySummary',
        args: [{ tenantId: TENANT_A, userId: ALICE }, BRAND_1, { weekStart: '2026-11-23' }],
      });
    });

    it('leaves the week to the module when none is given', async () => {
      await send(WEEKLY);
      expect(api.analyticsPort.calls[0]?.args[2]).toEqual({ weekStart: undefined });
    });

    it.each([['30/11/2026'], ['2026-11-31'], ['x']])(
      'rejects weekStart=%s before the module is called',
      async (weekStart) => {
        const response = await send({ ...WEEKLY, url: `${WEEKLY.url}?weekStart=${weekStart}` });
        expect(response.statusCode).toBe(400);
        expect(api.analyticsPort.calls).toHaveLength(0);
      },
    );

    it('rejects unknown parameters', async () => {
      const response = await send({ ...WEEKLY, url: `${WEEKLY.url}?days=7` });
      expect(response.statusCode).toBe(400);
    });

    it('passes a module refusal through as a problem', async () => {
      api.analyticsPort.next = err(new AppError('VALIDATION_FAILED', 'weekStart must be a Monday'));
      const response = await send(WEEKLY);
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ code: 'VALIDATION_FAILED' });
    });
  });

  describe('anomalies', () => {
    it('lists a page with an opaque cursor to the next', async () => {
      const response = await send(ANOMALIES);
      const body = response.json<{ items: unknown[]; nextCursor: string }>();
      expect(body.items).toEqual([anomalyDto()]);
      expect(api.analyticsPort.calls[0]).toEqual({
        method: 'listAnomalies',
        args: [{ tenantId: TENANT_A, userId: ALICE }, BRAND_1, { status: undefined, limit: 50 }],
      });

      api.analyticsPort.calls.length = 0;
      await send({
        ...ANOMALIES,
        url: `${ANOMALIES.url}?status=open&limit=10&cursor=${body.nextCursor}`,
      });
      expect(api.analyticsPort.calls[0]?.args[2]).toEqual({
        status: 'open',
        limit: 10,
        after: ANOMALY_1,
      });
    });

    it.each([
      ['an unknown status', '?status=closed'],
      ['a page too large', '?limit=101'],
      ['an empty page', '?limit=0'],
      ['a forged cursor', '?cursor=not-a-cursor!'],
      ['an unknown parameter', '?severity=critical'],
    ])('rejects %s before the module is called', async (_case, query) => {
      const response = await send({ ...ANOMALIES, url: `${ANOMALIES.url}${query}` });
      expect(response.statusCode).toBe(400);
      expect(api.analyticsPort.calls).toHaveLength(0);
    });

    it('acknowledges as the caller', async () => {
      const response = await send(ACKNOWLEDGE);
      expect(response.json()).toMatchObject({ status: 'acknowledged', acknowledgedBy: ALICE });
      expect(api.analyticsPort.calls[0]).toEqual({
        method: 'acknowledgeAnomaly',
        args: [{ tenantId: TENANT_A, userId: ALICE }, BRAND_1, ANOMALY_1],
      });
    });

    it('rejects a malformed anomaly id and reports an unknown one as 404', async () => {
      const malformed = await send({
        ...ACKNOWLEDGE,
        url: `${BRAND_PATH}/anomalies/x/acknowledge`,
      });
      expect(malformed.statusCode).toBe(400);
      expect(api.analyticsPort.calls).toHaveLength(0);
      api.analyticsPort.next = err(new AppError('NOT_FOUND', 'Anomaly not found'));
      const unknown = await send(ACKNOWLEDGE);
      expect(unknown.statusCode).toBe(404);
    });
  });
});
