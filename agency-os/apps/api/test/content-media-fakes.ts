import { ok, type AppError } from '@agency-os/kernel';
import type { ContentMediaPort, MediaAssetDto, MediaReviewStateDto } from '../src/ports.js';

export const ASSET_1 = '00000000-0000-7000-8000-0000000000e1';
export const ASSET_2 = '00000000-0000-7000-8000-0000000000e2';
/** The one upload ticket the fake takes. */
export const TICKET = 'A'.repeat(140);
export const ASSET_BYTES = Buffer.from('0123456789');

export const mediaAssetDto = (overrides: Partial<MediaAssetDto> = {}): MediaAssetDto => ({
  id: ASSET_1,
  brandId: '00000000-0000-7000-8000-0000000000b1',
  kind: 'video',
  use: 'clip',
  mimeType: 'video/mp4',
  byteSize: ASSET_BYTES.length,
  width: 1080,
  height: 1920,
  durationMs: 15_000,
  source: 'upload',
  origin: 'real',
  altText: 'ช่างติดตั้งหลังคา',
  createdBy: { type: 'user', id: '00000000-0000-7000-8000-0000000000a1' },
  createdAt: '2026-12-17T03:00:00.000Z',
  ...overrides,
});

export const reviewState: MediaReviewStateDto = {
  status: 'needs_work',
  hasSound: true,
  latest: {
    id: '00000000-0000-7000-8000-0000000000f1',
    assetIds: [ASSET_1],
    reviewer: 'person',
    sound: 'bad',
    passed: false,
    fixes: ['เปลี่ยนเพลง'],
    createdAt: '2026-12-17T03:00:00.000Z',
  },
};

async function* bytesOf(bytes: Buffer): AsyncGenerator<Uint8Array> {
  yield await Promise.resolve(bytes);
}

/** A scripted media library that records its calls; `next` fails the next call once. */
export function fakeContentMedia() {
  const port = {
    calls: [] as { method: keyof ContentMediaPort; args: unknown[] }[],
    uploaded: undefined as Buffer | undefined,
    next: undefined as { ok: false; error: AppError } | undefined,
  };
  const answer = <T>(method: keyof ContentMediaPort, args: unknown[], value: T) => {
    port.calls.push({ method, args });
    const failure = port.next;
    port.next = undefined;
    return Promise.resolve(failure ?? ok(value));
  };
  const methods: ContentMediaPort = {
    listAssets: (...args) =>
      answer('listAssets', args, { items: [mediaAssetDto()], nextBefore: ASSET_1 }),
    addAsset: async (scope, brandId, { origin, body }) => {
      const parts: Uint8Array[] = [];
      for await (const part of body) parts.push(part);
      port.uploaded = Buffer.concat(parts);
      return answer('addAsset', [scope, brandId, { origin }], mediaAssetDto());
    },
    importAsset: (...args) => answer('importAsset', args, mediaAssetDto({ source: 'canva' })),
    getAsset: (...args) => answer('getAsset', args, mediaAssetDto()),
    describeAsset: (...args) => answer('describeAsset', args, mediaAssetDto()),
    openAsset: (...args) => {
      const range = args[3];
      const part = range ? ASSET_BYTES.subarray(range.start, range.end + 1) : ASSET_BYTES;
      return answer('openAsset', args, bytesOf(part));
    },
    itemMedia: (...args) => answer('itemMedia', args, [mediaAssetDto()]),
    setItemMedia: (...args) => answer('setItemMedia', args, [mediaAssetDto()]),
    openArchive: (...args) =>
      answer('openArchive', args, {
        title: 'เล็บเจล',
        byteSize: ASSET_BYTES.length,
        body: bytesOf(ASSET_BYTES),
      }),
    createUpload: (...args) =>
      answer('createUpload', args, {
        uploadUrl: `https://api.example.com/v1/public/media/uploads/${TICKET}`,
        expiresAt: '2026-12-17T03:15:00.000Z',
      }),
    acceptUpload: async (ticket, body) => {
      const parts: Uint8Array[] = [];
      for await (const part of body) parts.push(part);
      port.uploaded = Buffer.concat(parts);
      const stored = await answer('acceptUpload', [ticket], mediaAssetDto());
      return ticket === TICKET ? stored : undefined;
    },
    itemReview: (...args) => answer('itemReview', args, reviewState),
    recordReview: (...args) => answer('recordReview', args, reviewState),
  };
  return Object.assign(port, methods);
}
