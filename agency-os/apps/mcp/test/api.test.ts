import { describe, expect, it } from 'vitest';
import { ApiError, createAgencyApi } from '../src/api.js';
import { BRAND, DOCUMENT, PROFILE, TENANT } from './fixtures.js';

function api(respond: (url: URL, init?: RequestInit) => Response) {
  const requests: {
    url: URL;
    method: string;
    authorization: string | null;
    contentType: string | null;
    body: unknown;
  }[] = [];
  const fetch = (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const headers = new Headers(init?.headers);
    requests.push({
      url,
      method: init?.method ?? 'GET',
      authorization: headers.get('authorization'),
      contentType: headers.get('content-type'),
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
    });
    return Promise.resolve(respond(url, init));
  };
  return {
    requests,
    client: createAgencyApi({ baseUrl: new URL('http://api.internal:8080/'), fetch }),
  };
}

describe('Agency OS API client', () => {
  it('calls each endpoint with the caller token and validates the answer', async () => {
    const { requests, client } = api((url) => {
      if (url.pathname === '/v1/me')
        return Response.json({
          userId: TENANT,
          memberships: [{ tenantId: TENANT, tenantName: 'A', role: 'strategist' }],
        });
      if (url.pathname.endsWith('/brands'))
        return Response.json({
          items: [{ id: BRAND, name: 'B', createdAt: '2026-12-01T00:00:00.000Z' }],
        });
      if (url.pathname.endsWith('/connections')) return Response.json({ items: [] });
      if (url.pathname.endsWith('/marketing-daily')) return Response.json({ items: [] });
      if (url.pathname.endsWith('/meta-ads-daily')) return Response.json({ items: [] });
      return Response.json({ targetPosition: 5, items: [] });
    });
    expect(await client.workspaces('t1')).toEqual([
      { tenantId: TENANT, tenantName: 'A', role: 'strategist' },
    ]);
    expect(await client.brands('t1', TENANT)).toEqual([{ id: BRAND, name: 'B' }]);
    await client.dataConnections('t1', TENANT, BRAND);
    await client.marketingDaily('t1', TENANT, BRAND, { from: '2026-11-01', to: '2026-11-28' });
    await client.metaAdsDaily('t1', TENANT, BRAND, { from: '2026-11-01', to: '2026-11-28' });
    await client.seoPageTwo('t1', TENANT, BRAND, 56);

    expect(requests.map((r) => `${r.url.pathname}${r.url.search}`)).toEqual([
      '/v1/me',
      `/v1/tenants/${TENANT}/brands?limit=100`,
      `/v1/tenants/${TENANT}/brands/${BRAND}/connections`,
      `/v1/tenants/${TENANT}/brands/${BRAND}/reports/marketing-daily?from=2026-11-01&to=2026-11-28`,
      `/v1/tenants/${TENANT}/brands/${BRAND}/reports/meta-ads-daily?from=2026-11-01&to=2026-11-28`,
      `/v1/tenants/${TENANT}/brands/${BRAND}/reports/seo-page-two?days=56&limit=100`,
    ]);
    expect(new Set(requests.map((r) => r.authorization))).toEqual(new Set(['Bearer t1']));
  });

  it('reads the weekly summary and the anomalies, validating both', async () => {
    const summary = {
      week: { start: '2026-11-23', end: '2026-11-29' },
      previousWeek: { start: '2026-11-16', end: '2026-11-22' },
      averageWeeks: { start: '2026-10-26', end: '2026-11-22' },
      complete: true,
      metrics: [],
      channels: [],
      campaigns: [],
      freshness: [],
    };
    const { requests, client } = api((url) =>
      url.pathname.endsWith('/anomalies') ? Response.json({ items: [] }) : Response.json(summary),
    );
    expect(await client.weeklySummary('t1', TENANT, BRAND, '2026-11-23')).toEqual(summary);
    await client.weeklySummary('t1', TENANT, BRAND, undefined);
    expect(await client.anomalies('t1', TENANT, BRAND, 'open')).toEqual([]);
    await client.anomalies('t1', TENANT, BRAND, undefined);
    expect(requests.map((r) => `${r.url.pathname}${r.url.search}`)).toEqual([
      `/v1/tenants/${TENANT}/brands/${BRAND}/reports/weekly?weekStart=2026-11-23`,
      `/v1/tenants/${TENANT}/brands/${BRAND}/reports/weekly`,
      `/v1/tenants/${TENANT}/brands/${BRAND}/anomalies?limit=100&status=open`,
      `/v1/tenants/${TENANT}/brands/${BRAND}/anomalies?limit=100`,
    ]);
    expect(new Set(requests.map((r) => r.authorization))).toEqual(new Set(['Bearer t1']));
  });

  it('refuses a weekly summary that breaks the contract', async () => {
    const { client } = api(() => Response.json({ week: { start: 'x' } }));
    await expect(client.weeklySummary('t', TENANT, BRAND, undefined)).rejects.toMatchObject({
      code: 'UNEXPECTED_RESPONSE',
    });
  });

  it('reads and writes Brand Brain with the caller token', async () => {
    const version = {
      version: 3,
      status: 'draft',
      createdBy: { type: 'user', id: 'u' },
      createdAt: '2026-12-01T00:00:00.000Z',
    };
    const { requests, client } = api((url, init) => {
      if (url.pathname.endsWith('/documents')) return Response.json({ items: [] });
      if (url.pathname.endsWith('/text'))
        return Response.json({
          documentId: DOCUMENT,
          kind: 'faq',
          title: 'FAQ',
          totalChunks: 1,
          chunks: [{ ordinal: 0, content: 'x' }],
        });
      if (url.pathname.endsWith('/search')) return Response.json({ hits: [] });
      if (url.pathname.endsWith('/profiles') && init?.method === 'GET')
        return Response.json({ items: [version] });
      return Response.json({ ...version, profile: PROFILE });
    });
    await client.brandDocuments('t1', TENANT, BRAND);
    expect(
      await client.documentText('t1', TENANT, BRAND, DOCUMENT, { fromChunk: 4, maxChunks: 10 }),
    ).toMatchObject({ totalChunks: 1 });
    await client.searchBrand('t1', TENANT, BRAND, { text: 'ราคา', limit: 5 });
    expect(await client.brandProfiles('t1', TENANT, BRAND)).toEqual([version]);
    await client.brandProfile('t1', TENANT, BRAND);
    await client.brandProfile('t1', TENANT, BRAND, 7);
    expect(await client.saveProfileDraft('t1', TENANT, BRAND, PROFILE)).toMatchObject({
      version: 3,
      profile: PROFILE,
    });

    const brand = `/v1/tenants/${TENANT}/brands/${BRAND}`;
    expect(requests.map((r) => [r.method, `${r.url.pathname}${r.url.search}`])).toEqual([
      ['GET', `${brand}/documents?limit=100`],
      ['GET', `${brand}/documents/${DOCUMENT}/text?fromChunk=4&maxChunks=10`],
      ['POST', `${brand}/search`],
      ['GET', `${brand}/profiles`],
      ['GET', `${brand}/profiles/approved`],
      ['GET', `${brand}/profiles/7`],
      ['POST', `${brand}/profiles`],
    ]);
    expect(requests[2]).toMatchObject({
      contentType: 'application/json',
      body: { query: 'ราคา', limit: 5 },
    });
    expect(requests[6]?.body).toEqual({ profile: PROFILE });
    expect(requests[0]?.contentType).toBeNull();
    expect(new Set(requests.map((r) => r.authorization))).toEqual(new Set(['Bearer t1']));
  });

  it('reads readiness, adds a document and records a requirement status with the caller token', async () => {
    const readiness = {
      score: 10,
      engines: [{ engine: 'media', label: 'โฆษณา', ready: false, score: 0, openBlockers: [] }],
      requirements: [],
    };
    const requirement = {
      key: 'media.approved_budget',
      engine: 'media',
      label: 'งบ',
      howToObtain: 'ถาม',
      level: 'blocker',
      source: 'manual',
      status: 'requested',
      owner: 'client',
    };
    const document = { id: DOCUMENT, kind: 'website', title: 'Home', status: 'pending' };
    let documentStatus = 201;
    const { requests, client } = api((url, init) => {
      if (url.pathname.endsWith('/readiness')) return Response.json(readiness);
      if (init?.method === 'PUT') return Response.json(requirement);
      return Response.json(document, { status: documentStatus });
    });
    expect(await client.dataReadiness('t1', TENANT, BRAND)).toEqual(readiness);
    expect(
      await client.addBrandDocument('t1', TENANT, BRAND, {
        kind: 'website',
        title: 'Home',
        text: 'Welcome',
        sourceUri: 'https://example.com/',
      }),
    ).toEqual({ document, created: true });
    documentStatus = 200;
    expect(
      await client.addBrandDocument('t1', TENANT, BRAND, { kind: 'note', title: 'N', text: 'x' }),
    ).toEqual({ document, created: false });
    expect(
      await client.setRequirementStatus('t1', TENANT, BRAND, 'media.approved_budget', {
        status: 'requested',
        owner: 'client',
        note: 'ถามแล้ว',
        evidenceUrl: 'https://example.com/a',
      }),
    ).toEqual(requirement);
    await client.setRequirementStatus('t1', TENANT, BRAND, 'booking.services', {
      status: 'provided',
    });

    const brand = `/v1/tenants/${TENANT}/brands/${BRAND}`;
    expect(requests.map((r) => [r.method, r.url.pathname])).toEqual([
      ['GET', `${brand}/onboarding/readiness`],
      ['POST', `${brand}/documents`],
      ['POST', `${brand}/documents`],
      ['PUT', `${brand}/onboarding/requirements/media.approved_budget`],
      ['PUT', `${brand}/onboarding/requirements/booking.services`],
    ]);
    expect(requests[1]?.body).toEqual({
      kind: 'website',
      title: 'Home',
      text: 'Welcome',
      sourceUri: 'https://example.com/',
    });
    expect(requests[2]?.body).toEqual({ kind: 'note', title: 'N', text: 'x' });
    expect(requests[3]?.body).toEqual({
      status: 'requested',
      owner: 'client',
      note: 'ถามแล้ว',
      evidenceUrl: 'https://example.com/a',
    });
    expect(requests[4]?.body).toEqual({ status: 'provided' });
    expect(new Set(requests.map((r) => r.authorization))).toEqual(new Set(['Bearer t1']));
  });

  it('never builds a path from a requirement key outside the key format', async () => {
    const { requests, client } = api(() => Response.json({}));
    await expect(
      client.setRequirementStatus('t', TENANT, BRAND, 'media/../admin', { status: 'provided' }),
    ).rejects.toThrow();
    expect(requests).toEqual([]);
  });

  it('refuses a stored profile outside the schema and a bad version or document id', async () => {
    const { requests, client } = api(() =>
      Response.json({
        version: 1,
        status: 'approved',
        createdBy: { type: 'user', id: 'u' },
        createdAt: '2026-12-01T00:00:00.000Z',
        profile: { identity: {} },
      }),
    );
    await expect(client.brandProfile('t', TENANT, BRAND)).rejects.toMatchObject({
      code: 'UNEXPECTED_RESPONSE',
    });
    requests.length = 0;
    await expect(client.brandProfile('t', TENANT, BRAND, 0)).rejects.toThrow();
    await expect(
      client.documentText('t', TENANT, BRAND, '../x', { fromChunk: 0, maxChunks: 1 }),
    ).rejects.toThrow();
    expect(requests).toEqual([]);
  });

  it('keeps the rejected field paths, never the values', async () => {
    const { client } = api(() =>
      Response.json(
        {
          code: 'VALIDATION_FAILED',
          issues: Array.from({ length: 12 }, (_, i) => ({ path: `/p${String(i)}`, message: 'm' })),
        },
        { status: 400 },
      ),
    );
    const error = await client
      .saveProfileDraft('t', TENANT, BRAND, PROFILE)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).paths).toEqual(
      Array.from({ length: 10 }, (_, i) => `/p${String(i)}`),
    );
  });

  it('turns a problem response into an ApiError with its code', async () => {
    const { client } = api(() =>
      Response.json({ code: 'FORBIDDEN', title: 'no' }, { status: 403 }),
    );
    await expect(client.brands('t', TENANT)).rejects.toMatchObject({
      status: 403,
      code: 'FORBIDDEN',
    });
  });

  it('reports an error without a readable body as UNKNOWN', async () => {
    const { client } = api(() => new Response('gateway down', { status: 502 }));
    await expect(client.workspaces('t')).rejects.toMatchObject({ status: 502, code: 'UNKNOWN' });
  });

  it('refuses an answer outside the contract', async () => {
    const { client } = api(() => Response.json({ memberships: 'nope' }));
    const error = await client.workspaces('t').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ code: 'UNEXPECTED_RESPONSE' });
  });

  describe('Meta Ads daily', () => {
    const ROW = {
      date: '2026-11-01',
      adAccount: 'act_42',
      campaignId: '120200000000001',
      campaignName: 'Sound bath — Bangkok',
      impressions: 12000,
      clicks: 340,
      spendMinor: 125050,
      currency: 'THB',
      leads: 9,
      purchases: 2,
      purchaseValueMinor: 500000,
    };
    const range = { from: '2026-11-01', to: '2026-11-28' };

    it('returns the campaign days as the API sent them', async () => {
      const { client } = api(() => Response.json({ items: [ROW] }));
      expect(await client.metaAdsDaily('t', TENANT, BRAND, range)).toEqual([ROW]);
    });

    it.each([
      ['a fractional spend', { spendMinor: 1250.5 }],
      ['a negative count', { clicks: -1 }],
      ['a lowercase currency', { currency: 'thb' }],
      ['a missing campaign name', { campaignName: undefined }],
    ])('refuses %s', async (_case, change) => {
      const { client } = api(() => Response.json({ items: [{ ...ROW, ...change }] }));
      await expect(client.metaAdsDaily('t', TENANT, BRAND, range)).rejects.toMatchObject({
        code: 'UNEXPECTED_RESPONSE',
      });
    });
  });

  it('never builds a path from an id that is not a UUID', async () => {
    const { requests, client } = api(() => Response.json({ items: [] }));
    await expect(client.brands('t', '../../admin')).rejects.toThrow();
    expect(requests).toEqual([]);
  });
});
