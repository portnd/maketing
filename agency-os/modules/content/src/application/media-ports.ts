import type { AppError, Result, TenantId } from '@agency-os/kernel';
import type { BrandId, ContentItemId } from '../domain/content-item.js';
import type { MediaAsset, MediaAssetId } from '../domain/media.js';
import type { MediaReview } from '../domain/media-review.js';
import type { ByteSource } from '../domain/media-probe.js';

export interface AssetRef {
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
  readonly assetId: MediaAssetId;
}

/** A received file that is not part of the library yet. */
export interface StagedFile extends ByteSource {
  /** Lower-case hex. */
  readonly sha256: string;
  /** Moves the file to its permanent key; after this `discard` does nothing. */
  commit(ref: AssetRef): Promise<void>;
  /** Removes the received bytes. Safe to call more than once. */
  discard(): Promise<void>;
}

/** Where the bytes of the library live (ADR 0053 §2). Keys are built from ids only. */
export interface MediaStore {
  /**
   * Receives a file of at most `maxBytes`, hashing it on the way. `VALIDATION_FAILED` when it is
   * larger or empty; nothing is left behind then, nor when `body` fails half way.
   */
  stage(body: AsyncIterable<Uint8Array>, maxBytes: number): Promise<Result<StagedFile, AppError>>;
  /** The bytes in [start, end], or the whole file; undefined when there is no such file. */
  open(
    ref: AssetRef,
    range?: { readonly start: number; readonly end: number },
  ): Promise<AsyncIterable<Uint8Array> | undefined>;
  /** The file as a disk-backed Blob, for uploads that must state their length. */
  blob(ref: AssetRef): Promise<Blob | undefined>;
  remove(ref: AssetRef): Promise<void>;
}

/** Fetches an export from an allowed host (ADR 0053 §3); never follows a redirect. */
export interface MediaFetcher {
  fetch(url: URL): Promise<Result<AsyncIterable<Uint8Array>, AppError>>;
}

/** One file of an archive. It is read twice: once for its checksum, once to be sent. */
export interface ArchiveEntry {
  /** ASCII, unique in the archive. */
  readonly name: string;
  readonly byteSize: number;
  open(): Promise<AsyncIterable<Uint8Array>>;
}

/** Packs files into one download without holding them in memory or on disk. */
export interface MediaArchiver {
  archive(entries: readonly ArchiveEntry[]): {
    /** Known before the first byte is sent. */
    readonly byteSize: number;
    readonly body: AsyncIterable<Uint8Array>;
  };
}

/** What a card shows about an item's files without loading them. */
export interface ItemMediaSummary {
  /** The first image, else null: a clip has no still of its own. */
  readonly coverId: MediaAssetId | null;
  /** The first story, the one picture with the same tall frame as a clip. */
  readonly storyId: MediaAssetId | null;
  /** The first clip, for an item with no image. */
  readonly clipId: MediaAssetId | null;
  readonly clips: number;
  readonly feed: number;
  readonly stories: number;
  readonly bytes: number;
}

/** Media rows of the transaction's tenant (RLS); every method stays inside one brand. */
export interface MediaAssetStore {
  /** Serialises additions to the tenant's library, so the quota cannot be passed by a race. */
  lockLibrary(): Promise<void>;
  /** Bytes the tenant keeps: its library and its workshops, all brands together. */
  usedBytes(): Promise<number>;
  insert(asset: MediaAsset): Promise<void>;
  find(brandId: BrandId, id: MediaAssetId): Promise<MediaAsset | undefined>;
  /** Writes the description only: origin, alt text and rights note. */
  describe(asset: MediaAsset): Promise<void>;
  /** Whether an item past its review (in review, approved, scheduled, published) uses the file. */
  isFrozen(brandId: BrandId, id: MediaAssetId): Promise<boolean>;
  findBySha256(brandId: BrandId, sha256: string): Promise<MediaAsset | undefined>;
  /** The assets that exist, in the order asked. */
  findMany(brandId: BrandId, ids: readonly MediaAssetId[]): Promise<MediaAsset[]>;
  /** Newest first. */
  list(
    brandId: BrandId,
    query: { readonly limit: number; readonly before?: MediaAssetId | undefined },
  ): Promise<MediaAsset[]>;
  /** Whether an item the client may see uses the file (ADR 0055). */
  isShownToClient(brandId: BrandId, id: MediaAssetId): Promise<boolean>;
  /** What each item's files are, in one query; items without files are left out. */
  summaries(
    brandId: BrandId,
    itemIds: readonly ContentItemId[],
  ): Promise<ReadonlyMap<ContentItemId, ItemMediaSummary>>;
  /** The item's files, in order. */
  ofItem(brandId: BrandId, itemId: ContentItemId): Promise<MediaAsset[]>;
  /** Replaces the item's files. */
  setItem(brandId: BrandId, itemId: ContentItemId, ids: readonly MediaAssetId[]): Promise<void>;
}

/** Reviews of the tenant's items (RLS); rows are only ever added. */
export interface MediaReviewStore {
  insert(review: MediaReview): Promise<void>;
  latest(brandId: BrandId, itemId: ContentItemId): Promise<MediaReview | undefined>;
}
