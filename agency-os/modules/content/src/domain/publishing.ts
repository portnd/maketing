import { AppError, err, ok, type Id, type Result, type TenantId } from '@agency-os/kernel';
import {
  charLength,
  MAX_HASHTAGS,
  type BrandId,
  type ContentItem,
  type ContentItemId,
} from './content-item.js';
import type { MediaAsset } from './media.js';

export type ChannelAccountId = Id<'ChannelAccountId'>;
export type PublicationId = Id<'PublicationId'>;

/** The channels Agency OS can post to (ADR 0053 §4); every other one stays manual. */
export const POSTING_CHANNELS = ['facebook', 'instagram'] as const;
export type PostingChannel = (typeof POSTING_CHANNELS)[number];

export const isPostingChannel = (channel: string): channel is PostingChannel =>
  (POSTING_CHANNELS as readonly string[]).includes(channel);

export interface ChannelAccount {
  readonly id: ChannelAccountId;
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
  readonly channel: PostingChannel;
  /** The Page id or the Instagram account id. */
  readonly externalId: string;
  readonly displayName: string;
  readonly status: 'active' | 'needs_attention';
  /** A {@link PostingError} when the account needs a person. */
  readonly lastError: string | null;
  /** When auto-posting was turned on; null is off. */
  readonly autoPostSince: Date | null;
}

export const PUBLICATION_STATUSES = [
  'preparing',
  'sending',
  'published',
  'failed',
  'needs_check',
  'cancelled',
] as const;
export type PublicationStatus = (typeof PUBLICATION_STATUSES)[number];

/** What the platform already holds for a post that is not public yet. */
export interface PreparedPost {
  readonly kind: PostKind;
  /** Uploaded photos, an Instagram container or a Reel's video id. */
  readonly ids: readonly string[];
}

export interface Publication {
  readonly id: PublicationId;
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
  readonly itemId: ContentItemId;
  readonly accountId: ChannelAccountId;
  readonly plannedAt: Date;
  readonly status: PublicationStatus;
  readonly prepared: PreparedPost | null;
  readonly attempts: number;
  /** Not tried before this time after a failure that published nothing. */
  readonly retryAt: Date | null;
  readonly sentAt: Date | null;
  readonly externalId: string | null;
  readonly liveUrl: string | null;
  readonly error: string | null;
}

/** A post this late is not sent: the moment has passed and a person picks a new time. */
export const MAX_LATE_MS = 6 * 3_600_000;
/** A send that has not been settled after this long lost its worker: a person must look. */
export const SEND_LOST_MS = 10 * 60_000;

/** Why an item cannot be posted automatically. A person can still post it by hand. */
export const POST_PROBLEMS = [
  'channel_not_supported',
  'format_not_supported',
  'not_approved',
  'empty_post',
  'text_too_long',
  'needs_media',
  'image_too_large',
  'image_shape',
  'video_length',
  'video_shape',
  'images_or_one_video',
  'ai_label_by_hand',
] as const;
export type PostProblem = (typeof POST_PROBLEMS)[number];

export const POST_KINDS = ['text', 'photos', 'reel'] as const;
export type PostKind = (typeof POST_KINDS)[number];

export interface PostPlan {
  readonly channel: PostingChannel;
  readonly kind: PostKind;
  /** The exact words that go out. */
  readonly text: string;
  readonly assets: readonly MediaAsset[];
  readonly aiGenerated: boolean;
}

const MEBIBYTE = 1_048_576;
/** Meta's limits, read on 2026-12-17 (ADR 0053). */
const INSTAGRAM_TEXT = 2_200;
const FACEBOOK_IMAGE_BYTES = 4 * MEBIBYTE;
const REEL_MS: Readonly<Record<PostingChannel, readonly [number, number]>> = {
  facebook: [3_000, 90_000],
  instagram: [3_000, 900_000],
};

/**
 * The words as they go out: the approved body without Markdown marks, then the hashtags. Social
 * posts are plain text, so `**bold**` would be shown with its stars.
 */
export function postText(item: Pick<ContentItem, 'body' | 'hashtags'>): string {
  const body = item.body
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g, '$2')
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '$1 $2')
    .replace(/^\s*[*-]\s+/gm, '• ')
    .trim();
  const tags = item.hashtags.map((tag) => `#${tag}`).join(' ');
  return [body, tags].filter((part) => part !== '').join('\n\n');
}

function imageProblem(channel: PostingChannel, asset: MediaAsset): PostProblem | undefined {
  if (channel === 'facebook') {
    return asset.byteSize > FACEBOOK_IMAGE_BYTES ? 'image_too_large' : undefined;
  }
  const ratio = asset.width / asset.height;
  // 4:5 to 1.91:1, with room for rounding to whole pixels.
  return ratio < 0.795 || ratio > 1.915 ? 'image_shape' : undefined;
}

