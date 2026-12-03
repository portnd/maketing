import { describe, expect, it } from 'vitest';
import {
  createPageSpeedProbe,
  CRUX_URL,
  fieldFromPagespeed,
  PAGESPEED_URL,
} from './pagespeed-probe.js';

const KEY = 'test-only-google-key';
const PAGE = 'https://brand.example/services';

interface Call {
  readonly url: string;
  readonly init: RequestInit | undefined;
}

/** A recorded PageSpeed v5 response, trimmed to the fields the probe reads. */
function pagespeedBody(overrides: Record<string, unknown> = {}) {
  return {
    analysisUTCTimestamp: '2026-12-03T03:00:30.123Z',
    lighthouseResult: {
      categories: {
        performance: { score: 0.71 },
        accessibility: { score: 0.9 },
        'best-practices': { score: 1 },
        seo: { score: null },
      },
      audits: {
        'largest-contentful-paint': { numericValue: 3104.6 },
        'cumulative-layout-shift': { numericValue: 0.0213 },
        'total-blocking-time': { numericValue: 250.4 },
        'first-contentful-paint': {},
      },
    },
    loadingExperience: {
      origin_fallback: true,
      metrics: {
        LARGEST_CONTENTFUL_PAINT_MS: { percentile: 2600 },
        INTERACTION_TO_NEXT_PAINT: { percentile: 180 },
        CUMULATIVE_LAYOUT_SHIFT_SCORE: { percentile: 5 },
      },
    },
    ...overrides,
  };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function fakeFetch(answers: readonly (Response | Error)[]) {
  const calls: Call[] = [];
  let next = 0;
  const send = (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: input instanceof Request ? input.url : input.toString(), init });
    const answer = answers[next] ?? answers.at(-1);
    next += 1;
    if (answer === undefined) throw new Error('no answer');
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer.clone());
  };
  return { send: send satisfies typeof fetch, calls };
}

const headerOf = (call: Call | undefined, name: string) =>
  new Headers(call?.init?.headers).get(name);

const bodyOf = (call: Call | undefined): unknown =>
  typeof call?.init?.body === 'string' ? JSON.parse(call.init.body) : undefined;

