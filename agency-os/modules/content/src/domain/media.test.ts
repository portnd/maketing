import { uuidV7Generator } from '@agency-os/kernel';
import { describe, expect, it } from 'vitest';
import type { ContentChannel, ContentFormat, ContentStatus } from './content-item.js';
import {
  checkItemMedia,
  checkSetHasFiles,
  createMediaAsset,
  importUrl,
  MAX_MEDIA_BYTES,
  mediaUse,
  type MediaAsset,
} from './media.js';
import type { MediaFacts } from './media-probe.js';

const ids = uuidV7Generator;
const IMAGE: MediaFacts = {
  kind: 'image',
  mimeType: 'image/jpeg',
  width: 1080,
  height: 1350,
  durationMs: null,
  hasSound: null,
};
const VIDEO: MediaFacts = {
  kind: 'video',
  mimeType: 'video/mp4',
  width: 1080,
  height: 1920,
  durationMs: 15_000,
  hasSound: true,
};
const context = () => ({
  id: ids.next<'MediaAssetId'>(),
  tenantId: ids.next<'TenantId'>(),
  brandId: ids.next<'BrandId'>(),
  source: 'canva' as const,
  createdBy: { type: 'agent' as const, id: 'chat' },
  createdAt: new Date('2026-12-17T03:00:00Z'),
});
const FILE = { byteSize: 1_000, sha256: 'a'.repeat(64) };

function asset(facts: MediaFacts = IMAGE): MediaAsset {
  const made = createMediaAsset(facts, FILE, { origin: 'design' }, context());
  if (!made.ok) throw made.error;
  return made.value;
}

const reason = (result: ReturnType<typeof checkItemMedia>) =>
  result.ok ? 'ok' : (result.error.details?.['reason'] ?? result.error.details?.['field']);

const check = (
  format: ContentFormat,
  channel: ContentChannel,
  assets: MediaAsset[],
  status: ContentStatus = 'draft',
) => reason(checkItemMedia({ status, format, channel }, assets));

describe('createMediaAsset', () => {
  it('keeps the facts and trims the description; blank notes mean none', () => {
    const made = createMediaAsset(
      IMAGE,
      FILE,
      { origin: 'real', altText: '  หลังคาพียูโฟม  ', rightsNote: ' ' },
      context(),
    );
    expect(made.ok && made.value).toMatchObject({
      width: 1080,
      byteSize: 1_000,
      origin: 'real',
      altText: 'หลังคาพียูโฟม',
      rightsNote: null,
    });
  });

  it.each([
    ['an empty file', IMAGE, { ...FILE, byteSize: 0 }, {}, 'file'],
    ['a heavy image', IMAGE, { ...FILE, byteSize: MAX_MEDIA_BYTES.image + 1 }, {}, 'file'],
    ['a heavy video', VIDEO, { ...FILE, byteSize: MAX_MEDIA_BYTES.video + 1 }, {}, 'file'],
    ['a very wide image', { ...IMAGE, width: 20_001 }, FILE, {}, 'file'],
    ['a very tall image', { ...IMAGE, height: 20_001 }, FILE, {}, 'file'],
    ['a very long video', { ...VIDEO, durationMs: 3_600_001 }, FILE, {}, 'file'],
    ['a long alt text', IMAGE, FILE, { altText: 'x'.repeat(1_001) }, 'altText'],
    ['a long rights note', IMAGE, FILE, { rightsNote: 'x'.repeat(501) }, 'rightsNote'],
  ])('refuses %s', (_name, facts, file, description, field) => {
    const made = createMediaAsset(facts, file, { origin: 'real', ...description }, context());
    expect(made.ok).toBe(false);
    expect(!made.ok && made.error.details).toEqual({ field });
  });

  it('lets a video be heavier than an image', () => {
    const file = { ...FILE, byteSize: MAX_MEDIA_BYTES.image + 1 };
    expect(createMediaAsset(VIDEO, file, { origin: 'real' }, context()).ok).toBe(true);
  });
});

