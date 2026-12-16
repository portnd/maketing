import type {
  BrandId,
  ContentItemId,
  MediaAsset,
  MediaAssetId,
  MediaLibraryService,
} from '@agency-os/content';
import { AppError, err, map, ok } from '@agency-os/kernel';
import type { ContentMediaPort, MediaAssetDto, TenantAccessScope } from '../ports.js';

export function toMediaAssetDto(asset: MediaAsset): MediaAssetDto {
  return {
    id: asset.id,
    brandId: asset.brandId,
    kind: asset.kind,
    mimeType: asset.mimeType,
    byteSize: asset.byteSize,
    width: asset.width,
    height: asset.height,
    ...(asset.durationMs !== null && { durationMs: asset.durationMs }),
    source: asset.source,
    origin: asset.origin,
    ...(asset.altText !== null && { altText: asset.altText }),
    ...(asset.rightsNote !== null && { rightsNote: asset.rightsNote }),
    createdBy: { ...asset.createdBy },
    createdAt: asset.createdAt.toISOString(),
  };
}

/**
 * The media library in the composition root (ADR 0053). Without a media folder configured
 * there are no files, and every call that needs one fails closed with CONFIG_INVALID.
 */
export function createContentMediaAdapter(
  service: MediaLibraryService | undefined,
): ContentMediaPort {
  const brand = (scope: TenantAccessScope, brandId: string) => ({
    tenantId: scope.tenantId,
    brandId: brandId as BrandId,
  });
  const actor = (scope: TenantAccessScope) => ({ type: 'user' as const, id: scope.userId });
  const dtos = (assets: readonly MediaAsset[]) => assets.map(toMediaAssetDto);
  const unavailable = () =>
    Promise.resolve(err(new AppError('CONFIG_INVALID', 'The media library has no storage')));

  if (service === undefined) {
    return {
      // Without storage there can be no files: the pages that only read stay whole.
      listAssets: () => Promise.resolve(ok({ items: [] })),
      addAsset: unavailable,
      importAsset: unavailable,
      getAsset: unavailable,
      describeAsset: unavailable,
      openAsset: unavailable,
      itemMedia: () => Promise.resolve(ok([])),
      setItemMedia: unavailable,
    };
  }
  return {
    async listAssets(scope, brandId, query) {
      const page = await service.listAssets({
        ...brand(scope, brandId),
        limit: query.limit,
        before: query.before as MediaAssetId | undefined,
      });
      return map(page, ({ assets, nextBefore }) => ({
        items: dtos(assets),
        ...(nextBefore !== undefined && { nextBefore }),
      }));
    },

    async addAsset(scope, brandId, input) {
      return map(
        await service.addAsset({
          ...brand(scope, brandId),
          actor: actor(scope),
          description: { origin: input.origin },
          body: input.body,
        }),
        toMediaAssetDto,
      );
    },

    async importAsset(scope, brandId, { url, ...description }) {
      return map(
        await service.importAsset({
          ...brand(scope, brandId),
          actor: actor(scope),
          description,
          url,
        }),
        toMediaAssetDto,
      );
    },

    async getAsset(scope, brandId, assetId) {
      const ref = { ...brand(scope, brandId), assetId: assetId as MediaAssetId };
      return map(await service.getAsset(ref), toMediaAssetDto);
    },

    async describeAsset(scope, brandId, assetId, change) {
      const ref = { ...brand(scope, brandId), assetId: assetId as MediaAssetId };
      return map(
        await service.describeAsset({ ...ref, actor: actor(scope), change }),
        toMediaAssetDto,
      );
    },

    async openAsset(scope, brandId, assetId, range) {
      const ref = { ...brand(scope, brandId), assetId: assetId as MediaAssetId };
      return map(await service.openAsset(ref, range), ({ body }) => body);
    },

    async itemMedia(scope, brandId, itemId) {
      const ref = { ...brand(scope, brandId), itemId: itemId as ContentItemId };
      return map(await service.itemMedia(ref), dtos);
    },

    async setItemMedia(scope, brandId, itemId, assetIds) {
      return map(
        await service.setItemMedia({
          ...brand(scope, brandId),
          itemId: itemId as ContentItemId,
          actor: actor(scope),
          assetIds: assetIds as readonly MediaAssetId[],
        }),
        dtos,
      );
    },
  };
}
