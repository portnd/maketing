import type { ScopedTransaction } from '@agency-os/db';
import type { TenantId } from '@agency-os/kernel';
import type { MediaReviewStore } from '../application/media-ports.js';
import type { ActorType, ContentItemId } from '../domain/content-item.js';
import type { MediaAssetId } from '../domain/media.js';
import {
  MEDIA_REVIEWERS,
  MEDIA_SOUNDS,
  type MediaReviewId,
  type MediaScores,
} from '../domain/media-review.js';
import { narrow } from './narrow.js';

const ACTOR_TYPES: readonly ActorType[] = ['user', 'agent', 'system'];

export function mediaReviewStore(trx: ScopedTransaction, tenantId: TenantId): MediaReviewStore {
  return {
    async insert(review) {
      await trx
        .insertInto('content.media_reviews')
        .values({
          id: review.id,
          tenant_id: tenantId,
          brand_id: review.brandId,
          item_id: review.itemId,
          asset_ids: [...review.assetIds],
          reviewer: review.reviewer,
          scores: review.scores === null ? null : JSON.stringify(review.scores),
          sound: review.sound,
          passed: review.passed,
          fixes: [...review.fixes],
          note: review.note,
          created_by_type: review.createdBy.type,
          created_by_id: review.createdBy.id,
          created_at: review.createdAt,
        })
        .execute();
    },

    async latest(brandId, itemId) {
      const row = await trx
        .selectFrom('content.media_reviews')
        .selectAll()
        .where('tenant_id', '=', tenantId)
        .where('brand_id', '=', brandId)
        .where('item_id', '=', itemId)
        .orderBy('id', 'desc')
        .limit(1)
        .executeTakeFirst();
      if (row === undefined) return undefined;
      return {
        id: row.id as MediaReviewId,
        tenantId,
        brandId,
        itemId: row.item_id as ContentItemId,
        assetIds: row.asset_ids as MediaAssetId[],
        reviewer: narrow(MEDIA_REVIEWERS, row.reviewer, 'media reviewer'),
        // Written by this module only, already checked criterion by criterion.
        scores: row.scores as MediaScores | null,
        sound: narrow(MEDIA_SOUNDS, row.sound, 'media sound'),
        passed: row.passed,
        fixes: row.fixes,
        note: row.note,
        createdBy: {
          type: narrow(ACTOR_TYPES, row.created_by_type, 'actor type'),
          id: row.created_by_id,
        },
        createdAt: row.created_at,
      };
    },
  };
}
