import {
  AppError,
  err,
  expectOk,
  ok,
  type Clock,
  type IdGenerator,
  type Result,
} from '@agency-os/kernel';
import {
  isReady,
  isVisibleTo,
  type Actor,
  type ContentItemId,
  type ReviewSide,
} from '../domain/content-item.js';
import {
  checkItemMedia,
  createMediaAsset,
  describeMediaAsset,
  importUrl,
  MAX_MEDIA_BYTES,
  type MediaAsset,
  type MediaAssetId,
  type MediaDescription,
  type MediaDescriptionChange,
  type MediaSource,
} from '../domain/media.js';
import { probeMedia } from '../domain/media-probe.js';
import { archiveEntries } from './media-archive.js';
import type { AssetRef, MediaArchiver, MediaFetcher, MediaStore } from './media-ports.js';
import type { BrandRef, BrandSource, ContentUnitOfWork, ItemRef } from './ports.js';

export const MAX_MEDIA_LIST_LIMIT = 100;

type Adding = BrandRef & { readonly actor: Actor; readonly description: MediaDescription };

export interface MediaPage {
  readonly assets: readonly MediaAsset[];
  readonly nextBefore?: MediaAssetId;
}

/** Reads say who is looking: the client reaches only files of items it may see (ADR 0055). */
interface Viewing {
  readonly side: ReviewSide;
}

export interface MediaArchive {
  readonly title: string;
  readonly byteSize: number;
  readonly body: AsyncIterable<Uint8Array>;
}

export interface MediaFile {
  readonly asset: MediaAsset;
  readonly body: AsyncIterable<Uint8Array>;
}

/** The media library of a brand and the files of its content items (ADR 0053). */
export interface MediaLibraryService {
  /**
   * Stores a file. The same bytes sent again return the file already stored, so a retry is
   * harmless. `CONFLICT` `storage_quota_reached` when the workspace has no room left.
   */
  addAsset(
    command: Adding & {
      readonly body: AsyncIterable<Uint8Array>;
      /** Lower-case hex; any other bytes are refused (an upload ticket names one file). */
      readonly expectedSha256?: string | undefined;
    },
  ): Promise<Result<MediaAsset, AppError>>;
  /** Fetches a Canva export and stores it; only allow-listed hosts are ever contacted. */
  importAsset(command: Adding & { readonly url: string }): Promise<Result<MediaAsset, AppError>>;
  getAsset(ref: AssetRef & Viewing): Promise<Result<MediaAsset, AppError>>;
  /**
   * Changes the alt text, the rights note or what the file is. `CONFLICT` `media_in_use` for the
   * alt text and origin once an item in review or later uses the file: both go out with the post.
   */
  describeAsset(
    command: AssetRef & { readonly actor: Actor; readonly change: MediaDescriptionChange },
  ): Promise<Result<MediaAsset, AppError>>;
  openAsset(
    ref: AssetRef & Viewing,
    range?: { readonly start: number; readonly end: number },
  ): Promise<Result<MediaFile, AppError>>;
  listAssets(
    query: BrandRef & { readonly limit: number; readonly before?: MediaAssetId | undefined },
  ): Promise<Result<MediaPage, AppError>>;
  itemMedia(ref: ItemRef & Viewing): Promise<Result<readonly MediaAsset[], AppError>>;
  /**
   * Every file of an approved item with its caption, as one ZIP. `CONFLICT` `not_ready` before
   * the approval: nobody uses files that may still change.
   */
  openArchive(ref: ItemRef & Viewing): Promise<Result<MediaArchive, AppError>>;
  /** Replaces the item's files, in this order, while its words may still change. */
  setItemMedia(
    command: ItemRef & { readonly actor: Actor; readonly assetIds: readonly MediaAssetId[] },
  ): Promise<Result<readonly MediaAsset[], AppError>>;
}

const notFound = (what: string) => new AppError('NOT_FOUND', `${what} not found`);

