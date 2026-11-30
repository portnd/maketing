import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MODEL_IDS } from './models.js';
import {
  CONSERVATIVE_RATES,
  PRICING_AS_OF,
  PRICING_CURRENCY,
  isPricedModel,
  iterationCostMicros,
  PRICING,
  promptTokens,
  type IterationUsage,
} from './pricing.js';

const usage = (overrides: Partial<IterationUsage>): IterationUsage => ({
  model: 'claude-opus-5-5',
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWrite5mTokens: 0,
  cacheWrite1hTokens: 0,
  ...overrides,
});

describe('PRICING', () => {
  it('is labelled with its source date and currency', () => {
    expect(PRICING_AS_OF).toBe('2026-11-03');
    expect(PRICING_CURRENCY).toBe('USD');
  });

  it('prices unknown models at the most expensive tier', () => {
    expect(CONSERVATIVE_RATES).toEqual({
      input: 10_000_000n,
      output: 50_000_000n,
      cacheRead: 1_000_000n,
      cacheWrite5m: 12_500_000n,
      cacheWrite1h: 20_000_000n,
    });
  });

  it('prices every routable model', () => {
    for (const model of MODEL_IDS) {
      expect(PRICING[model].standard.input).toBeGreaterThan(0n);
    }
  });

  it('derives cache-write rates from the input rate (1.25× and 2×)', () => {
    const opus = PRICING['claude-opus-5-5'].standard;
    expect(opus.cacheWrite5m).toBe(5_000_000n);
    expect(opus.cacheWrite1h).toBe(8_000_000n);
  });
});

describe('iterationCostMicros', () => {
  it.each<[string, Partial<IterationUsage>, bigint]>([
    ['1M Opus input tokens = $4.00', { inputTokens: 1_000_000 }, 4_000_000n],
    ['1M Opus output tokens = $20.00', { outputTokens: 1_000_000 }, 20_000_000n],
    ['1M Opus cache reads = $0.20', { cacheReadTokens: 1_000_000 }, 200_000n],
    ['1M Opus 5m cache writes = $5.00', { cacheWrite5mTokens: 1_000_000 }, 5_000_000n],
    ['1M Opus 1h cache writes = $8.00', { cacheWrite1hTokens: 1_000_000 }, 8_000_000n],
    [
      '1M Sonnet output tokens = $10.00',
      { model: 'claude-sonnet-5-5', outputTokens: 1_000_000 },
      10_000_000n,
    ],
    [
      '1M Sonnet cache reads = $0.10',
      { model: 'claude-sonnet-5-5', cacheReadTokens: 1_000_000 },
      100_000n,
    ],
  ])('%s', (_label, overrides, expected) => {
    expect(iterationCostMicros(usage(overrides))).toBe(expected);
  });

  it('uses Haiku standard rates up to a 100K-token prompt and long-context rates above it', () => {
    const atThreshold = usage({
      model: 'claude-haiku-5-5',
      inputTokens: 100_000,
      outputTokens: 1_000,
    });
    const overThreshold = usage({
      model: 'claude-haiku-5-5',
      inputTokens: 100_001,
      outputTokens: 1_000,
    });
    // 100_000 × $0.10/M + 1_000 × $0.50/M = $0.0105
    expect(iterationCostMicros(atThreshold)).toBe(10_500n);
    // 100_001 × $0.50/M + 1_000 × $2.50/M = $0.0525005 → rounded up
    expect(iterationCostMicros(overThreshold)).toBe(52_501n);
  });

  it('counts every kind of prompt token', () => {
    expect(
      promptTokens(
        usage({
          inputTokens: 1,
          cacheReadTokens: 10,
          cacheWrite5mTokens: 100,
          cacheWrite1hTokens: 1_000,
          outputTokens: 5,
        }),
      ),
    ).toBe(1_111);
  });

  it('counts cached tokens toward the Haiku long-context threshold', () => {
    const cached = usage({ model: 'claude-haiku-5-5', inputTokens: 10, cacheReadTokens: 100_000 });
    expect(promptTokens(cached)).toBe(100_010);
    expect(iterationCostMicros(cached)).toBe(5_005n); // 10 × 0.5 + 100_000 × 0.05 (micros), rounded up
  });

  it('prices an unknown (fallback) model at the conservative top rate', () => {
    expect(isPricedModel('claude-opus-4-8')).toBe(false);
    expect(isPricedModel('constructor')).toBe(false);
    expect(iterationCostMicros(usage({ model: 'claude-opus-4-8', outputTokens: 1_000_000 }))).toBe(
      CONSERVATIVE_RATES.output,
    );
  });

  it('rounds fractions of a micro-dollar up, never down', () => {
    expect(iterationCostMicros(usage({ model: 'claude-haiku-5-5', inputTokens: 1 }))).toBe(1n);
    expect(iterationCostMicros(usage({}))).toBe(0n);
  });

  const tokens = fc.nat(2_000_000);
  const anyUsage = fc.record({
    model: fc.constantFrom('claude-opus-5-5' as const, 'claude-sonnet-5-5' as const),
    inputTokens: tokens,
    outputTokens: tokens,
    cacheReadTokens: tokens,
    cacheWrite5mTokens: tokens,
    cacheWrite1hTokens: tokens,
  });

  it('is the exact price rounded up to the next micro-dollar', () => {
    fc.assert(
      fc.property(anyUsage, (u) => {
        const r = PRICING[u.model].standard;
        const raw =
          BigInt(u.inputTokens) * r.input +
          BigInt(u.outputTokens) * r.output +
          BigInt(u.cacheReadTokens) * r.cacheRead +
          BigInt(u.cacheWrite5mTokens) * r.cacheWrite5m +
          BigInt(u.cacheWrite1hTokens) * r.cacheWrite1h;
        const cost = iterationCostMicros(u);
        expect(cost * 1_000_000n).toBeGreaterThanOrEqual(raw);
        expect((cost - 1n) * 1_000_000n).toBeLessThan(raw === 0n ? 1n : raw);
      }),
    );
  });

  it('never gets cheaper when more tokens are used', () => {
    fc.assert(
      fc.property(anyUsage, fc.nat(10_000), (u, extra) => {
        expect(
          iterationCostMicros({ ...u, outputTokens: u.outputTokens + extra }),
        ).toBeGreaterThanOrEqual(iterationCostMicros(u));
      }),
    );
  });
});
