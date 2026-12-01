import { AppError, err, ok, type Result } from '@agency-os/kernel';
import { z } from 'zod';
import type {
  EmbeddingGateway,
  EmbeddingGatewayRequest,
  EmbeddingGatewayResponse,
} from '../application/ports.js';

export const VOYAGE_BASE_URL = 'https://api.voyageai.com/v1';
export const VOYAGE_DEFAULT_TIMEOUT_MS = 30_000;

export interface VoyageGatewayOptions {
  /** Read from Secrets Manager by the composition root; never logged. */
  readonly apiKey: string;
  readonly baseUrl?: string;
  readonly timeoutMs?: number;
  readonly fetch?: typeof fetch;
}

/** The documented `EmbeddingsObject` (docs.voyageai.com, 2026-12-01). Extra fields are ignored. */
const embeddingsResponseSchema = z.object({
  data: z.array(
    z.object({
      embedding: z.array(z.number()),
      index: z.number().int().nonnegative(),
    }),
  ),
  usage: z.object({ total_tokens: z.number().int().nonnegative() }),
});

const unavailable = (message: string, details: Record<string, unknown>, cause?: unknown) =>
  new AppError('DEPENDENCY_UNAVAILABLE', message, {
    ...(cause !== undefined && { cause }),
    details: { dependency: 'voyage', ...details },
  });

/**
 * Maps a non-2xx Voyage status to our error catalog. 401/403 mean our key or network
 * allow-list is wrong; 400 means we sent a request the provider cannot accept (our bug);
 * 429 and 5xx are transient, so Temporal retries them.
 */
export function mapVoyageStatus(status: number): AppError {
  if (status === 401 || status === 403) {
    return new AppError('CONFIG_INVALID', 'Embedding provider rejected our credentials', {
      details: { dependency: 'voyage', status },
    });
  }
  if (status === 429) {
    // Also what an account without a payment method gets beyond its reduced quota.
    return unavailable('Embedding provider rate limit reached', { status, retryable: true });
  }
  if (status >= 500) {
    return unavailable('Embedding provider unavailable', { status, retryable: true });
  }
  return new AppError('INTERNAL', 'Embedding provider rejected the request', {
    details: { dependency: 'voyage', status },
  });
}

/** Orders results by `index` and checks that every input got exactly one vector. */
function inInputOrder(
  data: readonly { embedding: number[]; index: number }[],
  count: number,
): number[][] | undefined {
  if (data.length !== count) return undefined;
  const vectors: (number[] | undefined)[] = Array.from({ length: count });
  for (const item of data) {
    if (item.index >= count || vectors[item.index] !== undefined) return undefined;
    vectors[item.index] = item.embedding;
  }
  return vectors as number[][];
}

/**
 * Voyage AI adapter over plain HTTPS (ADR 0023). Inputs are never truncated by the provider:
 * a text that is too long fails loudly instead of being embedded partially. There are no
 * retries here; the Temporal activity that calls the embedder owns the retry policy.
 */
export function createVoyageGateway(options: VoyageGatewayOptions): EmbeddingGateway {
  const baseUrl = options.baseUrl ?? VOYAGE_BASE_URL;
  const timeoutMs = options.timeoutMs ?? VOYAGE_DEFAULT_TIMEOUT_MS;
  const send = options.fetch ?? fetch;

  return {
    async embed(
      request: EmbeddingGatewayRequest,
    ): Promise<Result<EmbeddingGatewayResponse, AppError>> {
      let response: Response;
      try {
        response = await send(`${baseUrl}/embeddings`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${options.apiKey}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            input: request.texts,
            model: request.model,
            input_type: request.inputType,
            truncation: false,
            output_dtype: 'float',
          }),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        return err(unavailable('Embedding provider unreachable', { retryable: true }, error));
      }

      if (!response.ok) {
        // Drain the body so the connection can be reused; its text is not exposed.
        await response.body?.cancel();
        return err(mapVoyageStatus(response.status));
      }

      let parsed: z.infer<typeof embeddingsResponseSchema>;
      try {
        parsed = embeddingsResponseSchema.parse(await response.json());
      } catch (error) {
        return err(
          new AppError('MODEL_OUTPUT_INVALID', 'The embedding response was malformed', {
            cause: error,
            details: { dependency: 'voyage', reason: 'malformed_response' },
          }),
        );
      }
      const vectors = inInputOrder(parsed.data, request.texts.length);
      if (!vectors) {
        return err(
          new AppError('MODEL_OUTPUT_INVALID', 'The embedding response did not match the inputs', {
            details: { dependency: 'voyage', reason: 'index_mismatch' },
          }),
        );
      }
      return ok({ vectors, totalTokens: parsed.usage.total_tokens });
    },
  };
}
