import type { AppError, Result } from '@agency-os/kernel';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ContentItemId, BrandId } from './content-item.js';
import type { MediaAsset, MediaAssetId } from './media.js';
import {
  checkMediaReviewed,
  createMediaReview,
  hasSound,
  MEDIA_CRITERIA,
  MEDIA_SOUNDS,
  mediaReviewStatus,
  needsMediaReview,
  STILL_CRITERIA,
  type MediaReviewId,
  type MediaReviewInput,
  type MediaScores,
  type ReviewVerdict,
} from './media-review.js';

type File = Pick<MediaAsset, 'id' | 'kind' | 'origin' | 'hasSound'>;
const file = (id: string, change: Partial<File> = {}): File => ({
  id: id as MediaAssetId,
  kind: 'image',
  origin: 'design',
  hasSound: null,
  ...change,
});
const clip = (sound: boolean | null = true) => file('clip', { kind: 'video', hasSound: sound });
const PHOTO = file('photo', { origin: 'real' });
const SLIDE = file('slide');

const scores = (change: MediaScores = {}): MediaScores => ({
  ...Object.fromEntries(MEDIA_CRITERIA.map((criterion) => [criterion, 4])),
  ...change,
});
const look = (change: Partial<MediaReviewInput> = {}): MediaReviewInput => ({
  reviewer: 'agent',
  scores: scores(),
  sound: 'none',
  fixes: [],
  ...change,
});
const CONTEXT = {
  id: 'review' as MediaReviewId,
  tenantId: 'tenant' as never,
  brandId: 'brand' as BrandId,
  itemId: 'item' as ContentItemId,
  createdBy: { type: 'user', id: 'user' },
  createdAt: new Date('2026-12-17T03:00:00Z'),
} as const;
const review = (files: readonly File[], input: MediaReviewInput) =>
  createMediaReview(files, input, CONTEXT);
const field = (result: Result<unknown, AppError>) =>
  result.ok ? 'ok' : (result.error.details?.['field'] ?? result.error.details?.['reason']);

describe('needsMediaReview', () => {
  it('lets real photos through and looks at everything made or moving', () => {
    expect(needsMediaReview([])).toBe(false);
    expect(needsMediaReview([PHOTO])).toBe(false);
    expect(needsMediaReview([PHOTO, SLIDE])).toBe(true);
    expect(needsMediaReview([file('ai', { origin: 'ai_generated' })])).toBe(true);
    expect(needsMediaReview([file('real', { origin: 'real', kind: 'video' })])).toBe(true);
  });

  it('treats a track nobody recorded as sound', () => {
    expect([clip(true), clip(null), clip(false), SLIDE].map((one) => hasSound([one]))).toEqual([
      true,
      true,
      false,
      false,
    ]);
  });
});

