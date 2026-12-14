import { METRIC_KEYS, METRICS, type MetricKey, type MetricSource } from './catalogue.js';
import {
  clipRange,
  flowReadings,
  observedFlowReadings,
  type FlowObservation,
  type FlowReading,
  type LevelReading,
  levelWindow,
  type LevelValue,
  type SourceTotal,
} from './readings.js';
import { maxDate, minDate, type DateRange, type LocalDate } from './period.js';

/**
 * Turns each engine's raw facts into flow and level readings (ADR 0052 §2). Pure, so the rules for
 * what a source covers are tested here and the adapters stay thin.
 */

export const metricsOf = (source: MetricSource): readonly MetricKey[] =>
  METRIC_KEYS.filter((key) => METRICS[key].source === source);

const flowMetricsOf = (source: MetricSource) =>
  metricsOf(source).filter((key) => METRICS[key].kind === 'flow');

// ---- analytics (Search Console, GA4, Meta Ads) ------------------------------------------------

export const ANALYTICS_PROVIDERS = ['search_console', 'ga4', 'meta_ads'] as const;
export type AnalyticsProvider = (typeof ANALYTICS_PROVIDERS)[number];

export interface AnalyticsConnection {
  readonly provider: string;
  readonly status: string;
  readonly historyStart: LocalDate;
  readonly syncedThrough: LocalDate | null;
}

/** A brand-level daily total from the analytics warehouse. */
export interface AnalyticsPoint {
  readonly metric: string;
  readonly date: LocalDate;
  readonly value: number;
  readonly currency: string | null;
}

/**
 * The days a provider's data is complete for: from the latest history start to the earliest
 * synced day of the brand's active connections of that provider. A provider with no active
 * connection, or one that has not synced yet, covers nothing (its totals would miss an account).
 */
export function providerCoverage(
  provider: AnalyticsProvider,
  connections: readonly AnalyticsConnection[],
): DateRange | null {
  const active = connections.filter((c) => c.provider === provider && c.status === 'active');
  let from: LocalDate | undefined;
  let to: LocalDate | undefined;
  for (const connection of active) {
    if (connection.syncedThrough === null) return null;
    from = from === undefined ? connection.historyStart : maxDate(from, connection.historyStart);
    to = to === undefined ? connection.syncedThrough : minDate(to, connection.syncedThrough);
  }
  return from !== undefined && to !== undefined && from <= to ? { from, to } : null;
}

export function analyticsReadings(
  range: DateRange,
  connections: readonly AnalyticsConnection[],
  points: readonly AnalyticsPoint[],
): readonly FlowReading[] {
  return ANALYTICS_PROVIDERS.flatMap((provider) => {
    const tracked = providerCoverage(provider, connections);
    const covered = clipRange(range, tracked);
    const metrics = flowMetricsOf(provider);
    const totals: SourceTotal[] = [];
    if (covered !== null) {
      for (const point of points) {
        const metric = metrics.find((key) => key === point.metric);
        if (metric === undefined || point.date < covered.from || point.date > covered.to) continue;
        totals.push({ metric, currency: point.currency, value: point.value });
      }
    }
    return flowReadings(range, metrics, tracked, totals);
  });
}

// ---- engines that record as things happen (pipeline, booking, content) -------------------------

/**
 * Counts from an engine whose records are made as things happen. It knows nothing before its
 * first record (`trackedFrom`), and covers every day since then through `today`.
 */
export interface EngineActivity {
  readonly trackedFrom: LocalDate | null;
  readonly totals: readonly SourceTotal[];
}

export function engineReadings(
  source: 'pipeline' | 'booking' | 'content',
  range: DateRange,
  today: LocalDate,
  activity: EngineActivity,
): readonly FlowReading[] {
  const tracked =
    activity.trackedFrom === null || activity.trackedFrom > today
      ? null
      : { from: activity.trackedFrom, to: today };
  return flowReadings(range, flowMetricsOf(source), tracked, activity.totals);
}

