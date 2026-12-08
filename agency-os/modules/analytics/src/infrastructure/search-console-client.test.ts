import { readFileSync } from 'node:fs';
import { Secret } from '@agency-os/config';
import { AppError, err, ok } from '@agency-os/kernel';
import { describe, expect, it } from 'vitest';
import type { LocalDate } from '../domain/local-date.js';
import {
  parseSearchConsoleRows,
  SEARCH_CONSOLE_DIMENSIONS,
  SEARCH_CONSOLE_TOTAL_DIMENSIONS,
  type SearchConsoleDimension,
} from '../domain/search-console.js';
import type { TokenProvider } from './google-service-account.js';
import { createSearchConsoleClient, SEARCH_CONSOLE_BASE_URL } from './search-console-client.js';

const fixture = JSON.parse(
  readFileSync(new URL('../../test/fixtures/search-console-query.json', import.meta.url), 'utf8'),
) as Record<string, unknown>;

const tokens: TokenProvider = {
  accessToken: () => Promise.resolve(ok(new Secret('test-access-token'))),
};
const WINDOW = { start: '2026-11-15' as LocalDate, end: '2026-11-21' as LocalDate };

function client(reply: () => Response | Promise<Response>) {
  const requests: { url: string; init: RequestInit | undefined }[] = [];
  const instance = createSearchConsoleClient({
    tokens,
    fetch: async (input, init) => {
      requests.push({ url: input instanceof Request ? input.url : input.toString(), init });
      return reply();
    },
  });
  return { instance, requests };
}

const query = (
  property = 'sc-domain:example.com',
  dimensions: readonly SearchConsoleDimension[] = SEARCH_CONSOLE_DIMENSIONS,
) => ({
  property,
  window: WINDOW,
  dimensions,
  startRow: 25_000,
  rowLimit: 25_000,
});

describe('Search Console client (contract)', () => {
  it('sends the documented request and returns the rows', async () => {
    const { instance, requests } = client(() => Response.json(fixture));
    const result = await instance.query(query());
    expect(result.ok).toBe(true);
    expect(parseSearchConsoleRows(result.ok ? result.value : []).rejected).toEqual([]);
    expect(requests[0]?.url).toBe(
      `${SEARCH_CONSOLE_BASE_URL}/sites/sc-domain%3Aexample.com/searchAnalytics/query`,
    );
    expect(requests[0]?.init?.method).toBe('POST');
    expect(new Headers(requests[0]?.init?.headers).get('authorization')).toBe(
      'Bearer test-access-token',
    );
    const body = requests[0]?.init?.body;
    expect(JSON.parse(typeof body === 'string' ? body : '{}')).toEqual({
      startDate: '2026-11-15',
      endDate: '2026-11-21',
      dimensions: ['date', 'page', 'query', 'country', 'device'],
      type: 'web',
      dataState: 'final',
      rowLimit: 25_000,
      startRow: 25_000,
    });
  });

  it('groups by the dimensions the request names (date alone for the site totals)', async () => {
    const { instance, requests } = client(() => Response.json({}));
    await instance.query(query('sc-domain:example.com', SEARCH_CONSOLE_TOTAL_DIMENSIONS));
    const body = requests[0]?.init?.body;
    expect(JSON.parse(typeof body === 'string' ? body : '{}')).toMatchObject({
      dimensions: ['date'],
    });
  });

  it('percent-encodes a URL-prefix property', async () => {
    const { instance, requests } = client(() => Response.json({}));
    expect(await instance.query(query('https://www.example.com/'))).toEqual({
      ok: true,
      value: [],
    });
    expect(requests[0]?.url).toBe(
      `${SEARCH_CONSOLE_BASE_URL}/sites/https%3A%2F%2Fwww.example.com%2F/searchAnalytics/query`,
    );
  });

  it.each([
    ['429', () => Response.json({ error: { code: 429 } }, { status: 429 }), 'RATE_LIMITED'],
    [
      '403 quota',
      () =>
        Response.json(
          { error: { code: 403, errors: [{ reason: 'quotaExceeded' }] } },
          { status: 403 },
        ),
      'RATE_LIMITED',
    ],
    [
      'RESOURCE_EXHAUSTED',
      () => Response.json({ error: { code: 403, status: 'RESOURCE_EXHAUSTED' } }, { status: 403 }),
      'RATE_LIMITED',
    ],
    [
      '403 permission',
      () =>
        Response.json(
          { error: { code: 403, status: 'PERMISSION_DENIED', errors: [{ reason: 'forbidden' }] } },
          { status: 403 },
        ),
      'FORBIDDEN',
    ],
    ['401', () => new Response('', { status: 401 }), 'FORBIDDEN'],
    ['404', () => Response.json({ error: { code: 404 } }, { status: 404 }), 'NOT_FOUND'],
    ['500', () => new Response('oops', { status: 500 }), 'DEPENDENCY_UNAVAILABLE'],
    [
      '400',
      () => Response.json({ error: { code: 400, status: 'INVALID_ARGUMENT' } }, { status: 400 }),
      'INTERNAL',
    ],
    ['a body outside the contract', () => Response.json({ rows: 'nope' }), 'INTERNAL'],
    ['a non-JSON body', () => new Response('<html>', { status: 200 }), 'INTERNAL'],
  ])('maps %s to %s', async (_case, reply, code) => {
    expect(await client(reply).instance.query(query())).toMatchObject({
      ok: false,
      error: { code },
    });
  });

  it('reports an unreachable API', async () => {
    const { instance } = client(() => Promise.reject(new TypeError('fetch failed')));
    expect(await instance.query(query())).toMatchObject({
      ok: false,
      error: { code: 'DEPENDENCY_UNAVAILABLE' },
    });
  });

  it('passes token failures through without calling the API', async () => {
    const requests: string[] = [];
    const instance = createSearchConsoleClient({
      tokens: { accessToken: () => Promise.resolve(err(new AppError('CONFIG_INVALID', 'no key'))) },
      fetch: (input) => {
        requests.push(input instanceof Request ? input.url : input.toString());
        return Promise.resolve(Response.json({}));
      },
      baseUrl: 'https://gsc.test',
    });
    expect(await instance.query(query())).toMatchObject({
      ok: false,
      error: { code: 'CONFIG_INVALID' },
    });
    expect(requests).toEqual([]);
  });
});
