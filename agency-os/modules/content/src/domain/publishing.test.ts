import type { TenantId, UserId } from '@agency-os/kernel';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { BrandId, ContentItemId } from './content-item.js';
import type { MediaAsset, MediaAssetId } from './media.js';
import {
  composePost,
  isAccountFailure,
  planPost,
  postText,
  retryDelayMs,
  settleOnMove,
  type ChannelAccountId,
  type Publication,
  type PublicationId,
} from './publishing.js';

const AT = new Date('2026-12-17T03:00:00Z');
const image = (over: Partial<MediaAsset> = {}): MediaAsset => ({
  id: 'a' as MediaAssetId,
  tenantId: 't' as TenantId,
  brandId: 'b' as BrandId,
  kind: 'image',
  mimeType: 'image/jpeg',
  width: 1080,
  height: 1350,
  durationMs: null,
  hasSound: null,
  byteSize: 500_000,
  sha256: 'a'.repeat(64),
  source: 'upload',
  origin: 'real',
  altText: null,
  rightsNote: null,
  createdBy: { type: 'user', id: 'u' },
  createdAt: AT,
  ...over,
});
const video = (over: Partial<MediaAsset> = {}) =>
  image({
    kind: 'video',
    mimeType: 'video/mp4',
    width: 1080,
    height: 1920,
    durationMs: 20_000,
    ...over,
  });
const post = (over: Partial<Parameters<typeof planPost>[0]> = {}) => ({
  status: 'scheduled' as const,
  format: 'caption' as const,
  channel: 'facebook' as const,
  body: 'ดูงานจริงก่อนตัดสินใจ',
  hashtags: ['หลังคา'],
  decision: {
    outcome: 'approved' as const,
    side: 'team' as const,
    by: 'u' as UserId,
    at: AT,
    comment: null,
  },
  ...over,
});
const problem = (item: Parameters<typeof planPost>[0], ...assets: MediaAsset[]) => {
  const plan = planPost(item, assets);
  return plan.ok ? plan.value.kind : plan.error;
};

describe('postText', () => {
  it('sends the approved words without Markdown marks, then the hashtags', () => {
    const body = '# หัวข้อ\n\nข้อ **สำคัญ** และ __เน้น__\n- หนึ่ง\n* สอง\n[ดูงาน](https://a.co/x)';
    expect(postText({ body, hashtags: ['a', 'b'] })).toBe(
      'หัวข้อ\n\nข้อ สำคัญ และ เน้น\n• หนึ่ง\n• สอง\nดูงาน https://a.co/x\n\n#a #b',
    );
  });

  it('leaves plain words, stars and underscores of their own alone', () => {
    for (const body of ['3 * 4 * 5', 'ไฟล์ my_file_name', '** ไม่ใช่ตัวหนา **', 'ราคา 1,500 บาท']) {
      expect(postText({ body, hashtags: [] })).toBe(body);
    }
  });

  it('never makes the words longer than the body, the tags and the bullets', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 300 }), (body) => {
        expect(postText({ body, hashtags: [] }).length).toBeLessThanOrEqual(body.length + 300);
      }),
    );
  });
});