describe('createMediaReview', () => {
  it('passes clean work and remembers the exact files', () => {
    const made = review([SLIDE, PHOTO], look({ note: '  ' }));
    expect(made).toMatchObject({
      ok: true,
      value: { passed: true, assetIds: ['slide', 'photo'], note: null },
    });
    // Pacing belongs to video, so a still is not kept with one.
    expect(made.ok && Object.keys(made.value.scores ?? {})).toEqual([...STILL_CRITERIA]);
  });

  it('fails the whole piece on one weak part, one fix, or music that is off', () => {
    const passed = (files: File[], input: MediaReviewInput) => {
      const made = review(files, input);
      return made.ok && made.value.passed;
    };
    for (const criterion of STILL_CRITERIA) {
      expect(passed([SLIDE], look({ scores: scores({ [criterion]: 3 }) }))).toBe(false);
    }
    expect(passed([SLIDE], look({ fixes: ['วรรณยุกต์หาย'] }))).toBe(false);
    expect(passed([SLIDE], look({ fixes: ['  '] }))).toBe(true);
    const sounds = MEDIA_SOUNDS.filter((sound) => sound !== 'none');
    expect(sounds.map((sound) => passed([clip()], look({ sound })))).toEqual([true, false, false]);
    expect(passed([clip()], { reviewer: 'person', sound: 'bad', fixes: [] })).toBe(false);
    expect(passed([clip()], { reviewer: 'person', sound: 'good', fixes: [] })).toBe(true);
  });

  it.each([
    ['no files', [], look(), 'no_media'],
    ['sound denied', [clip()], look(), 'sound'],
    ['sound invented', [SLIDE], look({ sound: 'good' }), 'sound'],
    [
      'no pacing',
      [clip(false)],
      look({ scores: { ...scores(), pacing: undefined } }),
      'scores.pacing',
    ],
    ['score too high', [SLIDE], look({ scores: scores({ idea: 6 }) }), 'scores.idea'],
    ['score too low', [SLIDE], look({ scores: scores({ idea: 0 }) }), 'scores.idea'],
    ['half a point', [SLIDE], look({ scores: scores({ idea: 4.5 }) }), 'scores.idea'],
    ['too many fixes', [SLIDE], look({ fixes: Array<string>(11).fill('x') }), 'fixes'],
    ['a long fix', [SLIDE], look({ fixes: ['x'.repeat(301)] }), 'fixes'],
    ['a long note', [SLIDE], look({ note: 'x'.repeat(2_001) }), 'note'],
  ])('refuses %s', (_name, files, input, expected) => {
    expect(field(review(files, input))).toBe(expected);
  });

  it('never passes a clip with sound that nobody called good', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...MEDIA_SOUNDS),
        fc.constantFrom('agent', 'person'),
        fc.integer({ min: 1, max: 5 }),
        (sound, reviewer, idea) => {
          const made = review([clip(null)], look({ sound, reviewer, scores: scores({ idea }) }));
          expect(made.ok && made.value.passed && sound !== 'good').toBe(false);
        },
      ),
    );
  });
});

describe('mediaReviewStatus', () => {
  const verdict = (assetIds: string[], passed: boolean, over: Partial<ReviewVerdict> = {}) => ({
    assetIds: assetIds as MediaAssetId[],
    passed,
    scores: scores(),
    sound: 'none' as const,
    fixes: [],
    ...over,
  });

  it('counts a review only for the same files in the same order', () => {
    const latest = verdict(['slide', 'photo'], true);
    expect(mediaReviewStatus([PHOTO], undefined)).toBe('not_needed');
    expect(mediaReviewStatus([SLIDE, PHOTO], undefined)).toBe('missing');
    expect(mediaReviewStatus([SLIDE, PHOTO], latest)).toBe('passed');
    expect(mediaReviewStatus([PHOTO, SLIDE], latest)).toBe('outdated');
    expect(mediaReviewStatus([SLIDE], latest)).toBe('outdated');
    const failed = { ...latest, passed: false };
    expect(mediaReviewStatus([SLIDE, PHOTO], failed)).toBe('needs_work');
  });

  it('opens the gate for passed or plain work only', () => {
    const latest = verdict(['slide'], false);
    expect(checkMediaReviewed([PHOTO], undefined).ok).toBe(true);
    expect(checkMediaReviewed([SLIDE], { ...latest, passed: true }).ok).toBe(true);
    expect(field(checkMediaReviewed([SLIDE], latest))).toBe('media_needs_work');
    expect(field(checkMediaReviewed([SLIDE], undefined))).toBe('media_not_reviewed');
    expect(field(checkMediaReviewed([PHOTO, SLIDE], latest))).toBe('media_not_reviewed');
  });

  it('lets a clip wait for an ear only when the eye has nothing left to say', () => {
    const file = clip();
    const unheard = (over: Partial<ReviewVerdict> = {}) =>
      verdict([file.id], false, { sound: 'not_heard', ...over });
    expect(mediaReviewStatus([file], unheard())).toBe('awaiting_listener');
    expect(checkMediaReviewed([file], unheard()).ok).toBe(true);
    for (const over of [
      { fixes: ['ตัวหนังสือเล็ก'] },
      { scores: scores({ idea: 3 }) },
      { sound: 'bad' as const },
    ]) {
      expect(mediaReviewStatus([file], unheard(over))).toBe('needs_work');
    }
  });
});
