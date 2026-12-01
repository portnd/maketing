import { describe, expect, it } from 'vitest';
import { ApiError, createAgencyApi } from '../src/api.js';
import { BRAND, TENANT } from './fixtures.js';

function api(respond: (url: URL) => Response) {
  const requests: { url: URL; authorization: string | null }[] = [];
  const fetch = (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input);
    requests.push({ url, authorization: new Headers(init?.headers).get('authorization') });
    return Promise.resolve(respond(url));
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
      return Response.json({ targetPosition: 5, items: [] });
    });
    expect(await client.workspaces('t1')).toEqual([
      { tenantId: TENANT, tenantName: 'A', role: 'strategist' },
    ]);
    expect(await client.brands('t1', TENANT)).toEqual([{ id: BRAND, name: 'B' }]);
    await client.dataConnections('t1', TENANT, BRAND);
    await client.marketingDaily('t1', TENANT, BRAND, { from: '2026-11-01', to: '2026-11-28' });
    await client.seoPageTwo('t1', TENANT, BRAND, 56);

    expect(requests.map((r) => `${r.url.pathname}${r.url.search}`)).toEqual([
      '/v1/me',
      `/v1/tenants/${TENANT}/brands?limit=100`,
      `/v1/tenants/${TENANT}/brands/${BRAND}/connections`,
      `/v1/tenants/${TENANT}/brands/${BRAND}/reports/marketing-daily?from=2026-11-01&to=2026-11-28`,
      `/v1/tenants/${TENANT}/brands/${BRAND}/reports/seo-page-two?days=56&limit=100`,
    ]);
    expect(new Set(requests.map((r) => r.authorization))).toEqual(new Set(['Bearer t1']));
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

  it('never builds a path from an id that is not a UUID', async () => {
    const { requests, client } = api(() => Response.json({ items: [] }));
    await expect(client.brands('t', '../../admin')).rejects.toThrow();
    expect(requests).toEqual([]);
  });
});
