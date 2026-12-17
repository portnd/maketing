import { AppError, err, ok, type Id, type Result, type TenantId } from '@agency-os/kernel';
import {
  charLength,
  checkEditable,
  type Actor,
  type BrandId,
  type ContentFormat,
  type ContentItem,
} from './content-item.js';
import type { MediaFacts } from './media-probe.js';

export type MediaAssetId = Id<'MediaAssetId'>;

/** Where the file came from: sent by a person, or a Canva export the chat imported. */
export const MEDIA_SOURCES = ['upload', 'canva'] as const;
export type MediaSource = (typeof MEDIA_SOURCES)[number];

/** What the file shows (D16); `ai_generated` is labelled as such when it is posted. */
export const MEDIA_ORIGINS = ['real', 'design', 'ai_generated'] as const;
export type MediaOrigin = (typeof MEDIA_ORIGINS)[number];

const MEBIBYTE = 1_048_576;

/** Instagram takes images up to 8 MB; the video cap protects the shared disk (ADR 0053). */
export const MAX_MEDIA_BYTES: Readonly<Record<MediaFacts['kind'], number>> = {
  image: 8 * MEBIBYTE,
  video: 200 * MEBIBYTE,
};

/** Files one post carries at most. */
export const MAX_POST_MEDIA = 10;
/** A media set holds clips, feed images and stories together (ADR 0055). */
export const MAX_SET_MEDIA = 30;
export const MAX_SET_CLIPS = 3;
/** Files any item carries at most. */
export const MAX_ITEM_MEDIA = MAX_SET_MEDIA;
export const MAX_ALT_TEXT_CHARS = 1_000;
export const MAX_RIGHTS_NOTE_CHARS = 500;
export const MAX_MEDIA_PIXELS = 20_000;
export const MAX_VIDEO_MS = 3_600_000;

/** Canva's export links; nothing else is ever fetched (ADR 0053 §3). */
export const IMPORT_HOSTS = ['export-download.canva.com'] as const;

export interface MediaAsset extends MediaFacts {
  readonly id: MediaAssetId;
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
  readonly byteSize: number;
  readonly sha256: string;
  readonly source: MediaSource;
  readonly origin: MediaOrigin;
  readonly altText: string | null;
  readonly rightsNote: string | null;
  readonly createdBy: Actor;
  readonly createdAt: Date;
}

export interface MediaDescription {
  readonly origin: MediaOrigin;
  readonly altText?: string | null | undefined;
  readonly rightsNote?: string | null | undefined;
}

/** A change of description; undefined leaves a field as it is, null clears a text. */
export type MediaDescriptionChange = {
  readonly [Field in keyof MediaDescription]?: MediaDescription[Field] | undefined;
};

const invalid = (field: string, message: string): AppError =>
  new AppError('VALIDATION_FAILED', `Invalid media: ${message}`, { details: { field } });

const conflict = (reason: string, message: string): AppError =>
  new AppError('CONFLICT', message, { details: { reason } });

function optionalText(
  value: string | null | undefined,
  max: number,
  field: string,
): Result<string | null, AppError> {
  const text = value?.trim() ?? '';
  if (charLength(text) > max) return err(invalid(field, `at most ${String(max)} characters`));
  return ok(text === '' ? null : text);
}

/** A stored file's record, from what its bytes say and how a person or the chat described it. */
export function createMediaAsset(
  facts: MediaFacts,
  file: { readonly byteSize: number; readonly sha256: string },
  description: MediaDescription,
  context: Pick<MediaAsset, 'id' | 'tenantId' | 'brandId' | 'source' | 'createdBy' | 'createdAt'>,
): Result<MediaAsset, AppError> {
  if (file.byteSize < 1 || file.byteSize > MAX_MEDIA_BYTES[facts.kind]) {
    const limit = MAX_MEDIA_BYTES[facts.kind] / MEBIBYTE;
    return err(invalid('file', `the ${facts.kind} is larger than ${String(limit)} MB`));
  }
  if (facts.width > MAX_MEDIA_PIXELS || facts.height > MAX_MEDIA_PIXELS) {
    return err(invalid('file', `at most ${String(MAX_MEDIA_PIXELS)} pixels a side`));
  }
  if (facts.durationMs !== null && facts.durationMs > MAX_VIDEO_MS) {
    return err(invalid('file', 'a video is at most one hour long'));
  }
  const altText = optionalText(description.altText, MAX_ALT_TEXT_CHARS, 'altText');
  if (!altText.ok) return altText;
  const rightsNote = optionalText(description.rightsNote, MAX_RIGHTS_NOTE_CHARS, 'rightsNote');
  if (!rightsNote.ok) return rightsNote;
  return ok({
    ...context,
    ...facts,
    byteSize: file.byteSize,
    sha256: file.sha256,
    origin: description.origin,
    altText: altText.value,
    rightsNote: rightsNote.value,
  });
}

