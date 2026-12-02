import { daysBetween } from './time.js';
import type { TrendState } from './trend-signal.js';

/**
 * Momentum and the trend lifecycle (ADR 0040 §2). Deterministic and documented so they can be
 * tuned; property-tested.
 *
 * momentum = round(100 × freshness × (0.7 × growth + 0.3 × support)), 0–100, where
 * - growth (0–1): from the latest observation. A new Search Console query counts 1; a change in
 *   percent p gives log2(1 + p/100) / 3 clamped to 0–1 (×2 → 0.33, ×4 → 0.67, ×8 or more → 1,
 *   flat or falling → 0); an observation without a number counts 0.5.
 * - freshness (0–1): 0.5^(days since the last observation / 7): a trend nobody has seen for a
 *   week counts half.
 * - support (0–1): observations in the last 14 days that still show growth (new, rising, or a
 *   chat re-observation without a number), (n − 1) / 3 clamped: one sighting is no support,
 *   four or more are full support.
 */
export const MOMENTUM_RULE = {
  growthWeight: 0.7,
  supportWeight: 0.3,
  /** log2 of the change that gives full growth (×8). */
  fullGrowthDoublings: 3,
  unknownGrowth: 0.5,
  freshnessHalfLifeDays: 7,
  supportWindowDays: 14,
  fullSupportObservations: 4,
} as const;

/**
 * States from momentum (ADR 0040 §2):
 * - faded: momentum below 10, or no observation for 28 days;
 * - rising: momentum within 90% of the peak and higher than at the last evaluation (or the first);
 * - peak: within 90% of the peak and lower than at the last evaluation (an unchanged momentum
 *   keeps rising or peak as it was, so a re-run on the same day changes nothing);
 * - declining: below 90% of the peak.
 * The peak is the highest momentum since the signal last faded, so a comeback starts afresh.
 */
export const TREND_STATE_RULE = {
  fadedBelow: 10,
  peakShare: 0.9,
  unobservedFadeDays: 28,
} as const;

export interface MomentumObservation {
  readonly observedOn: string;
  /** Change in percent the source showed, or null when it showed none. */
  readonly growthPct: number | null;
  /** A Search Console query with no impressions in the four weeks before. */
  readonly isNew: boolean;
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/** Growth (0–1) of one observation. */
export function growthScore(observation: Omit<MomentumObservation, 'observedOn'>): number {
  if (observation.isNew) return 1;
  if (observation.growthPct === null) return MOMENTUM_RULE.unknownGrowth;
  const ratio = Math.max(0, 1 + observation.growthPct / 100);
  if (ratio <= 1) return 0;
  return clamp01(Math.log2(ratio) / MOMENTUM_RULE.fullGrowthDoublings);
}

const supports = (observation: MomentumObservation) =>
  observation.isNew || observation.growthPct === null || observation.growthPct > 0;

/** Momentum 0–100 of a signal on `today` from its observations (any order; none gives 0). */
export function momentum(observations: readonly MomentumObservation[], today: string): number {
  let latest: MomentumObservation | undefined;
  for (const observation of observations) {
    if (observation.observedOn > today) continue;
    if (latest === undefined || observation.observedOn > latest.observedOn) latest = observation;
  }
  if (latest === undefined) return 0;
  const freshness =
    0.5 ** (daysBetween(latest.observedOn, today) / MOMENTUM_RULE.freshnessHalfLifeDays);
  const supporting = observations.filter((observation) => {
    const age = daysBetween(observation.observedOn, today);
    return age >= 0 && age < MOMENTUM_RULE.supportWindowDays && supports(observation);
  }).length;
  const support = clamp01((supporting - 1) / (MOMENTUM_RULE.fullSupportObservations - 1));
  const score =
    MOMENTUM_RULE.growthWeight * growthScore(latest) + MOMENTUM_RULE.supportWeight * support;
  return Math.round(100 * freshness * score);
}

export interface StateInput {
  readonly momentum: number;
  /** Momentum at the previous evaluation; null for a new signal. */
  readonly previousMomentum: number | null;
  readonly previousState: TrendState | null;
  /** Highest momentum since the signal last faded (0 for a new signal). */
  readonly previousPeak: number;
  readonly daysSinceObserved: number;
}

export interface StateOutcome {
  readonly state: TrendState;
  readonly peak: number;
}

/** The state of a signal now, and its peak to remember (see {@link TREND_STATE_RULE}). */
export function nextState(input: StateInput): StateOutcome {
  const base = input.previousState === 'faded' ? 0 : input.previousPeak;
  const peak = Math.max(base, input.momentum);
  if (
    input.momentum < TREND_STATE_RULE.fadedBelow ||
    input.daysSinceObserved >= TREND_STATE_RULE.unobservedFadeDays
  ) {
    return { state: 'faded', peak };
  }
  if (input.momentum >= peak * TREND_STATE_RULE.peakShare) {
    if (
      input.previousMomentum === null ||
      input.previousState === null ||
      input.previousState === 'faded' ||
      input.previousState === 'declining' ||
      input.momentum > input.previousMomentum
    ) {
      return { state: 'rising', peak };
    }
    return { state: input.momentum < input.previousMomentum ? 'peak' : input.previousState, peak };
  }
  return { state: 'declining', peak };
}
