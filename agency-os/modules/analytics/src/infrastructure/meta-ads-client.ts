import { AppError, err, ok, type Result } from '@agency-os/kernel';
import { z } from 'zod';
import type { MetaAdsInsightsRequest, MetaAdsSource } from '../application/ports.js';
import { META_GRAPH_VERSION, META_INSIGHT_FIELDS, META_PAGE_SIZE } from '../domain/meta-ads.js';

export const META_GRAPH_URL = 'https://graph.facebook.com';

const metaErrorSchema = z.object({
  error: z.object({ code: z.number().optional(), error_subcode: z.number().optional() }),
});

/** Graph API error codes for throttling (application, user, ad account and business use). */
const THROTTLED = new Set([4, 17, 32, 613, 80000, 80003, 80004, 80014]);

async function mapFailure(response: Response): Promise<AppError> {
  const parsed = metaErrorSchema.safeParse(await response.json().catch(() => undefined));
  const code = parsed.success ? parsed.data.error.code : undefined;
  if (response.status === 429 || (code !== undefined && THROTTLED.has(code))) {
    return new AppError('RATE_LIMITED', 'Meta rate limit reached for this ad account');
  }
  // 190: the token expired, was revoked or the System User lost access.
  if (code === 190 || response.status === 401) {
    return new AppError('UNAUTHENTICATED', 'Meta refused the token: issue a new System User token');
  }
  // 10, 200-299: permissions; 100 with a missing account reads the same way to a person.
  if (code === 10 || (code !== undefined && code >= 200 && code < 300) || response.status === 403) {
    return new AppError(
      'FORBIDDEN',
      'Meta refused access to this ad account: check the partner access',
    );
  }
  if (response.status >= 500) {
    return new AppError('DEPENDENCY_UNAVAILABLE', `Meta failed (${String(response.status)})`);
  }
  return new AppError('INTERNAL', `Meta rejected the request (${String(response.status)})`);
}

/**
 * The Marketing API's insights for one ad account (ADR 0028): campaign level, one row per day,
 * in the account's currency. The token goes in the Authorization header, never in the URL, so it
 * cannot end up in a proxy or access log.
 */
export function createMetaAdsClient(
  options: {
    readonly fetch?: typeof fetch;
    readonly baseUrl?: string;
    readonly timeoutMs?: number;
  } = {},
): MetaAdsSource {
  const send = options.fetch ?? fetch;
  const baseUrl = options.baseUrl ?? META_GRAPH_URL;
  return {
    async insights(request: MetaAdsInsightsRequest): Promise<Result<unknown, AppError>> {
      if (!/^act_\d+$/.test(request.adAccount)) {
        return err(new AppError('INTERNAL', 'Not a Meta ad account id'));
      }
      const url = new URL(`${baseUrl}/${META_GRAPH_VERSION}/${request.adAccount}/insights`);
      url.searchParams.set('level', 'campaign');
      url.searchParams.set('time_increment', '1');
      url.searchParams.set(
        'time_range',
        JSON.stringify({ since: request.window.start, until: request.window.end }),
      );
      url.searchParams.set('fields', META_INSIGHT_FIELDS.join(','));
      url.searchParams.set('limit', String(META_PAGE_SIZE));
      if (request.after !== undefined) url.searchParams.set('after', request.after);

      let response: Response;
      try {
        response = await send(url, {
          headers: { authorization: `Bearer ${request.token.reveal()}` },
          signal: AbortSignal.timeout(options.timeoutMs ?? 60_000),
        });
      } catch (cause) {
        return err(new AppError('DEPENDENCY_UNAVAILABLE', 'Meta is unreachable', { cause }));
      }
      if (!response.ok) return err(await mapFailure(response));
      const body: unknown = await response.json().catch(() => undefined);
      return body === undefined
        ? err(new AppError('INTERNAL', 'Meta returned a body that is not JSON'))
        : ok(body);
    },
  };
}
