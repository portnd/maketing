import { firstNonZero } from './compare.js';
import { MAX_GROWTH_PCT, MAX_TOPIC_CHARS, topicKeyOf } from './trend-signal.js';

/**
 * Rising Search Console queries (ADR 0040 §2): the brand's own search demand, computed daily.
 * A query is rising when, over the last 7 synced days against the weekly average of the 28 days
 * before (baseline / 4):
 * - it had at least 30 impressions in the 7 days, and
 * - it is new (no impressions in the 28 days before), or it grew at least 50% and by at least
 *   15 impressions over the weekly average.
 */
export const RISING_RULE = {
  minRecentImpressions: 30,
  minGrowthRatio: 1.5,
  minAbsoluteIncrease: 15,
  baselineWeeks: 4,
} as const;

export interface QueryWindow {
  readonly query: string;
  readonly recentImpressions: number;
  readonly baselineImpressions: number;
}

export interface QueryTrend {
  readonly query: string;
  readonly topicKey: string;
  readonly recentImpressions: number;
  readonly baselineImpressions: number;
  /** Change against the weekly average in percent; null for a new query or no data at all. */
  readonly growthPct: number | null;
  readonly isNew: boolean;
  readonly rising: boolean;
  readonly metricText: string;
}

const formatAverage = (value: number) => (Math.round(value * 10) / 10).toFixed(1);

/** The trend of one query; `rising` by {@link RISING_RULE}. */
export function queryTrend(window: QueryWindow): QueryTrend {
  const weekly = window.baselineImpressions / RISING_RULE.baselineWeeks;
  const isNew = window.baselineImpressions === 0 && window.recentImpressions > 0;
  const growthPct =
    weekly === 0
      ? null
      : Math.min(MAX_GROWTH_PCT, Math.round((window.recentImpressions / weekly - 1) * 100));
  const enough = window.recentImpressions >= RISING_RULE.minRecentImpressions;
  const grew =
    weekly > 0 &&
    window.recentImpressions >= weekly * RISING_RULE.minGrowthRatio &&
    window.recentImpressions - weekly >= RISING_RULE.minAbsoluteIncrease;
  const metricText = isNew
    ? `new query: ${String(window.recentImpressions)} impressions in 7 days, none in the 4 weeks before`
    : `${String(window.recentImpressions)} impressions in 7 days vs ${formatAverage(weekly)}/week over the 4 weeks before` +
      (growthPct === null ? '' : ` (${growthPct >= 0 ? '+' : ''}${String(growthPct)}%)`);
  return {
    query: window.query,
    topicKey: topicKeyOf(window.query),
    recentImpressions: window.recentImpressions,
    baselineImpressions: window.baselineImpressions,
    growthPct,
    isNew,
    rising: enough && (isNew || grew),
    metricText,
  };
}

/**
 * The rising queries among `windows`, strongest first (new queries, then by growth, then by
 * impressions). Queries longer than a topic may be are left out.
 */
export function risingQueries(windows: readonly QueryWindow[]): QueryTrend[] {
  return windows
    .map(queryTrend)
    .filter(
      (trend) =>
        trend.rising && trend.topicKey !== '' && Array.from(trend.query).length <= MAX_TOPIC_CHARS,
    )
    .sort((a, b) =>
      firstNonZero(
        Number(b.isNew) - Number(a.isNew),
        (b.growthPct ?? 0) - (a.growthPct ?? 0),
        b.recentImpressions - a.recentImpressions,
        a.topicKey.localeCompare(b.topicKey),
      ),
    );
}
