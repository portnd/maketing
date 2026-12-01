/**
 * Embedding models, prices and request limits (ADR 0023). Source: docs.voyageai.com, read
 * 2026-12-01. A price or limit change is a reviewed code change, like generation pricing.
 */
export const EMBEDDING_PRICING_AS_OF = '2026-12-01';

/**
 * `local-hash-v1` is a deterministic, offline embedder for local development and demos only
 * (no provider, no cost, lower quality). Production wiring never selects it.
 */
export const EMBEDDING_MODEL_IDS = ['voyage-4', 'local-hash-v1'] as const;
export type EmbeddingModelId = (typeof EMBEDDING_MODEL_IDS)[number];

export const DEFAULT_EMBEDDING_MODEL: EmbeddingModelId = 'voyage-4';

export type EmbeddingInputType = 'document' | 'query';

export interface EmbeddingModelSpec {
  readonly provider: 'voyage' | 'local';
  readonly dimensions: number;
  /** List price in micro-USD per million input tokens (free-token credits are ignored). */
  readonly microsPerMillionTokens: bigint;
  readonly maxInputsPerRequest: number;
  readonly maxTokensPerRequest: number;
}

export const EMBEDDING_MODELS: Readonly<Record<EmbeddingModelId, EmbeddingModelSpec>> = {
  'voyage-4': {
    provider: 'voyage',
    dimensions: 1024,
    microsPerMillionTokens: 60_000n,
    maxInputsPerRequest: 1_000,
    maxTokensPerRequest: 320_000,
  },
  'local-hash-v1': {
    provider: 'local',
    dimensions: 1024,
    microsPerMillionTokens: 0n,
    maxInputsPerRequest: 1_000,
    maxTokensPerRequest: 1_000_000,
  },
};

export function isEmbeddingModelId(value: string): value is EmbeddingModelId {
  return (EMBEDDING_MODEL_IDS as readonly string[]).includes(value);
}

/** Cost of one request in micro-USD, rounded up so the ledger never under-reports. */
export function embeddingCostMicros(model: EmbeddingModelId, tokens: number): bigint {
  if (!Number.isSafeInteger(tokens) || tokens < 0) {
    throw new RangeError('tokens must be a non-negative safe integer');
  }
  const numerator = BigInt(tokens) * EMBEDDING_MODELS[model].microsPerMillionTokens;
  return (numerator + 999_999n) / 1_000_000n;
}

/**
 * Worst-case tokens per character. Byte-level tokenisers can spend up to one token per UTF-8
 * byte, and Thai characters are 3 bytes, so 3 tokens per character never under-estimates.
 */
export const WORST_CASE_TOKENS_PER_CHAR = 3;

export interface BatchLimits {
  readonly maxInputs: number;
  readonly maxTokens: number;
}

/** Our own per-request ceiling: well inside the provider's limits and quick to retry. */
export function defaultBatchLimits(model: EmbeddingModelId): BatchLimits {
  const spec = EMBEDDING_MODELS[model];
  return {
    maxInputs: Math.min(128, spec.maxInputsPerRequest),
    maxTokens: Math.floor(spec.maxTokensPerRequest / 2),
  };
}

/**
 * Splits texts into consecutive batches (lists of indices) that respect the request limits
 * under the worst-case token estimate. Order is preserved, so results can be concatenated.
 * Throws if a single text cannot fit any request; callers validate lengths first.
 */
export function planBatches(texts: readonly string[], limits: BatchLimits): number[][] {
  const batches: number[][] = [];
  let current: number[] = [];
  let currentTokens = 0;
  texts.forEach((text, index) => {
    const tokens = text.length * WORST_CASE_TOKENS_PER_CHAR;
    if (tokens > limits.maxTokens) {
      throw new RangeError(`text ${String(index)} exceeds the per-request token limit`);
    }
    if (current.length === limits.maxInputs || currentTokens + tokens > limits.maxTokens) {
      batches.push(current);
      current = [];
      currentTokens = 0;
    }
    current.push(index);
    currentTokens += tokens;
  });
  if (current.length > 0) batches.push(current);
  return batches;
}