/** Changes how a file is described; its bytes never change. Fields left out stay. */
export function describeMediaAsset(
  asset: MediaAsset,
  change: MediaDescriptionChange,
): Result<MediaAsset, AppError> {
  const altText = optionalText(
    change.altText === undefined ? asset.altText : change.altText,
    MAX_ALT_TEXT_CHARS,
    'altText',
  );
  if (!altText.ok) return altText;
  const rightsNote = optionalText(
    change.rightsNote === undefined ? asset.rightsNote : change.rightsNote,
    MAX_RIGHTS_NOTE_CHARS,
    'rightsNote',
  );
  if (!rightsNote.ok) return rightsNote;
  return ok({
    ...asset,
    origin: change.origin ?? asset.origin,
    altText: altText.value,
    rightsNote: rightsNote.value,
  });
}

type MediaRule = (assets: readonly MediaAsset[]) => string | undefined;

const onlyImages = (assets: readonly MediaAsset[]): boolean =>
  assets.every((asset) => asset.kind === 'image');

const oneVideo: MediaRule = (assets) =>
  assets.length === 1 && assets[0]?.kind === 'video' ? undefined : 'one_video';

/** What files each format takes. An item without files is fine: the words come first. */
const FORMAT_RULES: Readonly<Record<ContentFormat, MediaRule>> = {
  carousel: (assets) => (onlyImages(assets) ? undefined : 'images_only'),
  reel_script: oneVideo,
  caption: (assets) =>
    onlyImages(assets) || assets.length === 1 ? undefined : 'images_or_one_video',
  story: (assets) => (assets.length <= 3 ? undefined : 'at_most_three'),
  blog_post: (assets) => (onlyImages(assets) ? undefined : 'images_only'),
  linkedin_post: (assets) =>
    onlyImages(assets) || assets.length === 1 ? undefined : 'images_or_one_video',
  gbp_post: (assets) => (onlyImages(assets) && assets.length === 1 ? undefined : 'one_image'),
  media_set: (assets) =>
    assets.filter((asset) => asset.kind === 'video').length <= MAX_SET_CLIPS
      ? undefined
      : 'at_most_three_clips',
};

/** What a file of a set is for. */
export const MEDIA_USES = ['clip', 'feed', 'story'] as const;
export type MediaUse = (typeof MEDIA_USES)[number];

/** Halfway between the tallest feed post (4:5) and a full screen (9:16). */
const STORY_RATIO = 1.5;

/** A video is a clip; a tall image fills the screen as a story; any other image is for the feed. */
export function mediaUse(asset: Pick<MediaAsset, 'kind' | 'width' | 'height'>): MediaUse {
  if (asset.kind === 'video') return 'clip';
  return asset.height / asset.width >= STORY_RATIO ? 'story' : 'feed';
}

/** A set without files is an order, not work to approve. */
export function checkSetHasFiles(
  item: Pick<ContentItem, 'format'>,
  assets: readonly MediaAsset[],
): Result<void, AppError> {
  return item.format === 'media_set' && assets.length === 0
    ? err(conflict('set_needs_files', 'A media set needs its files before review'))
    : ok(undefined);
}

/**
 * Whether `assets`, in this order, may become the item's files. `CONFLICT` once the item is in
 * review or later: an approval covers the exact files that go out (ADR 0053 §1).
 */
export function checkItemMedia(
  item: Pick<ContentItem, 'status' | 'format' | 'channel'>,
  assets: readonly MediaAsset[],
): Result<void, AppError> {
  const editable = checkEditable(item.status, 'edit');
  if (!editable.ok) return editable;
  const most = item.format === 'media_set' ? MAX_SET_MEDIA : MAX_POST_MEDIA;
  if (assets.length > most) {
    return err(invalid('assetIds', `at most ${String(most)} files`));
  }
  if (new Set(assets.map((asset) => asset.id)).size !== assets.length) {
    return err(invalid('assetIds', 'a file is listed twice'));
  }
  if (assets.length === 0) return ok(undefined);
  const problem = FORMAT_RULES[item.format](assets);
  if (problem !== undefined) {
    return err(conflict(problem, `These files do not fit a ${item.format}`));
  }
  // Instagram publishes JPEG only, so a PNG would fail after the approval.
  if (item.channel === 'instagram' && assets.some((asset) => asset.mimeType === 'image/png')) {
    return err(conflict('instagram_needs_jpeg', 'Instagram takes JPEG images only'));
  }
  return ok(undefined);
}

/** The link to fetch an import from, or undefined when it is not one of the allowed hosts. */
export function importUrl(value: string): URL | undefined {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return undefined;
  }
  const allowed = (IMPORT_HOSTS as readonly string[]).includes(url.hostname);
  const plain = url.port === '' && url.username === '' && url.password === '';
  return url.protocol === 'https:' && allowed && plain ? url : undefined;
}
