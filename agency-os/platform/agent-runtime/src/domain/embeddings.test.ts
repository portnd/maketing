import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  defaultBatchLimits,
  EMBEDDING_MODELS,
  embeddingCostMicros,
  isEmbeddingModelId,
  planBatches,
  WORST_CASE_TOKENS_PER_CHAR,
} from './embeddings.js';

describe('EMBEDDING_MODELS', () => {
  it('describes voyage-4 as 1024-dimension at USD 0.06 per million tokens', () => {
    expect(EMBEDDING_MODELS['voyage-4']).toEqual({
      provider: 'voyage',
      dimensions: 1024,
      microsPerMillionTokens: 60_000n,
      maxInputsPerRequest: 1_000,
      maxTokensPerRequest: 320_000,
    });
  });

  it('describes the offline local model as free and provider-less', () => {
    expect(EMBEDDING_MODELS['local-hash-v1']).toMatchObject({
      provider: 'local',
      dimensions: 1024,
      microsPerMillionTokens: 0n,
    });
    expect(embeddingCostMicros('local-hash-v1', 1_000_000)).toBe(0n);
  });

  it('recognises only known model ids', () => {
    expect(isEmbeddingModelId('voyage-4')).toBe(true);
    expect(isEmbeddingModelId('local-hash-v1')).toBe(true);
    expect(isEmbeddingModelId('voyage-4-large')).toBe(false);
    expect(isEmbeddingModelId('')).toBe(false);
  });
});

describe('embeddingCostMicros', () => {
  it('prices exactly at the list rate', () => {
    expect(embeddingCostMicros('voyage-4', 1_000_000)).toBe(60_000n);
    expect(embeddingCostMicros('voyage-4', 0)).toBe(0n);
  });

  it('rounds partial micro-dollars up', () => {
    expect(embeddingCostMicros('voyage-4', 1)).toBe(1n);
    expect(embeddingCostMicros('voyage-4', 50)).toBe(3n);
  });

  it('is the exact ceiling for any token count', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 1_000_000_000 }), (tokens) => {
        const cost = embeddingCostMicros('voyage-4', tokens);
        const exact = BigInt(tokens) * 60_000n;
        expect(cost * 1_000_000n >= exact && (cost - 1n) * 1_000_000n < exact).toBe(true);
      }),
    );
  });

  it.each([-1, 1.5, Number.MAX_SAFE_INTEGER + 1])('rejects %d tokens', (tokens) => {
    expect(() => embeddingCostMicros('voyage-4', tokens)).toThrow(RangeError);
  });
});

describe('defaultBatchLimits', () => {
  it('stays well inside the provider limits', () => {
    expect(defaultBatchLimits('voyage-4')).toEqual({ maxInputs: 128, maxTokens: 160_000 });
  });
});

describe('planBatches', () => {
  const limits = { maxInputs: 3, maxTokens: 30 };

  it('returns no batches for no texts', () => {
    expect(planBatches([], limits)).toEqual([]);
  });

  it('splits on the input count', () => {
    expect(planBatches(['a', 'b', 'c', 'd'], limits)).toEqual([[0, 1, 2], [3]]);
  });

  it('splits on the worst-case token estimate', () => {
    // Each 4-character text counts as 12 tokens: two fit in 30, a third does not.
    expect(planBatches(['aaaa', 'bbbb', 'cccc'], limits)).toEqual([[0, 1], [2]]);
  });

  it('accepts a text that exactly fills a request', () => {
    expect(planBatches(['a'.repeat(10)], limits)).toEqual([[0]]);
  });

  it('refuses a text that can never fit', () => {
    expect(() => planBatches(['a'.repeat(11)], limits)).toThrow(/text 0 exceeds/);
  });

  it('keeps every index exactly once, in order, within the limits', () => {
    fc.assert(
      fc.property(
        fc.array(fc.string({ minLength: 0, maxLength: 10 }), { maxLength: 40 }),
        fc.integer({ min: 1, max: 5 }),
        (texts, maxInputs) => {
          const batchLimits = { maxInputs, maxTokens: 10 * WORST_CASE_TOKENS_PER_CHAR };
          const batches = planBatches(texts, batchLimits);
          expect(batches.flat()).toEqual(texts.map((_, index) => index));
          for (const batch of batches) {
            expect(batch.length).toBeGreaterThan(0);
            expect(batch.length).toBeLessThanOrEqual(maxInputs);
            const tokens = batch.reduce(
              (sum, index) => sum + (texts[index]?.length ?? 0) * WORST_CASE_TOKENS_PER_CHAR,
              0,
            );
            expect(tokens).toBeLessThanOrEqual(batchLimits.maxTokens);
          }
        },
      ),
    );
  });
});
