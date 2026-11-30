import type { ModelId } from './models.js';

/**
 * Anthropic first-party API list prices, in integer micro-USD per million tokens
 * (so $4.00 / MTok = 4_000_000). Source: Claude API reference, cached
 * 2026-11-03. Cache reads: 0.05× input on Opus 5.5 / Sonnet 5.5, 0.1× elsewhere;
 * cache writes: 1.25× input (5-minute TTL), 2× input (1-hour TTL).
 *
 * The ledger is reconciled monthly against Anthropic's Usage & Cost API; a price
 * change is a code change reviewed like any other.
 */
export const PRICING_AS_OF = '2026-11-03';
export const PRICING_CURRENCY = 'USD';

export interface TokenRates {
  readonly input: bigint;
  readonly output: bigint;
  readonly cacheRead: bigint;
  readonly cacheWrite5m: bigint;
  readonly cacheWrite1h: bigint;
}

interface ModelPricing {
  readonly standard: TokenRates;
  /** Rates once the prompt exceeds `threshold` input tokens (Haiku 5.5 only). */
  readonly longContext?: { readonly threshold: number; readonly rates: TokenRates };
}

const M = 1_000_000n;
function rates(inputMicros: bigint, outputMicros: bigint, cacheReadMicros: bigint): TokenRates {
  return {
    input: inputMicros,
    output: outputMicros,
    cacheRead: cacheReadMicros,
    cacheWrite5m: (inputMicros * 5n) / 4n,
    cacheWrite1h: inputMicros * 2n,
  };
}

export const PRICING: Readonly<Record<ModelId, ModelPricing>> = {
  'claude-opus-5-5': { standard: rates(4n * M, 20n * M, 200_000n) },
  'claude-sonnet-5-5': { standard: rates(2n * M, 10n * M, 100_000n) },
  'claude-haiku-5-5': {
    standard: rates(100_000n, 500_000n, 10_000n),
    longContext: { threshold: 100_000, rates: rates(500_000n, 2_500_000n, 50_000n) },
  },
};

/**
 * Rates for a model this table does not know — e.g. a server-side fallback
 * model. Deliberately the most expensive tier (Fable 5.1 list price) so the
 * budget guard fails closed; reconciliation corrects the figure.
 */
export const CONSERVATIVE_RATES: TokenRates = rates(10n * M, 50n * M, 1n * M);

/** Token counts for one model sampling iteration (one entry of `usage.iterations`). */
export interface IterationUsage {
  /** The model that actually ran this iteration (may be a fallback model). */
  readonly model: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWrite5mTokens: number;
  readonly cacheWrite1hTokens: number;
}

export function promptTokens(usage: IterationUsage): number {
  return (
    usage.inputTokens + usage.cacheReadTokens + usage.cacheWrite5mTokens + usage.cacheWrite1hTokens
  );
}

export function isPricedModel(model: string): model is ModelId {
  return Object.hasOwn(PRICING, model);
}

function ratesFor(usage: IterationUsage): TokenRates {
  if (!isPricedModel(usage.model)) return CONSERVATIVE_RATES;
  const pricing = PRICING[usage.model];
  return pricing.longContext && promptTokens(usage) > pricing.longContext.threshold
    ? pricing.longContext.rates
    : pricing.standard;
}

/**
 * Cost of one iteration in micro-USD, computed in exact integer arithmetic and
 * rounded **up**, so the budget guard never under-counts spend.
 */
export function iterationCostMicros(usage: IterationUsage): bigint {
  const r = ratesFor(usage);
  const numerator =
    BigInt(usage.inputTokens) * r.input +
    BigInt(usage.outputTokens) * r.output +
    BigInt(usage.cacheReadTokens) * r.cacheRead +
    BigInt(usage.cacheWrite5mTokens) * r.cacheWrite5m +
    BigInt(usage.cacheWrite1hTokens) * r.cacheWrite1h;
  return (numerator + M - 1n) / M;
}