export function createMediaLibraryService(deps: {
  readonly uow: ContentUnitOfWork;
  readonly brands: Pick<BrandSource, 'brandExists'>;
  readonly store: MediaStore;
  readonly fetcher: MediaFetcher;
  readonly archiver: MediaArchiver;
  readonly ids: IdGenerator;
  readonly clock: Clock;
  /** Bytes one workspace may keep: the disk is shared (ADR 0053 §2). */
  readonly quotaBytes: number;
}): MediaLibraryService {
  async function add(
    command: Adding,
    source: MediaSource,
    body: AsyncIterable<Uint8Array>,
    expectedSha256?: string,
  ): Promise<Result<MediaAsset, AppError>> {
    const received = await deps.store.stage(body, MAX_MEDIA_BYTES.video);
    if (!received.ok) return received;
    const staged = received.value;
    try {
      if (expectedSha256 !== undefined && staged.sha256 !== expectedSha256) {
        return err(
          new AppError('VALIDATION_FAILED', 'These are not the bytes the upload was made for', {
            details: { field: 'file' },
          }),
        );
      }
      const facts = await probeMedia(staged);
      if (facts === undefined) {
        return err(
          new AppError('VALIDATION_FAILED', 'Not a readable JPEG, PNG, MP4 or MOV file', {
            details: { field: 'file' },
          }),
        );
      }
      const created = createMediaAsset(
        facts,
        { byteSize: staged.size, sha256: staged.sha256 },
        command.description,
        {
          id: deps.ids.next<'MediaAssetId'>(),
          tenantId: command.tenantId,
          brandId: command.brandId,
          source,
          createdBy: command.actor,
          createdAt: deps.clock.now(),
        },
      );
      if (!created.ok) return created;
      const asset = created.value;
      const ref: AssetRef = { ...command, assetId: asset.id };
      try {
        return await deps.uow.run(
          { tenantId: command.tenantId },
          async (tx): Promise<Result<MediaAsset, AppError>> => {
            await tx.media.lockLibrary();
            const known = await tx.media.findBySha256(command.brandId, asset.sha256);
            if (known !== undefined) return ok(known);
            if ((await tx.media.usedBytes()) + asset.byteSize > deps.quotaBytes) {
              return err(
                new AppError('CONFLICT', 'The media library of this workspace is full', {
                  details: { reason: 'storage_quota_reached' },
                }),
              );
            }
            await tx.media.insert(asset);
            expectOk(
              await tx.effects.audit({
                occurredAt: asset.createdAt,
                actor: command.actor,
                action: 'content.media_added',
                target: { type: 'media_asset', id: asset.id },
                metadata: {
                  brandId: asset.brandId,
                  kind: asset.kind,
                  origin: asset.origin,
                  source: asset.source,
                  bytes: asset.byteSize,
                },
              }),
            );
            // Last, so a refused row never leaves a file; the catch below covers a failed commit.
            await staged.commit(ref);
            return ok(asset);
          },
        );
      } catch (error) {
        // A new id, so this can only be the file above; nothing happens when it never got there.
        await deps.store.remove(ref);
        throw error;
      }
    } finally {
      await staged.discard();
    }
  }

  const getAsset = async (ref: AssetRef & Viewing): Promise<Result<MediaAsset, AppError>> => {
    const asset = await deps.uow.run({ tenantId: ref.tenantId }, async (tx) =>
      ref.side === 'team' ||
      (await tx.media.isShownToClient(ref.brandId, ref.assetId)) ||
      // A file of an earlier round the client decided on: what they asked to change.
      (await tx.rounds.shownToClient(ref.brandId, ref.assetId))
        ? tx.media.find(ref.brandId, ref.assetId)
        : undefined,
    );
    return asset === undefined ? err(notFound('Media file')) : ok(asset);
  };

  return {
    async addAsset(command) {
      if (!(await deps.brands.brandExists(command))) return err(notFound('Brand'));
      return add(command, 'upload', command.body, command.expectedSha256);
    },

    async importAsset(command) {
      const url = importUrl(command.url);
      if (url === undefined) {
        return err(
          new AppError('VALIDATION_FAILED', 'Only a Canva export link can be imported', {
            details: { field: 'url' },
          }),
        );
      }
      if (!(await deps.brands.brandExists(command))) return err(notFound('Brand'));
      const body = await deps.fetcher.fetch(url);
      return body.ok ? add(command, 'canva', body.value) : body;
    },

    getAsset,

    describeAsset: (command) =>
      deps.uow.run(
        { tenantId: command.tenantId },
        async (tx): Promise<Result<MediaAsset, AppError>> => {
          const asset = await tx.media.find(command.brandId, command.assetId);
          if (asset === undefined) return err(notFound('Media file'));
          const described = describeMediaAsset(asset, command.change);
          if (!described.ok) return described;
          const changed = (['origin', 'altText', 'rightsNote'] as const).filter(
            (field) => asset[field] !== described.value[field],
          );
          if (changed.length === 0) return ok(asset);
          const goesOut = changed.some((field) => field !== 'rightsNote');
          if (goesOut && (await tx.media.isFrozen(command.brandId, asset.id))) {
            return err(
              new AppError('CONFLICT', 'An item in review or later uses this file', {
                details: { reason: 'media_in_use' },
              }),
            );
          }
          await tx.media.describe(described.value);
          expectOk(
            await tx.effects.audit({
              occurredAt: deps.clock.now(),
              actor: command.actor,
              action: 'content.media_described',
              target: { type: 'media_asset', id: asset.id },
              metadata: { brandId: asset.brandId, fields: changed },
            }),
          );
          return ok(described.value);
        },
      ),

    async openAsset(ref, range) {
      const asset = await getAsset(ref);
      if (!asset.ok) return asset;
      const body = await deps.store.open(ref, range);
      return body === undefined
        ? err(new AppError('INTERNAL', 'The stored file is missing'))
        : ok({ asset: asset.value, body });
    },

    async listAssets(query) {
      if (!Number.isInteger(query.limit) || query.limit < 1 || query.limit > MAX_MEDIA_LIST_LIMIT) {
        return err(
          new AppError('VALIDATION_FAILED', 'Invalid page size', { details: { field: 'limit' } }),
        );
      }
      const [known, assets] = await Promise.all([
        deps.brands.brandExists(query),
        deps.uow.run({ tenantId: query.tenantId }, (tx) => tx.media.list(query.brandId, query)),
      ]);
      if (!known) return err(notFound('Brand'));
      const last = assets.at(-1);
      return ok(
        assets.length === query.limit && last !== undefined
          ? { assets, nextBefore: last.id }
          : { assets },
      );
    },

    itemMedia: (ref) =>
      deps.uow.run({ tenantId: ref.tenantId }, async (tx) => {
        const item = await tx.items.find(ref.brandId, ref.itemId);
        if (item === undefined || !isVisibleTo(ref.side, item.status)) {
          return err(notFound('Content item'));
        }
        return ok(await tx.media.ofItem(ref.brandId, ref.itemId));
      }),

    async openArchive(ref) {
      const found = await deps.uow.run({ tenantId: ref.tenantId }, async (tx) => {
        const item = await tx.items.find(ref.brandId, ref.itemId);
        if (item === undefined || !isVisibleTo(ref.side, item.status)) {
          return err(notFound('Content item'));
        }
        const assets = await tx.media.ofItem(ref.brandId, ref.itemId);
        if (!isReady(item.status) || assets.length === 0) {
          return err(
            new AppError('CONFLICT', 'Only an approved item with files can be downloaded', {
              details: { reason: assets.length === 0 ? 'no_media' : 'not_ready' },
            }),
          );
        }
        return ok({ item, assets });
      });
      if (!found.ok) return found;
      const { item, assets } = found.value;
      const entries = archiveEntries(item, assets, async (asset) => {
        const body = await deps.store.open({ ...ref, assetId: asset.id });
        if (body === undefined) throw new Error(`The stored file ${asset.id} is missing`);
        return body;
      });
      return ok({ title: item.title, ...deps.archiver.archive(entries) });
    },

    setItemMedia: (command) =>
      deps.uow.run(
        { tenantId: command.tenantId },
        async (tx): Promise<Result<readonly MediaAsset[], AppError>> => {
          const item = await tx.items.findForUpdate(command.brandId, command.itemId);
          if (item === undefined) return err(notFound('Content item'));
          const assets = await tx.media.findMany(command.brandId, command.assetIds);
          if (assets.length !== command.assetIds.length) return err(notFound('Media file'));
          const fits = checkItemMedia(item, assets);
          if (!fits.ok) return fits;
          const itemId: ContentItemId = item.id;
          await tx.media.setItem(command.brandId, itemId, command.assetIds);
          expectOk(
            await tx.effects.audit({
              occurredAt: deps.clock.now(),
              actor: command.actor,
              action: 'content.item_media_set',
              target: { type: 'content_item', id: itemId },
              metadata: {
                itemId,
                brandId: command.brandId,
                assetIds: [...command.assetIds],
              },
            }),
          );
          return ok(assets);
        },
      ),
  };
}
