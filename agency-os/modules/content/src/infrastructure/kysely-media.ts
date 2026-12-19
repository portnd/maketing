import type { ContentMediaAssets, ScopedTransaction } from '@agency-os/db';
import type { TenantId } from '@agency-os/kernel';
import { sql, type Selectable } from 'kysely';
import type { ItemMediaSummary, MediaAssetStore } from '../application/media-ports.js';
import {
  CLIENT_VISIBLE_STATUSES,
  type ActorType,
  type BrandId,
  type ContentItemId,
  type ContentStatus,
} from '../domain/content-item.js';
import {
  MEDIA_ORIGINS,
  MEDIA_SOURCES,
  mediaUse,
  type MediaAsset,
  type MediaAssetId,
} from '../domain/media.js';
import { narrow } from './narrow.js';

const COLUMNS = [
  'id',
  'tenant_id',
  'brand_id',
  'kind',
  'mime_type',
  'byte_size',
  'sha256',
  'width',
  'height',
  'duration_ms',
  'has_sound',
  'source',
  'origin',
  'alt_text',
  'rights_note',
  'created_by_type',
  'created_by_id',
  'created_at',
] as const;

const KINDS = ['image', 'video'] as const;
const MIME_TYPES = ['image/jpeg', 'image/png', 'video/mp4', 'video/quicktime'] as const;
const ACTOR_TYPES: readonly ActorType[] = ['user', 'agent', 'system'];

/** Someone is looking at the file, or has agreed to it: its description is part of that. */
const FROZEN_STATUSES: readonly ContentStatus[] = ['in_review', ...CLIENT_VISIBLE_STATUSES];

const EMPTY_SUMMARY: ItemMediaSummary = {
  coverId: null,
  storyId: null,
  clipId: null,
  clips: 0,
  feed: 0,
  stories: 0,
  bytes: 0,
};

/** `bigint` arrives as a string; the CHECKs keep every value far inside a safe integer. */
function toAsset(row: Selectable<ContentMediaAssets>): MediaAsset {
  return {
    id: row.id as MediaAssetId,
    tenantId: row.tenant_id as TenantId,
    brandId: row.brand_id as BrandId,
    kind: narrow(KINDS, row.kind, 'media kind'),
    mimeType: narrow(MIME_TYPES, row.mime_type, 'media type'),
    byteSize: Number(row.byte_size),
    sha256: row.sha256,
    width: Number(row.width),
    height: Number(row.height),
    durationMs: row.duration_ms === null ? null : Number(row.duration_ms),
    hasSound: row.has_sound,
    source: narrow(MEDIA_SOURCES, row.source, 'media source'),
    origin: narrow(MEDIA_ORIGINS, row.origin, 'media origin'),
    altText: row.alt_text,
    rightsNote: row.rights_note,
    createdBy: {
      type: narrow(ACTOR_TYPES, row.created_by_type, 'actor type'),
      id: row.created_by_id,
    },
    createdAt: row.created_at,
  };
}

