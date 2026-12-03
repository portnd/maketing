import { AppError, err, ok, type Result } from '@agency-os/kernel';
import { z } from 'zod';
import type { SitePerformanceProbe } from '../application/ports.js';
import type {
  CategoryScores,
  FieldMetrics,
  LabMetrics,
  Measurement,
  PerformanceStrategy,
} from '../domain/performance.js';

export const PAGESPEED_URL = 'https://www.googleapis.com/pagespeedonline/v5/runPagespeed';
export const CRUX_URL = 'https://chromeuxreport.googleapis.com/v1/records:queryRecord';
/** A Lighthouse run takes 10–40 s; PageSpeed gives up at about a minute. */
export const PAGESPEED_TIMEOUT_MS = 90_000;
export const CRUX_TIMEOUT_MS = 15_000;
const CATEGORIES = ['performance', 'accessibility', 'best-practices', 'seo'] as const;

const score = z.object({ score: z.number().min(0).max(1).nullable().optional() }).optional();
const audit = z.object({ numericValue: z.number().nonnegative().optional() }).optional();
const percentile = z.object({ percentile: z.number().nonnegative().optional() }).optional();
const experience = z
  .object({
    origin_fallback: z.boolean().optional(),
    metrics: z
      .object({
        LARGEST_CONTENTFUL_PAINT_MS: percentile,
        INTERACTION_TO_NEXT_PAINT: percentile,
        CUMULATIVE_LAYOUT_SHIFT_SCORE: percentile,
      })
      .optional(),
  })
  .optional();

/** The parts of a PageSpeed Insights v5 response this module keeps. */
const pagespeedSchema = z.object({
  analysisUTCTimestamp: z.iso.datetime({ offset: true }),
  lighthouseResult: z.object({
    categories: z.object({
      performance: z.object({ score: z.number().min(0).max(1) }),
      accessibility: score,
      'best-practices': score,
      seo: score,
    }),
    audits: z.object({
      'largest-contentful-paint': audit,
      'cumulative-layout-shift': audit,
      'total-blocking-time': audit,
      'first-contentful-paint': audit,
    }),
  }),
  loadingExperience: experience,
  originLoadingExperience: experience,
});

const p75 = z
  .object({ percentiles: z.object({ p75: z.union([z.number(), z.string()]) }).optional() })
  .optional();

/** The parts of a CrUX API `queryRecord` response this module keeps. */
const cruxSchema = z.object({
  record: z.object({
    metrics: z.object({
      largest_contentful_paint: p75,
      interaction_to_next_paint: p75,
      cumulative_layout_shift: p75,
    }),
  }),
});

const toScore = (value: number | null | undefined) =>
  value === null || value === undefined ? null : Math.round(value * 100);
const toMs = (value: number | undefined) => (value === undefined ? null : Math.round(value));
const toCls = (value: number | undefined) =>
  value === undefined ? null : Math.round(value * 10_000) / 10_000;

function p75Of(metric: z.infer<typeof p75>): number | undefined {
  const raw = metric?.percentiles?.p75;
  if (raw === undefined) return undefined;
  const value = typeof raw === 'number' ? raw : Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : undefined;
}

/** PageSpeed's own CrUX section: the page when it has enough traffic, else its origin. */
export function fieldFromPagespeed(body: z.infer<typeof pagespeedSchema>): FieldMetrics | null {
  const page = body.loadingExperience;
  const usable = (section: typeof page) =>
    section?.metrics?.LARGEST_CONTENTFUL_PAINT_MS?.percentile !== undefined ? section : undefined;
  const chosen =
    usable(page) !== undefined && page?.origin_fallback !== true
      ? { section: page, source: 'psi_page' as const }
      : usable(body.originLoadingExperience) !== undefined
        ? { section: body.originLoadingExperience, source: 'psi_origin' as const }
        : usable(page) !== undefined
          ? { section: page, source: 'psi_origin' as const }
          : undefined;
  if (chosen === undefined) return null;
  const metrics = chosen.section?.metrics;
  const cls = metrics?.CUMULATIVE_LAYOUT_SHIFT_SCORE?.percentile;
  return {
    source: chosen.source,
    lcpP75Ms: toMs(metrics?.LARGEST_CONTENTFUL_PAINT_MS?.percentile),
    inpP75Ms: toMs(metrics?.INTERACTION_TO_NEXT_PAINT?.percentile),
    // PageSpeed reports CLS percentiles multiplied by 100.
    clsP75: cls === undefined ? null : toCls(cls / 100),
  };
}

/** Maps a provider failure to an error with a short, safe reason (never the response text). */
function failure(provider: string, status: number): AppError {
  if (status === 429) {
    return new AppError('RATE_LIMITED', `${provider} quota exceeded`, {
      details: { reason: 'rate_limited' },
    });
  }
  if (status === 401 || status === 403) {
    return new AppError('FORBIDDEN', `${provider} refused the API key`, {
      details: { reason: 'api_key_rejected' },
    });
  }
  if (status >= 500) {
    return new AppError('DEPENDENCY_UNAVAILABLE', `${provider} failed (${String(status)})`, {
      details: { reason: 'provider_unavailable' },
    });
  }
  // PageSpeed answers 400 when Lighthouse cannot load the page (unreachable, blocked, 4xx).
  return new AppError('VALIDATION_FAILED', `${provider} could not measure the page`, {
    details: { reason: 'page_not_measurable' },
  });
}

