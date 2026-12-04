import { err, ok, type AppError, type Result } from '@agency-os/kernel';
import type { ActorRef, BrandId, LocationId, RatingSnapshotId } from './ids.js';
import { invalid, oneOf, pastDate } from './validation.js';

/**
 * A listing's average rating and review count on one day (ADR 0050, KPI of ACTION_PLAN §8.6):
 * aggregates only, never review text (ADR 0035 row 8). Stored as an integer (4.7★ = 470).
 */

export const RATING_SOURCES = ['manual', 'csv', 'gbp_api'] as const;
export type RatingSource = (typeof RATING_SOURCES)[number];
/** Sources a person or the chat may record; `gbp_api` is the connector's once it has access. */
export const RECORDABLE_RATING_SOURCES = ['manual', 'csv'] as const;

export const MAX_REVIEW_COUNT = 10_000_000;
/** A snapshot records what someone saw recently; older history is not backfilled by hand. */
export const MAX_SNAPSHOT_AGE_DAYS = 400;

export interface RatingSnapshot {
  readonly id: RatingSnapshotId;
  readonly brandId: BrandId;
  readonly locationId: LocationId;
  readonly capturedOn: string;
  readonly ratingX100: number;
  readonly reviewCount: number;
  readonly source: RatingSource;
  readonly recordedBy: ActorRef;
  readonly createdAt: Date;
}

export interface RatingSnapshotInput {
  readonly capturedOn: string;
  /** As Google shows it: 1.0–5.0, at most two decimals. */
  readonly rating: number;
  readonly reviewCount: number;
  readonly source?: string | undefined;
}

export type RatingSnapshotFields = Pick<
  RatingSnapshot,
  'capturedOn' | 'ratingX100' | 'reviewCount' | 'source'
>;

const ENTITY = 'rating snapshot';

/** The rating × 100 as an integer, or undefined when it is not 1.00–5.00 with two decimals at most. */
export function ratingX100(rating: number): number | undefined {
  if (!Number.isFinite(rating)) return undefined;
  const scaled = Math.round(rating * 100);
  if (Math.abs(rating * 100 - scaled) > 1e-6) return undefined;
  return scaled >= 100 && scaled <= 500 ? scaled : undefined;
}

export function validateRatingSnapshot(
  input: RatingSnapshotInput,
  now: Date,
): Result<RatingSnapshotFields, AppError> {
  const capturedOn = pastDate(ENTITY, 'capturedOn', input.capturedOn, now, MAX_SNAPSHOT_AGE_DAYS);
  if (!capturedOn.ok) return capturedOn;
  const scaled = ratingX100(input.rating);
  if (scaled === undefined) {
    return err(invalid(ENTITY, 'rating', 'rating must be 1.0–5.0 with at most two decimals'));
  }
  if (
    !Number.isSafeInteger(input.reviewCount) ||
    input.reviewCount < 1 ||
    input.reviewCount > MAX_REVIEW_COUNT
  ) {
    return err(
      invalid(ENTITY, 'reviewCount', 'reviewCount must be a whole number of reviews, at least 1'),
    );
  }
  const source = input.source ?? 'manual';
  if (!oneOf(RECORDABLE_RATING_SOURCES, source)) {
    return err(invalid(ENTITY, 'source', 'source must be manual or csv'));
  }
  return ok({
    capturedOn: capturedOn.value,
    ratingX100: scaled,
    reviewCount: input.reviewCount,
    source,
  });
}