describe('planPost', () => {
  it('plans words, photos and reels', () => {
    expect(problem(post())).toBe('text');
    expect(problem(post(), image(), image())).toBe('photos');
    expect(problem(post(), video())).toBe('reel');
    const instagram = post({ channel: 'instagram' });
    expect(problem(instagram, image())).toBe('photos');
    expect(problem(instagram, video({ width: 1920, height: 1080 }))).toBe('reel');
  });

  it('posts nothing a person has not approved and scheduled', () => {
    expect(problem(post({ decision: null }))).toBe('not_approved');
    for (const status of ['draft', 'in_review', 'approved', 'published', 'archived'] as const) {
      expect(problem(post({ status }))).toBe('not_approved');
    }
    const refused = {
      outcome: 'changes_requested' as const,
      side: 'team' as const,
      by: 'u' as UserId,
      at: AT,
      comment: 'x',
    };
    expect(problem(post({ decision: refused }))).toBe('not_approved');
  });

  it('leaves what it cannot post right to a person', () => {
    const instagram = post({ channel: 'instagram' });
    expect(problem(post({ channel: 'tiktok' }))).toBe('channel_not_supported');
    expect(problem(post({ format: 'reel_script' }), video())).toBe('format_not_supported');
    expect(problem(post({ body: ' ' }))).toBe('empty_post');
    expect(problem(instagram)).toBe('needs_media');
    expect(problem(post({ channel: 'instagram', body: 'ก'.repeat(2_200) }), image())).toBe(
      'text_too_long',
    );
    expect(problem(post(), image({ byteSize: 4 * 1_048_576 + 1 }))).toBe('image_too_large');
    expect(problem(instagram, image({ width: 1080, height: 1920 }))).toBe('image_shape');
    expect(problem(instagram, image({ width: 2000, height: 1000 }))).toBe('image_shape');
    expect(problem(post(), video({ durationMs: 91_000 }))).toBe('video_length');
    expect(problem(instagram, video({ durationMs: 2_000 }))).toBe('video_length');
    expect(problem(instagram, video({ durationMs: null }))).toBe('video_length');
    expect(problem(post(), video({ width: 1080, height: 1080 }))).toBe('video_shape');
    expect(problem(post(), video(), image())).toBe('images_or_one_video');
    expect(problem(post(), image(), video())).toBe('images_or_one_video');
  });

  it('carries the AI label where the channel takes one, and stops where it does not', () => {
    const ai = { origin: 'ai_generated' as const };
    const reel = composePost(post(), [video(ai)]);
    expect(reel.ok && reel.value.aiGenerated).toBe(true);
    const photo = composePost(post({ channel: 'instagram' }), [image(), image(ai)]);
    expect(photo.ok && photo.value.aiGenerated).toBe(true);
    expect(problem(post(), image(ai))).toBe('ai_label_by_hand');
  });
});

describe('settleOnMove', () => {
  const open = (over: Partial<Publication>): Publication => ({
    id: 'p' as PublicationId,
    tenantId: 't' as TenantId,
    brandId: 'b' as BrandId,
    itemId: 'i' as ContentItemId,
    accountId: 'c' as ChannelAccountId,
    plannedAt: AT,
    status: 'preparing',
    prepared: null,
    attempts: 0,
    retryAt: null,
    sentAt: null,
    externalId: null,
    liveUrl: null,
    error: null,
    ...over,
  });
  const move = (publication: Publication, action: string, liveUrl: string | null = null) => {
    const settled = settleOnMove(publication, { action, liveUrl });
    return settled.ok ? settled.value.status : settled.error.details?.['reason'];
  };

  it('calls back a post nobody has seen', () => {
    for (const action of ['unschedule', 'schedule', 'revise', 'archive', 'publish']) {
      expect(move(open({}), action)).toBe('cancelled');
    }
  });

  it('lets nobody move an item while the platform is asked to publish it', () => {
    for (const action of ['unschedule', 'publish']) {
      expect(move(open({ status: 'sending', sentAt: AT }), action)).toBe('posting_now');
    }
  });

  it('settles an unknown outcome only with the link of the post', () => {
    const unknown = open({ status: 'needs_check', sentAt: AT, error: 'unknown_outcome' });
    expect(move(unknown, 'schedule')).toBe('post_needs_check');
    expect(settleOnMove(unknown, { action: 'publish', liveUrl: 'https://fb.com/1' })).toMatchObject(
      { ok: true, value: { status: 'published', liveUrl: 'https://fb.com/1', error: null } },
    );
  });
});

it('waits longer after each failure, an hour at most', () => {
  expect([1, 2, 3, 4, 5, 50].map((n) => retryDelayMs(n) / 60_000)).toEqual([5, 10, 20, 40, 60, 60]);
});

it('knows which failures concern the whole account', () => {
  expect(isAccountFailure('token_refused')).toBe(true);
  expect(isAccountFailure('rejected')).toBe(false);
});