const unreachable = (provider: string, cause: unknown) =>
  new AppError('DEPENDENCY_UNAVAILABLE', `${provider} is unreachable`, {
    cause,
    details: { reason: 'provider_unreachable' },
  });

const outsideContract = (provider: string) =>
  new AppError('DEPENDENCY_UNAVAILABLE', `${provider} returned a body outside the contract`, {
    details: { reason: 'invalid_response' },
  });

/**
 * PageSpeed Insights v5 (lab scores and metrics, and its CrUX section), plus the CrUX API for
 * field data when an API key is configured (ADR 0044 §5).
 * - The key travels in the `x-goog-api-key` header, never in a URL, so no request log, error or
 *   trace can hold it.
 * - Without a key PageSpeed is called keyless (Google's shared low quota): a 429 is RATE_LIMITED,
 *   which the worker retries with exponential backoff. The CrUX API needs a key, so without one
 *   field data comes from PageSpeed's own CrUX section.
 */
export function createPageSpeedProbe(options: {
  readonly apiKey?: string | undefined;
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
}): SitePerformanceProbe {
  const send = options.fetch ?? fetch;
  const headers: Record<string, string> =
    options.apiKey === undefined ? {} : { 'x-goog-api-key': options.apiKey };

  async function crux(
    request: { readonly url?: string; readonly origin?: string },
    strategy: PerformanceStrategy,
  ): Promise<FieldMetrics | null | 'not_found'> {
    let response: Response;
    try {
      response = await send(CRUX_URL, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({
          ...request,
          formFactor: strategy === 'mobile' ? 'PHONE' : 'DESKTOP',
        }),
        signal: AbortSignal.timeout(CRUX_TIMEOUT_MS),
      });
    } catch {
      return null;
    }
    if (response.status === 404) return 'not_found';
    if (!response.ok) return null;
    const body = cruxSchema.safeParse(await response.json().catch(() => undefined));
    if (!body.success) return null;
    const metrics = body.data.record.metrics;
    return {
      source: 'crux_api',
      lcpP75Ms: toMs(p75Of(metrics.largest_contentful_paint)),
      inpP75Ms: toMs(p75Of(metrics.interaction_to_next_paint)),
      clsP75: toCls(p75Of(metrics.cumulative_layout_shift)),
    };
  }

  /** CrUX for the page, then its origin; null when CrUX has nothing or is unavailable. */
  async function cruxField(
    url: string,
    strategy: PerformanceStrategy,
  ): Promise<FieldMetrics | null> {
    const page = await crux({ url }, strategy);
    if (page !== 'not_found') return page;
    const origin = await crux({ origin: new URL(url).origin }, strategy);
    return origin === 'not_found' ? null : origin;
  }

  return {
    async measure(url, strategy): Promise<Result<Measurement, AppError>> {
      const query = new URLSearchParams({ url, strategy: strategy.toUpperCase() });
      for (const category of CATEGORIES) query.append('category', category);
      let response: Response;
      try {
        response = await send(`${PAGESPEED_URL}?${query.toString()}`, {
          headers,
          signal: AbortSignal.timeout(options.timeoutMs ?? PAGESPEED_TIMEOUT_MS),
        });
      } catch (cause) {
        return err(unreachable('PageSpeed Insights', cause));
      }
      if (!response.ok) return err(failure('PageSpeed Insights', response.status));
      const parsed = pagespeedSchema.safeParse(await response.json().catch(() => undefined));
      if (!parsed.success) return err(outsideContract('PageSpeed Insights'));
      const body = parsed.data;
      const { categories, audits } = body.lighthouseResult;
      const scores: CategoryScores = {
        performance: Math.round(categories.performance.score * 100),
        accessibility: toScore(categories.accessibility?.score),
        bestPractices: toScore(categories['best-practices']?.score),
        seo: toScore(categories.seo?.score),
      };
      const lab: LabMetrics = {
        lcpMs: toMs(audits['largest-contentful-paint']?.numericValue),
        cls: toCls(audits['cumulative-layout-shift']?.numericValue),
        tbtMs: toMs(audits['total-blocking-time']?.numericValue),
        fcpMs: toMs(audits['first-contentful-paint']?.numericValue),
      };
      const field =
        (options.apiKey === undefined ? null : await cruxField(url, strategy)) ??
        fieldFromPagespeed(body);
      return ok({
        keyMode: options.apiKey === undefined ? 'keyless' : 'keyed',
        scores,
        lab,
        field,
        analysedAt: new Date(body.analysisUTCTimestamp),
      });
    },
  };
}