describe('PageSpeed probe', () => {
  it('measures keyless: lab scores and metrics, field data from the origin section', async () => {
    const { send, calls } = fakeFetch([json(pagespeedBody())]);
    const result = await createPageSpeedProbe({ fetch: send }).measure(PAGE, 'mobile');
    expect(result).toEqual({
      ok: true,
      value: {
        keyMode: 'keyless',
        scores: { performance: 71, accessibility: 90, bestPractices: 100, seo: null },
        lab: { lcpMs: 3105, cls: 0.0213, tbtMs: 250, fcpMs: null },
        field: { source: 'psi_origin', lcpP75Ms: 2600, inpP75Ms: 180, clsP75: 0.05 },
        analysedAt: new Date('2026-12-03T03:00:30.123Z'),
      },
    });
    expect(calls).toHaveLength(1);
    const url = new URL(calls[0]?.url ?? '');
    expect(`${url.origin}${url.pathname}`).toBe(PAGESPEED_URL);
    expect(url.searchParams.get('url')).toBe(PAGE);
    expect(url.searchParams.get('strategy')).toBe('MOBILE');
    expect(url.searchParams.getAll('category')).toEqual([
      'performance',
      'accessibility',
      'best-practices',
      'seo',
    ]);
    expect(url.searchParams.has('key')).toBe(false);
    expect(headerOf(calls[0], 'x-goog-api-key')).toBeNull();
  });

  it('sends the key in a header, never in a URL, and takes field data from the CrUX API', async () => {
    const crux = json({
      record: {
        metrics: {
          largest_contentful_paint: { percentiles: { p75: 2300 } },
          interaction_to_next_paint: { percentiles: { p75: 150 } },
          cumulative_layout_shift: { percentiles: { p75: '0.04' } },
        },
      },
    });
    const { send, calls } = fakeFetch([json(pagespeedBody()), crux]);
    const result = await createPageSpeedProbe({ apiKey: KEY, fetch: send }).measure(
      PAGE,
      'desktop',
    );
    expect(result).toMatchObject({
      ok: true,
      value: {
        keyMode: 'keyed',
        field: { source: 'crux_api', lcpP75Ms: 2300, inpP75Ms: 150, clsP75: 0.04 },
      },
    });
    for (const call of calls) {
      expect(call.url).not.toContain(KEY);
      expect(headerOf(call, 'x-goog-api-key')).toBe(KEY);
    }
    expect(new URL(calls[0]?.url ?? '').searchParams.get('strategy')).toBe('DESKTOP');
    expect(calls[1]?.url).toBe(CRUX_URL);
    expect(bodyOf(calls[1])).toEqual({ url: PAGE, formFactor: 'DESKTOP' });
  });

  it('falls back from the page to its origin in CrUX, then to PageSpeed’s own section', async () => {
    const originRecord = json({
      record: { metrics: { largest_contentful_paint: { percentiles: { p75: 2900 } } } },
    });
    const twice = fakeFetch([json(pagespeedBody()), json({}, 404), originRecord]);
    const origin = await createPageSpeedProbe({ apiKey: KEY, fetch: twice.send }).measure(
      PAGE,
      'mobile',
    );
    expect(origin).toMatchObject({
      ok: true,
      value: { field: { source: 'crux_api', lcpP75Ms: 2900, inpP75Ms: null, clsP75: null } },
    });
    expect(bodyOf(twice.calls[2])).toEqual({
      origin: 'https://brand.example',
      formFactor: 'PHONE',
    });
    const none = fakeFetch([json(pagespeedBody()), json({}, 404), json({}, 404)]);
    expect(
      await createPageSpeedProbe({ apiKey: KEY, fetch: none.send }).measure(PAGE, 'mobile'),
    ).toMatchObject({
      ok: true,
      value: { field: { source: 'psi_origin' } },
    });
    for (const broken of [json({}, 500), json({ record: {} }), new Error('offline')]) {
      const fallback = fakeFetch([json(pagespeedBody()), broken]);
      expect(
        await createPageSpeedProbe({ apiKey: KEY, fetch: fallback.send }).measure(PAGE, 'mobile'),
      ).toMatchObject({ ok: true, value: { field: { source: 'psi_origin' } } });
    }
  });

  it.each([
    [429, 'RATE_LIMITED', 'rate_limited'],
    [403, 'FORBIDDEN', 'api_key_rejected'],
    [401, 'FORBIDDEN', 'api_key_rejected'],
    [500, 'DEPENDENCY_UNAVAILABLE', 'provider_unavailable'],
    [400, 'VALIDATION_FAILED', 'page_not_measurable'],
  ])('maps PageSpeed status %i to %s (%s)', async (status, code, reason) => {
    const { send } = fakeFetch([json({ error: { message: `echo ${KEY}` } }, status)]);
    const result = await createPageSpeedProbe({ apiKey: KEY, fetch: send }).measure(PAGE, 'mobile');
    expect(result).toMatchObject({ ok: false, error: { code, details: { reason } } });
    expect(JSON.stringify(result.ok ? null : result.error.message)).not.toContain(KEY);
  });

  it('fails as unavailable when PageSpeed is unreachable or answers outside the contract', async () => {
    const offline = fakeFetch([new Error('ECONNRESET')]);
    expect(
      await createPageSpeedProbe({ fetch: offline.send, timeoutMs: 5 }).measure(PAGE, 'mobile'),
    ).toMatchObject({
      ok: false,
      error: { code: 'DEPENDENCY_UNAVAILABLE', details: { reason: 'provider_unreachable' } },
    });
    const garbage = fakeFetch([new Response('not json', { status: 200 })]);
    expect(
      await createPageSpeedProbe({ fetch: garbage.send }).measure(PAGE, 'mobile'),
    ).toMatchObject({
      ok: false,
      error: { details: { reason: 'invalid_response' } },
    });
  });

  it('reads PageSpeed’s field section: the page, else the origin, else nothing', () => {
    const body = pagespeedBody();
    const page = {
      ...body,
      loadingExperience: { ...body.loadingExperience, origin_fallback: false },
    };
    expect(fieldFromPagespeed(page)).toMatchObject({ source: 'psi_page', lcpP75Ms: 2600 });
    const originSection = {
      ...body,
      loadingExperience: undefined,
      originLoadingExperience: {
        metrics: { LARGEST_CONTENTFUL_PAINT_MS: { percentile: 3000 } },
      },
    };
    expect(fieldFromPagespeed(originSection)).toEqual({
      source: 'psi_origin',
      lcpP75Ms: 3000,
      inpP75Ms: null,
      clsP75: null,
    });
    expect(fieldFromPagespeed({ ...body, loadingExperience: undefined })).toBeNull();
    expect(fieldFromPagespeed({ ...body, loadingExperience: { metrics: {} } })).toBeNull();
  });
});
