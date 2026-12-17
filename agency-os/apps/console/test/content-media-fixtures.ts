import type { ContentMediaFile } from '../src/server/api/content-media-client';

export const TENANT = '01938f3e-0000-7000-8000-000000000001';
export const BRAND = '01938f3e-0000-7000-8000-000000000002';
export const ITEM = '01938f3e-0000-7000-8000-000000000003';
export const IMAGE_ID = '01938f3e-0000-7000-8000-0000000000e1';
export const VIDEO_ID = '01938f3e-0000-7000-8000-0000000000e2';

export const imageFile = (overrides: Partial<ContentMediaFile> = {}): ContentMediaFile => ({
  id: IMAGE_ID,
  brandId: BRAND,
  kind: 'image',
  use: 'feed',
  mimeType: 'image/jpeg',
  byteSize: 1_000,
  width: 1080,
  height: 1350,
  source: 'canva',
  origin: 'design',
  altText: 'ราคาหลังคาเมทัลชีท',
  createdBy: { type: 'user', id: 'u' },
  createdAt: '2026-12-17T03:00:00.000Z',
  ...overrides,
});

export const videoFile = (): ContentMediaFile => {
  const { altText: _none, ...rest } = imageFile({
    id: VIDEO_ID,
    kind: 'video',
    use: 'clip',
    mimeType: 'video/mp4',
    width: 1080,
    height: 1920,
    durationMs: 65_400,
    source: 'upload',
    origin: 'ai_generated',
  });
  return rest;
};
