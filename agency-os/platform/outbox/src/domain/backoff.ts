export interface BackoffPolicy {
  /** Delay before the first retry. */
  readonly baseDelayMs: number;
  /** Upper bound for any single delay. */
  readonly maxDelayMs: number;
  /** After this many failed attempts the event is dead-lettered. */
  readonly maxAttempts: number;
}

/** A source of randomness in [0, 1). Injected so delays are testable. */
export type RandomSource = () => number;

/**
 * Exponential backoff with "equal jitter": half the delay is fixed, half is
 * random. Retries from many relays spread out instead of stampeding the broker
 * in lock-step, while every retry still waits at least half the nominal delay.
 *
 * @param failedAttempts number of attempts that have failed so far (≥ 1)
 */
export function retryDelayMs(
  failedAttempts: number,
  policy: BackoffPolicy,
  random: RandomSource,
): number {
  if (!Number.isInteger(failedAttempts) || failedAttempts < 1) {
    throw new RangeError('failedAttempts must be a positive integer');
  }
  const exponent = Math.min(failedAttempts - 1, 30);
  const nominal = Math.min(policy.maxDelayMs, policy.baseDelayMs * 2 ** exponent);
  const half = nominal / 2;
  return Math.round(half + random() * half);
}

export function isExhausted(failedAttempts: number, policy: BackoffPolicy): boolean {
  return failedAttempts >= policy.maxAttempts;
}