export function mediaAssetStore(trx: ScopedTransaction, tenantId: TenantId): MediaAssetStore {
  const scoped = (brandId: BrandId) =>
    trx
      .selectFrom('content.media_assets')
      .select(COLUMNS)
      .where('tenant_id', '=', tenantId)
      .where('brand_id', '=', brandId);

  /** Whether an item in one of these statuses holds the file. */
  async function usedIn(
    brandId: BrandId,
    id: MediaAssetId,
    statuses: readonly ContentStatus[],
  ): Promise<boolean> {
    const row = await trx
      .selectFrom('content.item_media as m')
      .innerJoin('content.items as i', (join) =>
        join.onRef('i.tenant_id', '=', 'm.tenant_id').onRef('i.id', '=', 'm.item_id'),
      )
      .select('i.id')
      .where('m.tenant_id', '=', tenantId)
      .where('m.brand_id', '=', brandId)
      .where('m.asset_id', '=', id)
      .where('i.status', 'in', [...statuses])
      .limit(1)
      .executeTakeFirst();
    return row !== undefined;
  }

  return {
    async lockLibrary() {
      const key = `content.media:${tenantId}`;
      await sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`.execute(trx);
    },

    async usedBytes() {
      let total = 0;
      for (const table of ['content.media_assets', 'content.workshop_files'] as const) {
        const { bytes } = await trx
          .selectFrom(table)
          .select(sql<string>`coalesce(sum(byte_size), 0)`.as('bytes'))
          .where('tenant_id', '=', tenantId)
          .executeTakeFirstOrThrow();
        total += Number(bytes);
      }
      return total;
    },

    async insert(asset) {
      await trx
        .insertInto('content.media_assets')
        .values({
          id: asset.id,
          tenant_id: tenantId,
          brand_id: asset.brandId,
          kind: asset.kind,
          mime_type: asset.mimeType,
          byte_size: asset.byteSize,
          sha256: asset.sha256,
          width: asset.width,
          height: asset.height,
          duration_ms: asset.durationMs,
          has_sound: asset.hasSound,
          source: asset.source,
          origin: asset.origin,
          alt_text: asset.altText,
          rights_note: asset.rightsNote,
          created_by_type: asset.createdBy.type,
          created_by_id: asset.createdBy.id,
          created_at: asset.createdAt,
        })
        .execute();
    },

    async find(brandId, id) {
      const row = await scoped(brandId).where('id', '=', id).executeTakeFirst();
      return row === undefined ? undefined : toAsset(row);
    },

    async describe(asset) {
      await trx
        .updateTable('content.media_assets')
        .set({ origin: asset.origin, alt_text: asset.altText, rights_note: asset.rightsNote })
        .where('tenant_id', '=', tenantId)
        .where('brand_id', '=', asset.brandId)
        .where('id', '=', asset.id)
        .execute();
    },

    isFrozen: (brandId, id) => usedIn(brandId, id, FROZEN_STATUSES),

    isShownToClient: (brandId, id) => usedIn(brandId, id, CLIENT_VISIBLE_STATUSES),

    async summaries(brandId, itemIds) {
      if (itemIds.length === 0) return new Map();
      const rows = await trx
        .selectFrom('content.item_media as m')
        .innerJoin('content.media_assets as a', (join) =>
          join.onRef('a.tenant_id', '=', 'm.tenant_id').onRef('a.id', '=', 'm.asset_id'),
        )
        .select(['m.item_id', 'a.id', 'a.kind', 'a.width', 'a.height', 'a.byte_size'])
        .where('m.tenant_id', '=', tenantId)
        .where('m.brand_id', '=', brandId)
        .where('m.item_id', 'in', [...itemIds])
        .orderBy('m.item_id')
        .orderBy('m.position')
        .execute();
      const summaries = new Map<ContentItemId, ItemMediaSummary>();
      for (const row of rows) {
        const itemId = row.item_id as ContentItemId;
        const id = row.id as MediaAssetId;
        const use = mediaUse({
          kind: narrow(KINDS, row.kind, 'media kind'),
          width: Number(row.width),
          height: Number(row.height),
        });
        const before = summaries.get(itemId) ?? EMPTY_SUMMARY;
        summaries.set(itemId, {
          coverId: before.coverId ?? (use === 'clip' ? null : id),
          storyId: before.storyId ?? (use === 'story' ? id : null),
          clipId: before.clipId ?? (use === 'clip' ? id : null),
          clips: before.clips + (use === 'clip' ? 1 : 0),
          feed: before.feed + (use === 'feed' ? 1 : 0),
          stories: before.stories + (use === 'story' ? 1 : 0),
          bytes: before.bytes + Number(row.byte_size),
        });
      }
      return summaries;
    },

    async findBySha256(brandId, sha256) {
      const row = await scoped(brandId).where('sha256', '=', sha256).executeTakeFirst();
      return row === undefined ? undefined : toAsset(row);
    },

    async findMany(brandId, ids) {
      if (ids.length === 0) return [];
      const rows = await scoped(brandId)
        .where('id', 'in', [...ids])
        .execute();
      const byId = new Map(rows.map((row) => [row.id, toAsset(row)]));
      return ids.flatMap((id) => byId.get(id) ?? []);
    },

    async list(brandId, query) {
      let select = scoped(brandId);
      if (query.before !== undefined) select = select.where('id', '<', query.before);
      const rows = await select.orderBy('id', 'desc').limit(query.limit).execute();
      return rows.map(toAsset);
    },

    async ofItem(brandId, itemId) {
      const rows = await trx
        .selectFrom('content.item_media as m')
        .innerJoin('content.media_assets as a', (join) =>
          join.onRef('a.tenant_id', '=', 'm.tenant_id').onRef('a.id', '=', 'm.asset_id'),
        )
        .select(COLUMNS.map((column) => `a.${column}` as const))
        .where('m.tenant_id', '=', tenantId)
        .where('m.brand_id', '=', brandId)
        .where('m.item_id', '=', itemId)
        .orderBy('m.position')
        .execute();
      return rows.map(toAsset);
    },

    async setItem(brandId, itemId, ids) {
      await trx
        .deleteFrom('content.item_media')
        .where('tenant_id', '=', tenantId)
        .where('item_id', '=', itemId)
        .execute();
      if (ids.length === 0) return;
      await trx
        .insertInto('content.item_media')
        .values(
          ids.map((id, index) => ({
            tenant_id: tenantId,
            brand_id: brandId,
            item_id: itemId,
            position: index + 1,
            asset_id: id,
          })),
        )
        .execute();
    },
  };
}
