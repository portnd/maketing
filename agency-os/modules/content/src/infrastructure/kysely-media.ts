import type { ContentMediaAssets, ScopedTransaction } from '@agency-os/db';
import type { TenantId } from '@agency-os/kernel';
import { sql, type Selectable } from 'kysely';
import type { MediaAssetStore } from '../application/media-ports.js';
import type { ActorType, BrandId } from '../domain/content-item.js';
import {
  MEDIA_ORIGINS,
  MEDIA_SOURCES,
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

  return {
    async lockLibrary() {
      const key = `content.media:${tenantId}`;
      await sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`.execute(trx);
    },

    async usedBytes() {
      const row = await trx
        .selectFrom('content.media_assets')
        .select(sql<string>`coalesce(sum(byte_size), 0)`.as('bytes'))
        .where('tenant_id', '=', tenantId)
        .executeTakeFirstOrThrow();
      return Number(row.bytes);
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

    async isFrozen(brandId, id) {
      const row = await trx
        .selectFrom('content.item_media as m')
        .innerJoin('content.items as i', (join) =>
          join.onRef('i.tenant_id', '=', 'm.tenant_id').onRef('i.id', '=', 'm.item_id'),
        )
        .select('i.id')
        .where('m.tenant_id', '=', tenantId)
        .where('m.brand_id', '=', brandId)
        .where('m.asset_id', '=', id)
        .where('i.status', 'in', ['in_review', 'approved', 'scheduled', 'published'])
        .limit(1)
        .executeTakeFirst();
      return row !== undefined;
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
