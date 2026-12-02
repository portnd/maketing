import { firstNonZero } from './compare.js';
import { leadsBetween, type ItemPerformance } from './attribution.js';
import { recencyWeight } from './decay.js';
import { addDays, ageInDays, bangkokDate, weekStart } from './time.js';

/**
 * The growth scorecard's deterministic parts (ADR 0040 §4): what works now (ranked with recency
 * decay), what stopped working (fatigue), and quality signals per week.
 */

/** Weeks the scorecard trend shows. */
export const MIN_SCORECARD_WEEKS = 4;
export const MAX_SCORECARD_WEEKS = 26;
export const DEFAULT_SCORECARD_WEEKS = 12;

export const RANK_DIMENSIONS = ['format', 'channel', 'hookType'] as const;
export type RankDimension = (typeof RANK_DIMENSIONS)[number];

export interface RankedValue {
  readonly dimension: RankDimension;
  readonly value: string;
  readonly items: number;
  readonly leads: number;
  /** Decayed leads per item: Σ(weight × leads) / items. */
  readonly score: number;
  readonly latestPublishedOn: string;
}

const round2 = (value: number) => Math.round(value * 100) / 100;

/**
 * "What works now" in one dimension: each value's decayed leads per item, where an item's leads
 * count 0.5^(age / half-life). An older equal result therefore never outranks a newer one; ties
 * go to the value published most recently.
 */
export function rankWhatWorks(
  items: readonly ItemPerformance[],
  dimension: RankDimension,
  now: Date,
  halfLifeWeeks: number,
): RankedValue[] {
  const groups = new Map<
    string,
    { items: number; leads: number; weighted: number; latest: string; latestAt: number }
  >();
  for (const item of items) {
    const value = item[dimension];
    if (value === null) continue;
    const group = groups.get(value) ?? { items: 0, leads: 0, weighted: 0, latest: '', latestAt: 0 };
    group.items += 1;
    group.leads += item.leads;
    group.weighted += recencyWeight(ageInDays(item.publishedAt, now), halfLifeWeeks) * item.leads;
    if (item.publishedAt.getTime() >= group.latestAt) {
      group.latestAt = item.publishedAt.getTime();
      group.latest = item.publishedOn;
    }
    groups.set(value, group);
  }
  return [...groups.entries()]
    .map(([value, group]) => ({
      dimension,
      value,
      items: group.items,
      leads: group.leads,
      score: group.weighted / group.items,
      latestPublishedOn: group.latest,
      latestAt: group.latestAt,
    }))
    .sort((a, b) =>
      firstNonZero(b.score - a.score, b.latestAt - a.latestAt, a.value.localeCompare(b.value)),
    )
    .map(({ latestAt: _latestAt, score, ...rest }) => ({ ...rest, score: round2(score) }));
}

/**
 * Fatigue (ADR 0040 §4, ADR 0041): a hook type, format or topic whose recent items bring far
 * fewer leads than its own earlier items. Items are compared on their first 7 days (so a new item
 * is not judged before an old one has had the same time), counting items at least 7 days old.
 * - recent: published in the 28 days up to that cutoff; baseline: the 84 days before;
 * - at least 3 items in each, and the baseline brought leads;
 * - fatigued when the recent leads per item are at most half the baseline's, and the last two
 *   weeks of it are too (a sustained drop, not one bad week).
 */
export const FATIGUE_RULE = {
  maturityDays: 7,
  recentDays: 28,
  baselineDays: 84,
  lastStretchDays: 14,
  minRecentItems: 3,
  minBaselineItems: 3,
  maxRecentShare: 0.5,
} as const;

export const FATIGUE_DIMENSIONS = ['hookType', 'format', 'topic'] as const;
export type FatigueDimension = (typeof FATIGUE_DIMENSIONS)[number];

export interface FatigueFlag {
  readonly dimension: FatigueDimension;
  readonly value: string;
  readonly recentItems: number;
  readonly baselineItems: number;
  readonly recentLeadsPerItem: number;
  readonly baselineLeadsPerItem: number;
  /** The first day of the recent window: the drop is measured from here. */
  readonly since: string;
}

/** Leads an item brought in its first {@link FATIGUE_RULE.maturityDays} days. */
const earlyLeads = (item: ItemPerformance) =>
  leadsBetween(item, item.publishedOn, addDays(item.publishedOn, FATIGUE_RULE.maturityDays - 1));

export function detectFatigue(
  items: readonly ItemPerformance[],
  today: string,
  topicOf: (item: ItemPerformance) => string | null,
): FatigueFlag[] {
  const cutoff = addDays(today, -FATIGUE_RULE.maturityDays);
  const recentFrom = addDays(cutoff, 1 - FATIGUE_RULE.recentDays);
  const baselineFrom = addDays(recentFrom, -FATIGUE_RULE.baselineDays);
  const stretchFrom = addDays(cutoff, 1 - FATIGUE_RULE.lastStretchDays);
  const valueOf = (item: ItemPerformance, dimension: FatigueDimension) =>
    dimension === 'topic' ? topicOf(item) : item[dimension];
  const flags: FatigueFlag[] = [];
  for (const dimension of FATIGUE_DIMENSIONS) {
    const groups = new Map<string, { recent: number[]; baseline: number[]; stretch: number[] }>();
    for (const item of items) {
      const value = valueOf(item, dimension);
      if (value === null || item.publishedOn > cutoff || item.publishedOn < baselineFrom) continue;
      const group = groups.get(value) ?? { recent: [], baseline: [], stretch: [] };
      const leads = earlyLeads(item);
      if (item.publishedOn >= recentFrom) {
        group.recent.push(leads);
        if (item.publishedOn >= stretchFrom) group.stretch.push(leads);
      } else {
        group.baseline.push(leads);
      }
      groups.set(value, group);
    }
    for (const [value, group] of groups) {
      if (
        group.recent.length < FATIGUE_RULE.minRecentItems ||
        group.baseline.length < FATIGUE_RULE.minBaselineItems
      ) {
        continue;
      }
      const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
      const baseline = mean(group.baseline);
      const recent = mean(group.recent);
      const limit = baseline * FATIGUE_RULE.maxRecentShare;
      const sustained = group.stretch.length === 0 || mean(group.stretch) <= limit;
      if (baseline > 0 && recent <= limit && sustained) {
        flags.push({
          dimension,
          value,
          recentItems: group.recent.length,
          baselineItems: group.baseline.length,
          recentLeadsPerItem: round2(recent),
          baselineLeadsPerItem: round2(baseline),
          since: recentFrom,
        });
      }
    }
  }
  return flags.sort((a, b) =>
    firstNonZero(a.dimension.localeCompare(b.dimension), a.value.localeCompare(b.value)),
  );
}

