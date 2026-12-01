import { AppError, err, ok, type Result } from '@agency-os/kernel';
import { z } from 'zod';
import type { Ga4ReportRequest, Ga4Source } from '../application/ports.js';
import { GA4_DIMENSIONS, GA4_METRICS } from '../domain/ga4.js';
import type { TokenProvider } from './google-service-account.js';

export const GA4_BASE_URL = 'https://analyticsdata.googleapis.com/v1beta';

const googleErrorSchema = z.object({ error: z.object({ status: z.string().optional() }) });

async function mapFailure(response: Response): Promise<AppError> {
  const parsed = googleErrorSchema.safeParse(await response.json().catch(() => undefined));
  const status = parsed.success ? parsed.data.error.status : undefined;
  const code = response.status;
  // Any of the property's token, concurrency or error buckets running out (Data API quotas).
  if (code === 429 || status === 'RESOURCE_EXHAUSTED') {
    return new AppError('RATE_LIMITED', 'GA4 quota exhausted for this property');
  }
  if (code === 401 || code === 403) {
    return new AppError(
      'FORBIDDEN',
      'GA4 refused access to this property: add the agency service account as a Viewer',
    );
  }
  if (code === 404) return new AppError('NOT_FOUND', 'GA4 property not found');
  if (code >= 500) return new AppError('DEPENDENCY_UNAVAILABLE', `GA4 failed (${String(code)})`);
  return new AppError('INTERNAL', `GA4 rejected the request (${String(code)})`);
}

/**
 * The GA4 Data API's `runReport` for one property: the dimensions and metrics in
 * {@link GA4_DIMENSIONS} and {@link GA4_METRICS}, daily, in the property's currency. Requests go
 * one at a time per connection, well inside the 10 concurrent requests a property allows.
 */
export function createGa4Client(options: {
  readonly tokens: TokenProvider;
  readonly fetch?: typeof fetch;
  readonly baseUrl?: string;
  readonly timeoutMs?: number;
}): Ga4Source {
  const send = options.fetch ?? fetch;
  const baseUrl = options.baseUrl ?? GA4_BASE_URL;
  return {
    async runReport(request: Ga4ReportRequest): Promise<Result<unknown, AppError>> {
      if (!/^properties\/\d+$/.test(request.property)) {
        return err(new AppError('INTERNAL', 'Not a GA4 property name'));
      }
      const token = await options.tokens.accessToken();
      if (!token.ok) return token;

      let response: Response;
      try {
        response = await send(`${baseUrl}/${request.property}:runReport`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${token.value.reveal()}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            dateRanges: [{ startDate: request.window.start, endDate: request.window.end }],
            dimensions: GA4_DIMENSIONS.map((name) => ({ name })),
            metrics: GA4_METRICS.map((name) => ({ name })),
            limit: String(request.limit),
            offset: String(request.offset),
          }),
          signal: AbortSignal.timeout(options.timeoutMs ?? 60_000),
        });
      } catch (cause) {
        return err(new AppError('DEPENDENCY_UNAVAILABLE', 'GA4 is unreachable', { cause }));
      }
      if (!response.ok) return err(await mapFailure(response));
      const body: unknown = await response.json().catch(() => undefined);
      return body === undefined
        ? err(new AppError('INTERNAL', 'GA4 returned a body that is not JSON'))
        : ok(body);
    },
  };
}
