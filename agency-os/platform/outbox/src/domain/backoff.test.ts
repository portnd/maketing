import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isExhausted, retryDelayMs, type BackoffPolicy } from './backoff.js';

const policy: BackoffPolicy = { baseDelayMs: 1_000, maxDelayMs: 60_000, maxAttempts: 5 };

describe('retryDelayMs', () => {
  it('doubles the nominal delay per failed attempt', () => {
    const atMax = () => 0.999_999;
    expect([1, 2, 3, 4].map((n) => retryDelayMs(n, policy, atMax))).toEqual([
      1_000, 2_000, 4_000, 8_000,
    ]);
  });

  it('waits at least half of the nominal delay', () => {
    expect(retryDelayMs(3, policy, () => 0)).toBe(2_000);
  });

  it('caps every delay at maxDelayMs, even after very many attempts', () => {
    expect(retryDelayMs(10_000, policy, () => 0.999_999)).toBe(60_000);
  });

  it('stays within [nominal/2, nominal] for any attempt and random value', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 1_000 }),
        fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true }),
        (attempts, r) => {
          const nominal = Math.min(
            policy.maxDelayMs,
            policy.baseDelayMs * 2 ** Math.min(attempts - 1, 30),
          );
          const delay = retryDelayMs(attempts, policy, () => r);
          expect(delay).toBeGreaterThanOrEqual(Math.floor(nominal / 2));
          expect(delay).toBeLessThanOrEqual(nominal);
        },
      ),
    );
  });

  it.each([0, -1, 1.5, Number.NaN])('rejects failedAttempts = %s', (attempts) => {
    expect(() => retryDelayMs(attempts, policy, () => 0)).toThrow(
      new RangeError('failedAttempts must be a positive integer'),
    );
  });
});

describe('isExhausted', () => {
  it('is true once failed attempts reach maxAttempts', () => {
    expect(isExhausted(4, policy)).toBe(false);
    expect(isExhausted(5, policy)).toBe(true);
    expect(isExhausted(6, policy)).toBe(true);
  });
});