// ---- Local Search ----------------------------------------------------------------------------

/**
 * Imported Google reviews: complete from the oldest review date to the last import, since a
 * review written after the last import is not in the system yet.
 */
export interface ReviewActivity {
  readonly firstReviewedOn: LocalDate | null;
  readonly lastImportedOn: LocalDate | null;
  /** Reviews whose review date falls in the range. */
  readonly reviewsInRange: number;
}

/** The brand's rating across its listings: the newest snapshot of each listing, combined. */
export interface RatingReading {
  /** Review-weighted average × 100 (4.7★ = 470). */
  readonly ratingX100: number;
  readonly reviewCount: number;
  /** The oldest of the snapshots used: the reading is as of this day at the latest. */
  readonly observedOn: LocalDate;
}

export function localSearchReadings(
  range: DateRange,
  reviews: ReviewActivity,
  rating: RatingReading | null,
): { readonly flows: readonly FlowReading[]; readonly levels: readonly LevelReading[] } {
  const tracked =
    reviews.firstReviewedOn === null || reviews.lastImportedOn === null
      ? null
      : { from: reviews.firstReviewedOn, to: reviews.lastImportedOn };
  const level = (value: number): LevelValue | null =>
    rating === null ? null : { value, observedOn: rating.observedOn };
  return {
    flows: flowReadings(range, ['new_reviews'], tracked, [
      { metric: 'new_reviews', currency: null, value: reviews.reviewsInRange },
    ]),
    levels: [
      { metric: 'gbp_rating', reading: level(rating?.ratingX100 ?? 0) },
      { metric: 'gbp_reviews', reading: level(rating?.reviewCount ?? 0) },
    ],
  };
}

// ---- counts people record --------------------------------------------------------------------

export interface LevelObservation {
  readonly metric: MetricKey;
  readonly observedOn: LocalDate;
  readonly value: number;
}

/**
 * Manual readings: flows from observations that fit inside the range, levels from the newest
 * observation in the level window of `levelDate` (MAX_LEVEL_AGE_DAYS).
 */
export function manualReadings(
  range: DateRange,
  levelDate: LocalDate,
  flows: readonly FlowObservation[],
  levels: readonly LevelObservation[],
): { readonly flows: readonly FlowReading[]; readonly levels: readonly LevelReading[] } {
  const levelMetrics = metricsOf('manual').filter((key) => METRICS[key].kind === 'level');
  const window = levelWindow(levelDate);
  return {
    flows: observedFlowReadings(range, flowMetricsOf('manual'), flows),
    levels: levelMetrics.map((metric) => {
      let newest: LevelObservation | undefined;
      for (const observation of levels) {
        if (observation.metric !== metric) continue;
        if (observation.observedOn < window.from || observation.observedOn > window.to) continue;
        if (newest === undefined || observation.observedOn > newest.observedOn)
          newest = observation;
      }
      return {
        metric,
        reading:
          newest === undefined ? null : { value: newest.value, observedOn: newest.observedOn },
      };
    }),
  };
}

/** A listing's newest rating snapshot in the window. */
export interface ListingSnapshot {
  readonly capturedOn: LocalDate;
  readonly ratingX100: number;
  readonly reviewCount: number;
}

/**
 * The brand's rating across its listings: review-weighted, rounded to stars × 100, with the total
 * review count, as of the oldest snapshot used. Null without a snapshot.
 */
export function combineRatings(snapshots: readonly ListingSnapshot[]): RatingReading | null {
  const [first] = snapshots;
  if (first === undefined) return null;
  let reviews = 0;
  let weighted = 0;
  let observedOn = first.capturedOn;
  for (const snapshot of snapshots) {
    reviews += snapshot.reviewCount;
    weighted += snapshot.ratingX100 * snapshot.reviewCount;
    observedOn = minDate(observedOn, snapshot.capturedOn);
  }
  return { ratingX100: Math.round(weighted / reviews), reviewCount: reviews, observedOn };
}
