import type { ContentItem } from '../domain/content-item.js';
import { mediaUse, type MediaAsset, type MediaUse } from '../domain/media.js';
import type { MediaMimeType } from '../domain/media-probe.js';
import type { ArchiveEntry } from './media-ports.js';

const EXTENSIONS: Readonly<Record<MediaMimeType, string>> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
};

/** What a person pastes with the post: the words, then the hashtags. */
export function captionText(item: Pick<ContentItem, 'body' | 'hashtags'>): string {
  const tags = item.hashtags.map((tag) => `#${tag}`).join(' ');
  return [item.body, tags].filter((part) => part !== '').join('\n\n');
}

/**
 * The files of an item under names that say what each is for (`clip-1.mp4`, `feed-2.jpg`,
 * `story-3.jpg`), in the item's order, and the caption as text.
 */
export function archiveEntries(
  item: Pick<ContentItem, 'body' | 'hashtags'>,
  assets: readonly MediaAsset[],
  open: (asset: MediaAsset) => Promise<AsyncIterable<Uint8Array>>,
): ArchiveEntry[] {
  const seen: Record<MediaUse, number> = { clip: 0, feed: 0, story: 0 };
  const files = assets.map((asset): ArchiveEntry => {
    const use = mediaUse(asset);
    seen[use] += 1;
    return {
      name: `${use}-${String(seen[use])}.${EXTENSIONS[asset.mimeType]}`,
      byteSize: asset.byteSize,
      open: () => open(asset),
    };
  });
  const caption = captionText(item);
  if (caption === '') return files;
  const bytes = new TextEncoder().encode(caption);
  return [
    ...files,
    {
      name: 'caption.txt',
      byteSize: bytes.length,
      // eslint-disable-next-line @typescript-eslint/require-await -- the bytes are already here
      open: async () =>
        (async function* () {
          await Promise.resolve();
          yield bytes;
        })(),
    },
  ];
}
