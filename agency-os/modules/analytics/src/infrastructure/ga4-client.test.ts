import { readFileSync } from 'node:fs';
import { Secret } from '@agency-os/config';
import { AppError, err, ok } from '@agency-os/kernel';
import { describe, expect, it } from 'vitest';
import { parseGa4Report } from '../domain/ga4.js';
import type { LocalDate } from '../domain/local-date.js';
import { createGa4Client, GA4_BASE_URL } from './ga4-client.js';
import type { TokenProvider } from './google-service-account.js';

const fixture: unknown = JSON.parse(
  readFileSync(new URL('../../test/fixtures/ga4-run-report.json', import.meta.url), 'utf8'),
);
const tokens: TokenProvider = {
  accessToken: () => Promise.resolve(ok(new Secret('test-access-token'))),
};
const WINDOW = { start: '2026-11-15' as LocalDate, end: '2026-11-21' as LocalDate };
const request = (property = 'properties/42') => ({
  property,
  window: WINDOW,
  offset: 100_000,
  limit: 100_000,
});

function client(reply: () => Response | Promise<Response>) {
  const requests: { url: string; init: RequestInit | undefined }[] = [];
  const instance = createGa4Client({
    tokens,
    fetch: async (input, init) => {
      requests.push({ url: input instanceof Request ? input.url : input.toString(), init });
      return reply();
    },
  });
  return { instance, requests };
}

describe('GA4 client (contract)', () => {
  it('sends the documented runReport request and returns the body', async () => {
    const { instance, requests } = client(() => Response.json(fixture));
    const result = await instance.runReport(request());
    expect(result.ok && parseGa4Report(result.value).ok).toBe(true);
    expect(requests[0]?.url).toBe(`${GA4_BASE_URL}/properties/42:runReport`);
    expect(new Headers(requests[0]?.init?.headers).get('authorization')).toBe(
      'Bearer test-access-token',
    );
    const body = requests[0]?.init?.body;
    expect(JSON.parse(typeof body === 'string' ? body : '{}')).toEqual({
      dateRanges: [{ startDate: '2026-11-15', endDate: '2026-11-21' }],
      dimensions: [
        { name: 'date' },
        { name: 'sessionDefaultChannelGroup' },
        { name: 'sessionSource' },
        { name: 'sessionMedium' },
        { name: 'sessionCampaignName' },
        { name: 'landingPage' },
        { name: 'deviceCategory' },
      ],
      metrics: [
        { name: 'sessions' },
        { name: 'totalUsers' },
        { name: 'newUsers' },
        { name: 'engagedSessions' },
        { name: 'keyEvents' },
        { name: 'totalRevenue' },
      ],
      limit: '100000',
      offset: '100000',
    });
  });

  it('refuses a property name that could change the URL path', async () => {
    const { instance, requests } = client(() => Response.json(fixture));
    expect(await instance.runReport(request('properties/42/../../x'))).toMatchObject({
      ok: false,
      error: { code: 'INTERNAL' },
    });
    expect(requests).toEqual([]);
  });

  it.each([
    [
      '429',
      () => Response.json({ error: { code: 429, status: 'RESOURCE_EXHAUSTED' } }, { status: 429 }),
      'RATE_LIMITED',
    ],
    [
      'RESOURCE_EXHAUSTED on another status',
      () => Response.json({ error: { status: 'RESOURCE_EXHAUSTED' } }, { status: 403 }),
      'RATE_LIMITED',
    ],
    [
      '403',
      () => Response.json({ error: { code: 403, status: 'PERMISSION_DENIED' } }, { status: 403 }),
      'FORBIDDEN',
    ],
    ['401', () => new Response('', { status: 401 }), 'FORBIDDEN'],
    ['404', () => Response.json({ error: { code: 404 } }, { status: 404 }), 'NOT_FOUND'],
    ['503', () => new Response('', { status: 503 }), 'DEPENDENCY_UNAVAILABLE'],
    [
      '400',
      () => Response.json({ error: { status: 'INVALID_ARGUMENT' } }, { status: 400 }),
      'INTERNAL',
    ],
    ['a non-JSON body', () => new Response('<html>', { status: 200 }), 'INTERNAL'],
  ])('maps %s to %s', async (_case, reply, code) => {
    expect(await client(reply).instance.runReport(request())).toMatchObject({
      ok: false,
      error: { code },
    });
  });

  it('reports an unreachable API', async () => {
    const { instance } = client(() => Promise.reject(new TypeError('fetch failed')));
    expect(await instance.runReport(request())).toMatchObject({
      ok: false,
      error: { code: 'DEPENDENCY_UNAVAILABLE' },
    });
  });

  it('passes token failures through without calling the API', async () => {
    const requests: string[] = [];
    const instance = createGa4Client({
      tokens: { accessToken: () => Promise.resolve(err(new AppError('CONFIG_INVALID', 'no key'))) },
      fetch: (input) => {
        requests.push(input instanceof Request ? input.url : input.toString());
        return Promise.resolve(Response.json({}));
      },
      baseUrl: 'https://ga4.test',
    });
    expect(await instance.runReport(request())).toMatchObject({
      ok: false,
      error: { code: 'CONFIG_INVALID' },
    });
    expect(requests).toEqual([]);
  });
});
