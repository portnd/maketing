import { AppError, err, ok, type Id, type Result, type TenantId } from '@agency-os/kernel';
import { charLength, type Actor, type BrandId, type ContentItemId } from './content-item.js';
import type { MediaAsset, MediaAssetId } from './media.js';

/**
 * The taste and finish review of a post's files (ADR 0054). Whoever made them does not decide
 * whether they are good enough: the reviewer scores what can be seen, only a person can say how
 * it sounds, and the verdict is worked out here, never sent in.
 */

export type MediaReviewId = Id<'MediaReviewId'>;

export const MEDIA_REVIEWERS = ['agent', 'person'] as const;
export type MediaReviewer = (typeof MEDIA_REVIEWERS)[number];

/** Scored 1 to 5 for every file; `pacing` for video only. */
export const STILL_CRITERIA = [
  'idea',
  'composition',
  'typography',
  'colour',
  'finish',
  'brand_fit',
] as const;
export const MEDIA_CRITERIA = [...STILL_CRITERIA, 'pacing'] as const;
export type MediaCriterion = (typeof MEDIA_CRITERIA)[number];
export type MediaScores = Readonly<Partial<Record<MediaCriterion, number | undefined>>>;

/** Every criterion needs at least this: one weak part makes the whole piece look cheap. */
export const PASSING_SCORE = 4;
export const MAX_SCORE = 5;

/**
 * `none`: the files have no sound track. `good` and `bad`: a person listened to the end.
 * `not_heard`: there is sound and nobody has listened; such a review can never pass.
 */
export const MEDIA_SOUNDS = ['none', 'good', 'bad', 'not_heard'] as const;
export type MediaSound = (typeof MEDIA_SOUNDS)[number];

export const MAX_REVIEW_FIXES = 10;
export const MAX_REVIEW_FIX_CHARS = 300;
export const MAX_REVIEW_NOTE_CHARS = 2_000;

export interface MediaReview {
  readonly id: MediaReviewId;
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
  readonly itemId: ContentItemId;
  /** The exact files looked at, in order. */
  readonly assetIds: readonly MediaAssetId[];
  readonly reviewer: MediaReviewer;
  /** Null when a person decided without scoring. */
  readonly scores: MediaScores | null;
  readonly sound: MediaSound;
  readonly passed: boolean;
  /** What must change before it can pass. */
  readonly fixes: readonly string[];
  readonly note: string | null;
  readonly createdBy: Actor;
  readonly createdAt: Date;
}

interface Remarks {
  readonly sound: MediaSound;
  readonly fixes: readonly string[];
  readonly note?: string | null | undefined;
}
export type MediaReviewInput =
  | (Remarks & { readonly reviewer: 'agent'; readonly scores: MediaScores })
  | (Remarks & { readonly reviewer: 'person' });

export const MEDIA_REVIEW_STATUSES = [
  'not_needed',
  'missing',
  'outdated',
  'needs_work',
  'awaiting_listener',
  'passed',
] as const;
export type MediaReviewStatus = (typeof MEDIA_REVIEW_STATUSES)[number];

const invalid = (field: string, message: string): AppError =>
  new AppError('VALIDATION_FAILED', `Invalid media review: ${message}`, { details: { field } });

type Reviewed = Pick<MediaAsset, 'id' | 'kind' | 'origin' | 'hasSound'>;

/**
 * Real photos of the brand's own work go out on the approval alone. Anything designed, generated
 * or moving is looked at first.
 */
export const needsMediaReview = (assets: readonly Reviewed[]): boolean =>
  assets.some((asset) => asset.kind === 'video' || asset.origin !== 'real');

/** A video whose track is unknown counts as having sound, so nothing unheard slips through. */
export const hasSound = (assets: readonly Reviewed[]): boolean =>
  assets.some((asset) => asset.kind === 'video' && asset.hasSound !== false);

const scoresPass = (scores: MediaScores | null): boolean =>
  Object.values(scores ?? {}).every((score) => (score ?? 0) >= PASSING_SCORE);

function checkScores(
  assets: readonly Reviewed[],
  scores: MediaScores,
): Result<MediaScores, AppError> {
  const wanted: readonly MediaCriterion[] = assets.some((asset) => asset.kind === 'video')
    ? MEDIA_CRITERIA
    : STILL_CRITERIA;
  const kept: Partial<Record<MediaCriterion, number>> = {};
  for (const criterion of wanted) {
    const score = scores[criterion];
    if (score === undefined || !Number.isInteger(score) || score < 1 || score > MAX_SCORE) {
      return err(invalid(`scores.${criterion}`, `score ${criterion} from 1 to 5`));
    }
    kept[criterion] = score;
  }
  return ok(kept);
}

