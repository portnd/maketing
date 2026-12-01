import { Secret } from '@agency-os/config';
import { describe, expect, it } from 'vitest';
import type { LocalDate } from '../domain/local-date.js';
import { createMetaAdsClient } from './meta-ads-client.js';

const request = (after?: string) => ({
  adAccount: 'act_42',
  window: { start: '2026-11-01' as LocalDate, end: '2026-11-07' as LocalDate },
  token: new Secret('meta-token-123'),
  after,
});

function client(respond: () => Response | Promise<Response>) {
  const calls: { url: URL; authorization: string | null }[] = [];
  const meta = createMetaAdsClient({
    fetch: (input, init) => {
      calls.push({
        url: new URL(input instanceof Request ? input.url : input),
        authorization: new Headers(init?.headers).get('authorization'),
      });
      return Promise.resolve(respond());
    },
  });
  return { calls, meta };
}

describe('Meta Ads client', () => {
  it('asks for campaign insights per day with the token in the header, never the URL', async () => {
    const { calls, meta } = client(() => Response.json({ data: [] }));
    expect(await meta.insights(request('CURSOR'))).toEqual({ ok: true, value: { data: [] } });
    const { url, authorization } = calls[0] ?? { url: new URL('x:'), authorization: null };
    expect(url.pathname).toBe('/v23.0/act_42/insights');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      level: 'campaign',
      time_increment: '1',
      time_range: '{"since":"2026-11-01","until":"2026-11-07"}',
      fields:
        'campaign_id,campaign_name,impressions,clicks,spend,account_currency,actions,action_values',
      limit: '500',
      after: 'CURSOR',
    });
    expect(authorization).toBe('Bearer meta-token-123');
    expect(url.href).not.toContain('meta-token-123');
  });

  it.each([
    [400, { error: { code: 190 } }, 'UNAUTHENTICATED'],
    [401, {}, 'UNAUTHENTICATED'],
    [400, { error: { code: 17 } }, 'RATE_LIMITED'],
    [400, { error: { code: 80004 } }, 'RATE_LIMITED'],
    [429, {}, 'RATE_LIMITED'],
    [400, { error: { code: 10 } }, 'FORBIDDEN'],
    [400, { error: { code: 200 } }, 'FORBIDDEN'],
    [403, {}, 'FORBIDDEN'],
    [503, {}, 'DEPENDENCY_UNAVAILABLE'],
    [400, { error: { code: 100 } }, 'INTERNAL'],
  ])('maps HTTP %i %j to %s', async (status, body, code) => {
    const { meta } = client(() => Response.json(body, { status }));
    expect(await meta.insights(request())).toMatchObject({ ok: false, error: { code } });
  });

  it('reports an unreachable API and a body that is not JSON', async () => {
    const { meta: offline } = client(() => Promise.reject(new TypeError('fetch failed')));
    expect(await offline.insights(request())).toMatchObject({
      ok: false,
      error: { code: 'DEPENDENCY_UNAVAILABLE' },
    });
    const { meta: html } = client(() => new Response('<html>'));
    expect(await html.insights(request())).toMatchObject({
      ok: false,
      error: { code: 'INTERNAL' },
    });
    const { meta: broken } = client(() => new Response('oops', { status: 500 }));
    expect(await broken.insights(request())).toMatchObject({
      ok: false,
      error: { code: 'DEPENDENCY_UNAVAILABLE' },
    });
  });

  it('never calls the API for something that is not an ad account', async () => {
    const { calls, meta } = client(() => Response.json({ data: [] }));
    expect(await meta.insights({ ...request(), adAccount: '../me' })).toMatchObject({ ok: false });
    expect(calls).toEqual([]);
  });
});