describe('checkItemMedia', () => {
  it('accepts what each format publishes', () => {
    expect(check('carousel', 'instagram', [asset(), asset()])).toBe('ok');
    expect(check('reel_script', 'instagram', [asset(VIDEO)])).toBe('ok');
    expect(check('caption', 'facebook', [asset(), asset()])).toBe('ok');
    expect(check('caption', 'facebook', [asset(VIDEO)])).toBe('ok');
    expect(check('story', 'facebook', [asset(), asset(VIDEO)])).toBe('ok');
    expect(check('blog_post', 'website', [asset()])).toBe('ok');
    expect(check('linkedin_post', 'linkedin', [asset(VIDEO)])).toBe('ok');
    expect(check('gbp_post', 'google_business', [asset()])).toBe('ok');
    // The words come first, so an item may have no file yet.
    expect(check('reel_script', 'instagram', [])).toBe('ok');
  });

  it('refuses what it cannot', () => {
    const video = asset(VIDEO);
    expect(check('carousel', 'facebook', [asset(), video])).toBe('images_only');
    expect(check('reel_script', 'tiktok', [asset()])).toBe('one_video');
    expect(check('reel_script', 'tiktok', [video, asset(VIDEO)])).toBe('one_video');
    expect(check('caption', 'facebook', [asset(), video])).toBe('images_or_one_video');
    expect(check('linkedin_post', 'linkedin', [asset(), video])).toBe('images_or_one_video');
    expect(
      check(
        'story',
        'line',
        [1, 2, 3, 4].map(() => asset()),
      ),
    ).toBe('at_most_three');
    expect(check('blog_post', 'website', [video])).toBe('images_only');
    expect(check('gbp_post', 'google_business', [asset(), asset()])).toBe('one_image');
    expect(
      check(
        'carousel',
        'facebook',
        Array.from({ length: 11 }, () => asset()),
      ),
    ).toBe('assetIds');
    expect(check('caption', 'facebook', [video, video])).toBe('assetIds');
  });

  it('refuses a PNG on Instagram, where the post would fail after the approval', () => {
    const png = asset({ ...IMAGE, mimeType: 'image/png' });
    expect(check('carousel', 'instagram', [asset(), png])).toBe('instagram_needs_jpeg');
    expect(check('carousel', 'facebook', [asset(), png])).toBe('ok');
  });

  it.each([
    'in_review',
    'client_review',
    'approved',
    'scheduled',
    'published',
    'archived',
  ] as const)('keeps the files of an item that is %s', (status) => {
    const result = checkItemMedia({ status, format: 'caption', channel: 'facebook' }, [asset()]);
    expect(!result.ok && result.error.code).toBe('CONFLICT');
  });
});

describe('media sets', () => {
  const many = (length: number) => Array.from({ length }, () => asset());

  it('holds every size of one piece: up to 30 files with at most three clips', () => {
    const clips = [asset(VIDEO), asset(VIDEO), asset(VIDEO)];
    expect(check('media_set', 'multi', [...clips, ...many(27)])).toBe('ok');
    expect(check('media_set', 'multi', many(31))).toBe('assetIds');
    expect(check('media_set', 'multi', [...clips, asset(VIDEO)])).toBe('at_most_three_clips');
    const png = asset({ ...IMAGE, mimeType: 'image/png' });
    expect(check('media_set', 'multi', [png])).toBe('ok');
  });

  it('needs files before a review; other formats may still be words only', () => {
    expect(reason(checkSetHasFiles({ format: 'media_set' }, []))).toBe('set_needs_files');
    expect(reason(checkSetHasFiles({ format: 'media_set' }, [asset()]))).toBe('ok');
    expect(reason(checkSetHasFiles({ format: 'caption' }, []))).toBe('ok');
  });

  it.each([
    ['a video', 'video', 1080, 1920, 'clip'],
    ['a wide video', 'video', 1920, 1080, 'clip'],
    ['9:16', 'image', 1080, 1920, 'story'],
    ['2:3', 'image', 1000, 1500, 'story'],
    ['4:5', 'image', 1080, 1350, 'feed'],
    ['3:4', 'image', 1080, 1440, 'feed'],
    ['a square', 'image', 1080, 1080, 'feed'],
    ['a wide image', 'image', 1200, 630, 'feed'],
  ] as const)('knows what %s is for', (_name, kind, width, height, use) => {
    expect(mediaUse({ kind, width, height })).toBe(use);
  });
});

describe('importUrl', () => {
  it('accepts a Canva export link', () => {
    const link = 'https://export-download.canva.com/abc/1.jpg?X-Amz-Signature=x';
    expect(importUrl(` ${link} `)?.href).toBe(link);
  });

  it.each([
    'not a link',
    'http://export-download.canva.com/1.jpg',
    'https://export-download.canva.com.evil.test/1.jpg',
    'https://export-download.canva.com:8443/1.jpg',
    'https://user@export-download.canva.com/1.jpg',
    'https://:secret@export-download.canva.com/1.jpg',
    'https://www.canva.com/design/1',
    'https://169.254.169.254/latest/meta-data',
    'https://agency-os-api:8080/healthz',
    'file:///etc/passwd',
  ])('refuses %s', (link) => {
    expect(importUrl(link)).toBeUndefined();
  });
});