function videoProblem(channel: PostingChannel, asset: MediaAsset): PostProblem | undefined {
  const [shortest, longest] = REEL_MS[channel];
  const duration = asset.durationMs ?? 0;
  if (duration < shortest || duration > longest) return 'video_length';
  // Facebook Reels are 9:16 of at least 540×960.
  const ratio = asset.width / asset.height;
  const vertical = ratio > 0.55 && ratio < 0.575 && asset.width >= 540;
  return channel === 'facebook' && !vertical ? 'video_shape' : undefined;
}

/**
 * What would go out for an item, or why it cannot go out by itself. Only captions are posted:
 * their body is the post. A script's or a carousel's body is instructions for whoever makes it,
 * so those stay manual (ADR 0053 §4).
 */
export function composePost(
  item: Pick<ContentItem, 'format' | 'channel' | 'body' | 'hashtags'>,
  assets: readonly MediaAsset[],
): Result<PostPlan, PostProblem> {
  if (!isPostingChannel(item.channel)) return err('channel_not_supported');
  if (item.format !== 'caption') return err('format_not_supported');
  const text = postText(item);
  if (item.body.trim() === '') return err('empty_post');
  const channel = item.channel;
  if (channel === 'instagram') {
    if (charLength(text) > INSTAGRAM_TEXT || item.hashtags.length > MAX_HASHTAGS) {
      return err('text_too_long');
    }
    if (assets.length === 0) return err('needs_media');
  }
  const aiGenerated = assets.some((asset) => asset.origin === 'ai_generated');
  const plan = (kind: PostKind) => ok({ channel, kind, text, assets, aiGenerated });
  const [first] = assets;
  if (first === undefined) return plan('text');
  if (first.kind === 'video') {
    if (assets.length > 1) return err('images_or_one_video');
    const problem = videoProblem(channel, first);
    return problem === undefined ? plan('reel') : err(problem);
  }
  for (const asset of assets) {
    if (asset.kind !== 'image') return err('images_or_one_video');
    const problem = imageProblem(channel, asset);
    if (problem !== undefined) return err(problem);
  }
  // Meta documents no AI label for a Page's photo post, so a person posts it and sets the label.
  if (channel === 'facebook' && aiGenerated) return err('ai_label_by_hand');
  return plan('photos');
}

/** {@link composePost} for an item a person has approved; nothing else is ever posted. */
export function planPost(
  item: Parameters<typeof composePost>[0] & Pick<ContentItem, 'status' | 'decision'>,
  assets: readonly MediaAsset[],
): Result<PostPlan, PostProblem> {
  const approved = item.status === 'scheduled' && item.decision?.outcome === 'approved';
  return approved ? composePost(item, assets) : err('not_approved');
}

/** Why a post stopped or an account needs a person, beyond the {@link PostProblem}s. */
export const POSTING_ERRORS = [
  'too_late',
  'token_refused',
  'permission_missing',
  'rejected',
  'file_missing',
  'processing_failed',
  'unreachable',
  'rate_limited',
  'unknown_outcome',
  'possible_duplicate',
  'no_link',
  'not_posted',
  'not_configured',
] as const;
export type PostingError = (typeof POSTING_ERRORS)[number];

/**
 * A call to the platform that did not work.
 * - `retry`: nothing was published and a later try may work
 * - `stop`: nothing was published and trying again will not help
 * - `unknown`: it may have been published, so it must never be tried again by itself
 */
export interface PostingFailure {
  readonly outcome: 'retry' | 'stop' | 'unknown';
  readonly error: PostingError;
}

/** Minutes until the next try: 5, 10, 20, 40, then hourly until the post is too late. */
export const retryDelayMs = (attempts: number): number =>
  Math.min(5 * 2 ** (attempts - 1), 60) * 60_000;

/** The account itself is refused, so every other post to it would fail the same way. */
export const isAccountFailure = (error: PostingError): boolean =>
  error === 'token_refused' || error === 'permission_missing';

/**
 * What a person's move does to the item's open publication, so no post can go out twice or after
 * it was called back. `CONFLICT` while the platform is being asked to publish, and while a post
 * whose outcome is unknown waits for a person: only `publish`, with its link, settles that one.
 */
export function settleOnMove(
  publication: Publication,
  move: { readonly action: string; readonly liveUrl: string | null },
): Result<Publication, AppError> {
  if (publication.status === 'sending') {
    return err(
      new AppError('CONFLICT', 'The item is being posted right now', {
        details: { reason: 'posting_now' },
      }),
    );
  }
  if (publication.status === 'preparing') return ok({ ...publication, status: 'cancelled' });
  if (move.action !== 'publish') {
    return err(
      new AppError('CONFLICT', 'Check first whether the post is on the channel', {
        details: { reason: 'post_needs_check' },
      }),
    );
  }
  return ok({ ...publication, status: 'published', liveUrl: move.liveUrl, error: null });
}