/** A review of `assets` as the item holds them now; works out whether they pass. */
export function createMediaReview(
  assets: readonly Reviewed[],
  input: MediaReviewInput,
  context: Pick<MediaReview, 'id' | 'tenantId' | 'brandId' | 'itemId' | 'createdBy' | 'createdAt'>,
): Result<MediaReview, AppError> {
  if (assets.length === 0) {
    return err(
      new AppError('CONFLICT', 'The item has no files to review', {
        details: { reason: 'no_media' },
      }),
    );
  }
  // What the files say wins over what the caller says: a track that exists was heard or it was not.
  const audible = hasSound(assets);
  if (audible && input.sound === 'none') {
    return err(invalid('sound', 'the video has a sound track: say who heard it'));
  }
  if (!audible && input.sound !== 'none') {
    return err(invalid('sound', 'the files have no sound track'));
  }
  const fixes = input.fixes.map((fix) => fix.trim()).filter((fix) => fix !== '');
  if (fixes.length > MAX_REVIEW_FIXES) {
    return err(invalid('fixes', `at most ${String(MAX_REVIEW_FIXES)} fixes`));
  }
  if (fixes.some((fix) => charLength(fix) > MAX_REVIEW_FIX_CHARS)) {
    return err(invalid('fixes', `at most ${String(MAX_REVIEW_FIX_CHARS)} characters each`));
  }
  const note = input.note?.trim() ?? '';
  if (charLength(note) > MAX_REVIEW_NOTE_CHARS) {
    return err(invalid('note', `at most ${String(MAX_REVIEW_NOTE_CHARS)} characters`));
  }
  let scores: MediaScores | null = null;
  if (input.reviewer === 'agent') {
    const checked = checkScores(assets, input.scores);
    if (!checked.ok) return checked;
    scores = checked.value;
  }
  const good = scoresPass(scores);
  const heard = input.sound === 'none' || input.sound === 'good';
  return ok({
    ...context,
    assetIds: assets.map((asset) => asset.id),
    reviewer: input.reviewer,
    scores,
    sound: input.sound,
    passed: good && heard && fixes.length === 0,
    fixes,
    note: note === '' ? null : note,
  });
}

export type ReviewVerdict = Pick<MediaReview, 'assetIds' | 'passed' | 'scores' | 'sound' | 'fixes'>;

/** Everything that can be seen is good; only the sound has not been heard. */
const onlyUnheard = (review: ReviewVerdict): boolean =>
  review.sound === 'not_heard' && review.fixes.length === 0 && scoresPass(review.scores);

/** Where the files stand, given the newest review of the item. */
export function mediaReviewStatus(
  assets: readonly Reviewed[],
  latest: ReviewVerdict | undefined,
): MediaReviewStatus {
  return reviewOf(assets, latest, needsMediaReview(assets));
}

function reviewOf(
  assets: readonly Reviewed[],
  latest: ReviewVerdict | undefined,
  needed: boolean,
): MediaReviewStatus {
  if (!needed) return 'not_needed';
  if (latest === undefined) return 'missing';
  const same =
    latest.assetIds.length === assets.length &&
    latest.assetIds.every((id, index) => id === assets[index]?.id);
  if (!same) return 'outdated';
  if (latest.passed) return 'passed';
  return onlyUnheard(latest) ? 'awaiting_listener' : 'needs_work';
}

/**
 * Whether the item's files may go to the team's review. Files whose sound nobody has heard may:
 * the person who looks at them there has to listen before anyone else sees them (ADR 0055).
 */
export function checkMediaReviewed(
  assets: readonly Reviewed[],
  latest: ReviewVerdict | undefined,
  /** Also files that could go out on the approval alone: what Claude made is always looked at. */
  always = false,
): Result<void, AppError> {
  const status = reviewOf(
    assets,
    latest,
    needsMediaReview(assets) || (always && assets.length > 0),
  );
  if (status === 'not_needed' || status === 'passed' || status === 'awaiting_listener') {
    return ok(undefined);
  }
  return err(
    new AppError('CONFLICT', 'The files have not passed the quality review', {
      details: { reason: status === 'needs_work' ? 'media_needs_work' : 'media_not_reviewed' },
    }),
  );
}
