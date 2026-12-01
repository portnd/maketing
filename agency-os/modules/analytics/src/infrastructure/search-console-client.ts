import { AppError, err, ok, type Result } from '@agency-os/kernel';
import { z } from 'zod';
import type { SearchConsoleQuery, SearchConsoleSource } from '../application/ports.js';
import { SEARCH_CONSOLE_DIMENSIONS } from '../domain/search-console.js';
import type { TokenProvider } from './google-service-account.js';

export const SEARCH_CONSOLE_BASE_URL = 'https://www.googleapis.com/webmasters/v3';

const googleErrorSchema = z.object({
  error: z.object({
    status: z.string().optional(),
    errors: z.array(z.object({ reason: z.string().optional() })).optional(),
  }),
});

const responseSchema = z.object({ rows: z.array(z.unknown()).optional() });

const QUOTA_REASONS = new Set(['rateLimitExceeded', 'userRateLimitExceeded', 'quotaExceeded']);

async function mapFailure(response: Response): Promise<AppError> {
  const parsed = googleErrorSchema.safeParse(await response.json().catch(() => undefined));
  const status = parsed.success ? parsed.data.error.status : undefined;
  const reasons = parsed.success ? (parsed.data.error.errors ?? []).map((item) => item.reason) : [];
  const code = response.status;

  if (
    code === 429 ||
    status === 'RESOURCE_EXHAUSTED' ||
    reasons.some((r) => r !== undefined && QUOTA_REASONS.has(r))
  ) {
    return new AppError('RATE_LIMITED', 'Search Console quota exceeded');
  }
  if (code === 401 || code === 403) {
    return new AppError(
      'FORBIDDEN',
      'Search Console refused access to this property: add the agency service account as a user',
    );
  }
  if (code === 404) return new AppError('NOT_FOUND', 'Search Console property not found');
  if (code >= 500) {
    return new AppError('DEPENDENCY_UNAVAILABLE', `Search Console failed (${String(code)})`);
  }
  return new AppError('INTERNAL', `Search Console rejected the request (${String(code)})`);
}

/**
 * Search Console's `searchAnalytics.query` (finalised data, web search, grouped by date, page,
 * query, country and device). The API allows 1,200 requests a minute per property; a window takes
 * one request per 25,000 rows, made one after another.
 */
export function createSearchConsoleClient(options: {
  readonly tokens: TokenProvider;
  readonly fetch?: typeof fetch;
  readonly baseUrl?: string;
  readonly timeoutMs?: number;
}): SearchConsoleSource {
  const send = options.fetch ?? fetch;
  const baseUrl = options.baseUrl ?? SEARCH_CONSOLE_BASE_URL;
  return {
    async query(request: SearchConsoleQuery): Promise<Result<readonly unknown[], AppError>> {
      const token = await options.tokens.accessToken();
      if (!token.ok) return token;

      let response: Response;
      try {
        response = await send(
          `${baseUrl}/sites/${encodeURIComponent(request.property)}/searchAnalytics/query`,
          {
            method: 'POST',
            headers: {
              authorization: `Bearer ${token.value.reveal()}`,
              'content-type': 'application/json',
            },
            body: JSON.stringify({
              startDate: request.window.start,
              endDate: request.window.end,
              dimensions: SEARCH_CONSOLE_DIMENSIONS,
              type: 'web',
              dataState: 'final',
              rowLimit: request.rowLimit,
              startRow: request.startRow,
            }),
            signal: AbortSignal.timeout(options.timeoutMs ?? 60_000),
          },
        );
      } catch (cause) {
        return err(
          new AppError('DEPENDENCY_UNAVAILABLE', 'Search Console is unreachable', { cause }),
        );
      }
      if (!response.ok) return err(await mapFailure(response));

      const body = responseSchema.safeParse(await response.json().catch(() => undefined));
      if (!body.success) {
        return err(new AppError('INTERNAL', 'Search Console returned a body outside the contract'));
      }
      return ok(body.data.rows ?? []);
    },
  };
}