/** A review round as the quality signals need it. */
export interface RoundFacts {
  readonly itemId: string;
  readonly round: number;
  readonly submittedAt: Date;
  readonly findings: number;
  readonly outcome: 'approved' | 'changes_requested' | null;
  readonly decidedAt: Date | null;
  readonly firstSubmittedAt: Date;
  readonly priorApprovals: number;
}

export interface QualitySignals {
  /** Items whose first review was decided: approved the first time / all. */
  readonly firstDecisions: number;
  readonly firstPassRate: number | null;
  /** Of items approved for the first time: rounds sent back before, on average. */
  readonly firstApprovals: number;
  readonly revisionsPerItem: number | null;
  /** From first submission to first approval, median hours. */
  readonly medianHoursToApprove: number | null;
  readonly submissions: number;
  readonly findingsPerSubmission: number | null;
}

const isFirstDecision = (round: RoundFacts) => round.round === 1 && round.outcome !== null;
const isFirstApproval = (round: RoundFacts) =>
  round.outcome === 'approved' && round.priorApprovals === 0;

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle] ?? 0;
  return sorted.length % 2 === 1 ? upper : ((sorted[middle - 1] ?? 0) + upper) / 2;
}

/**
 * Quality signals over rounds, each weighted (1 for a plain week; recency weights for the
 * decayed summary). Decisions count by when they were decided, submissions by when submitted.
 */
function quality(
  rounds: readonly RoundFacts[],
  decided: (round: RoundFacts) => number,
  submitted: (round: RoundFacts) => number,
): QualitySignals {
  const weightedMean = (pairs: readonly (readonly [number, number])[]) => {
    const total = pairs.reduce((sum, [, weight]) => sum + weight, 0);
    return total === 0 ? null : round2(pairs.reduce((sum, [x, w]) => sum + x * w, 0) / total);
  };
  const first = rounds.filter(isFirstDecision).filter((round) => decided(round) > 0);
  const approvals = rounds.filter(isFirstApproval).filter((round) => decided(round) > 0);
  const submissions = rounds.filter((round) => submitted(round) > 0);
  return {
    firstDecisions: first.length,
    firstPassRate: weightedMean(
      first.map((round) => [round.outcome === 'approved' ? 1 : 0, decided(round)] as const),
    ),
    firstApprovals: approvals.length,
    revisionsPerItem: weightedMean(
      approvals.map((round) => [round.round - 1, decided(round)] as const),
    ),
    medianHoursToApprove: (() => {
      const hours = approvals.flatMap((round) =>
        round.decidedAt === null
          ? []
          : [(round.decidedAt.getTime() - round.firstSubmittedAt.getTime()) / 3_600_000],
      );
      const value = median(hours);
      return value === null ? null : round2(value);
    })(),
    submissions: submissions.length,
    findingsPerSubmission: weightedMean(
      submissions.map((round) => [round.findings, submitted(round)] as const),
    ),
  };
}

/** Quality of one week (Monday `week` in Bangkok time). */
export function weekQuality(rounds: readonly RoundFacts[], week: string): QualitySignals {
  const inWeek = (at: Date | null) => (at !== null && weekStart(bangkokDate(at)) === week ? 1 : 0);
  return quality(
    rounds,
    (round) => inWeek(round.decidedAt),
    (round) => inWeek(round.submittedAt),
  );
}

/** Quality over every round given, each weighted by recency (the half-life). */
export function decayedQuality(
  rounds: readonly RoundFacts[],
  now: Date,
  halfLifeWeeks: number,
): QualitySignals {
  const weight = (at: Date | null) =>
    at === null ? 0 : recencyWeight(ageInDays(at, now), halfLifeWeeks);
  return quality(
    rounds,
    (round) => weight(round.decidedAt),
    (round) => weight(round.submittedAt),
  );
}

export interface WeekRow extends QualitySignals {
  /** Monday of the week, Bangkok. */
  readonly week: string;
  /** Items published that week, and what they brought in their attribution window. */
  readonly published: number;
  readonly sessions: number;
  readonly leads: number;
  readonly leadsPerPublished: number | null;
}

/** The scorecard trend: one row per week, oldest first. */
export function weeklyTrend(
  items: readonly ItemPerformance[],
  rounds: readonly RoundFacts[],
  weeks: readonly string[],
): WeekRow[] {
  return weeks.map((week) => {
    const cohort = items.filter((item) => weekStart(item.publishedOn) === week);
    const leads = cohort.reduce((total, item) => total + item.leads, 0);
    return {
      week,
      published: cohort.length,
      sessions: cohort.reduce((total, item) => total + item.sessions, 0),
      leads,
      leadsPerPublished: cohort.length === 0 ? null : round2(leads / cohort.length),
      ...weekQuality(rounds, week),
    };
  });
}
