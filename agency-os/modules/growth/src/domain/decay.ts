/**
 * Knowledge freshness (ADR 0040 §4, policy in ADR 0041): what worked long ago counts for less
 * than what works now. Every aggregate that ranks "what works" weights each result by
 * exponential decay with a half-life, 6 weeks by default and configurable per brand (1–52).
 */

export const DEFAULT_HALF_LIFE_WEEKS = 6;
export const MIN_HALF_LIFE_WEEKS = 1;
export const MAX_HALF_LIFE_WEEKS = 52;

/**
 * The weight of a result `ageDays` old: 1 today, 0.5 after one half-life, 0.25 after two.
 * Negative ages (a result dated after the reference) count as today.
 */
export function recencyWeight(ageDays: number, halfLifeWeeks: number): number {
  return 0.5 ** (Math.max(0, ageDays) / (halfLifeWeeks * 7));
}
