import type { AppError, Result } from '@agency-os/kernel';
import { describe, expect, it } from 'vitest';
import {
  MAX_REVIEW_COUNT,
  MAX_SNAPSHOT_AGE_DAYS,
  RATING_SOURCES,
  ratingX100,
  RECORDABLE_RATING_SOURCES,
  validateRatingSnapshot,
} from './rating.js';

/** The refusal message of a result, or undefined when it succeeded. */
const messageOf = (result: Result<unknown, AppError>): string | undefined =>
  result.ok ? undefined : result.error.message;

const NOW = new Date('2026-12-04T03:00:00.000Z');

describe('ratingX100', () => {
  it.each([
    [1, 100],
    [4.7, 470],
    [4.75, 475],
    [5, 500],
    [3.3, 330],
  ])('stores %d stars as %i', (rating, scaled) => {
    expect(ratingX100(rating)).toBe(scaled);
  });

  it.each([0.99, 5.01, 4.755, Number.NaN, Number.POSITIVE_INFINITY, 0])('refuses %d', (rating) => {
    expect(ratingX100(rating)).toBeUndefined();
  });
});

describe('validateRatingSnapshot', () => {
  it('lists the sources, of which people record manual and csv', () => {
    expect(RATING_SOURCES).toEqual(['manual', 'csv', 'gbp_api']);
    expect(RECORDABLE_RATING_SOURCES).toEqual(['manual', 'csv']);
  });

  it('accepts what someone saw on Google, manual by default', () => {
    expect(
      validateRatingSnapshot({ capturedOn: '2026-12-04', rating: 4.8, reviewCount: 37 }, NOW),
    ).toEqual({
      ok: true,
      value: { capturedOn: '2026-12-04', ratingX100: 480, reviewCount: 37, source: 'manual' },
    });
    expect(
      validateRatingSnapshot(
        { capturedOn: '2026-12-01', rating: 1, reviewCount: MAX_REVIEW_COUNT, source: 'csv' },
        NOW,
      ),
    ).toMatchObject({ ok: true, value: { source: 'csv', reviewCount: MAX_REVIEW_COUNT } });
  });

  it('refuses future and too-old dates', () => {
    expect(
      validateRatingSnapshot({ capturedOn: '2026-12-05', rating: 4, reviewCount: 1 }, NOW),
    ).toMatchObject({ ok: false, error: { details: { field: 'capturedOn' } } });
    const old = new Date(NOW.getTime() - (MAX_SNAPSHOT_AGE_DAYS + 1) * 86_400_000)
      .toISOString()
      .slice(0, 10);
    expect(
      validateRatingSnapshot({ capturedOn: old, rating: 4, reviewCount: 1 }, NOW),
    ).toMatchObject({
      ok: false,
    });
  });

  it('refuses a rating that Google cannot show', () => {
    const result = validateRatingSnapshot(
      { capturedOn: '2026-12-04', rating: 6, reviewCount: 1 },
      NOW,
    );
    expect(result).toMatchObject({ ok: false, error: { details: { field: 'rating' } } });
    expect(messageOf(result)).toBe(
      'Invalid rating snapshot: rating must be 1.0–5.0 with at most two decimals',
    );
  });

  it.each([0, -1, 1.5, MAX_REVIEW_COUNT + 1, Number.NaN])('refuses %d reviews', (reviewCount) => {
    const result = validateRatingSnapshot(
      { capturedOn: '2026-12-04', rating: 4, reviewCount },
      NOW,
    );
    expect(result).toMatchObject({ ok: false, error: { details: { field: 'reviewCount' } } });
    expect(messageOf(result)).toBe(
      'Invalid rating snapshot: reviewCount must be a whole number of reviews, at least 1',
    );
  });

  it('refuses the API source and unknown ones', () => {
    for (const source of ['gbp_api', 'scrape']) {
      const result = validateRatingSnapshot(
        { capturedOn: '2026-12-04', rating: 4, reviewCount: 1, source },
        NOW,
      );
      expect(result).toMatchObject({ ok: false, error: { details: { field: 'source' } } });
      expect(messageOf(result)).toBe('Invalid rating snapshot: source must be manual or csv');
    }
  });
});
