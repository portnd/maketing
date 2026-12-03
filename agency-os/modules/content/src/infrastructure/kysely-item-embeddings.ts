import type { Database, ScopedTransaction } from '@agency-os/db';
import type { TenantId } from '@agency-os/kernel';
import { sql } from 'kysely';
import type { ItemEmbeddingStore } from '../application/ports.js';
import {
  CONTENT_STATUSES,
  type BrandId,
  type ContentItemId,
} from '../domain/content-item.js';
import { narrow } from './narrow.js';

/** pgvector's text form of a vector: `[x,y,…]`. */
export function toVectorLiteral(vector: readonly number[]): string {
  return `[${vector.join(',')}]`;
}

const EMBEDDING_STATUSES = ['embedded', 'failed'] as const;

/**
 * Item vectors on PostgreSQL (ADR 0043), as agency_app in the tenant's scope (RLS). Writes take
 * the brand from the item row itself (INSERT … SELECT), so a vector can never be filed under
 * another brand than its item's.
 */
export function itemEmbeddingStore(trx: ScopedTransaction, tenantId: TenantId): ItemEmbeddingStore {
  return {
    async source(itemId, forUpdate) {
      let query = trx
        .selectFrom('content.items')
        .select(['id', 'brand_id', 'status', 'title', 'hook', 'body'])
        .where('tenant_id', '=', tenantId)
        .where('id', '=', itemId);
      if (forUpdate) query = query.forUpdate();
      const row = await query.executeTakeFirst();
      return row === undefined
        ? undefined
        : {
            itemId: row.id as ContentItemId,
            brandId: row.brand_id as BrandId,
            status: narrow(CONTENT_STATUSES, row.status, 'status'),
            title: row.title,
            hook: row.hook,
            body: row.body,
          };
    },

    async find(itemId) {
      const row = await trx
        .selectFrom('content.item_embeddings')
        .select(['status', 'source_sha256'])
        .where('tenant_id', '=', tenantId)
        .where('item_id', '=', itemId)
        .executeTakeFirst();
      return row === undefined
        ? undefined
        : {
            status: narrow(EMBEDDING_STATUSES, row.status, 'embedding status'),
            sourceSha256: row.source_sha256,
          };
    },

    async saveEmbedded(itemId, embedding) {
      const vector = toVectorLiteral(embedding.vector);
      await sql`
        INSERT INTO content.item_embeddings
          (tenant_id, brand_id, item_id, source_sha256, status, embedding, embedding_model,
           embedded_at, failure_reason)
        SELECT i.tenant_id, i.brand_id, i.id, ${embedding.sourceSha256}, 'embedded',
               ${vector}::extensions.vector, ${embedding.model}, ${embedding.at}, NULL
          FROM content.items AS i
         WHERE i.tenant_id = ${tenantId} AND i.id = ${itemId}
        ON CONFLICT (tenant_id, item_id) DO UPDATE
           SET source_sha256 = EXCLUDED.source_sha256,
               status = 'embedded',
               embedding = EXCLUDED.embedding,
               embedding_model = EXCLUDED.embedding_model,
               embedded_at = EXCLUDED.embedded_at,
               failure_reason = NULL`.execute(trx);
    },

    async saveFailed(itemId, sourceSha256, reason) {
      await sql`
        INSERT INTO content.item_embeddings
          (tenant_id, brand_id, item_id, source_sha256, status, failure_reason)
        SELECT i.tenant_id, i.brand_id, i.id, ${sourceSha256}, 'failed', ${reason}
          FROM content.items AS i
         WHERE i.tenant_id = ${tenantId} AND i.id = ${itemId}
        ON CONFLICT (tenant_id, item_id) DO UPDATE
           SET source_sha256 = EXCLUDED.source_sha256,
               status = 'failed',
               embedding = NULL,
               embedding_model = NULL,
               embedded_at = NULL,
               failure_reason = EXCLUDED.failure_reason`.execute(trx);
    },

    async pending(limit) {
      const rows = await trx
        .selectFrom('content.items as i')
        .leftJoin('content.item_embeddings as e', (join) =>
          join.onRef('e.tenant_id', '=', 'i.tenant_id').onRef('e.item_id', '=', 'i.id'),
        )
        .select('i.id')
        .where('i.tenant_id', '=', tenantId)
        .where('i.status', '=', 'published')
        .where((eb) => eb.or([eb('e.item_id', 'is', null), eb('e.status', '=', 'failed')]))
        // Never tried (no row) first, then the failure retried longest ago.
        .orderBy(sql`e.updated_at ASC NULLS FIRST`)
        .orderBy('i.id')
        .limit(limit)
        .execute();
      return rows.map((row) => row.id as ContentItemId);
    },
  };
}

/**
 * Tenants with published items, by id (the worker's scheduler role, which sees only the tenant
 * id and status of published rows): the daily embedding back-fill visits each in its own scope.
 */
export function createPublishedTenantDirectory(scheduler: Database): {
  withPublishedItems(page: {
    readonly after?: TenantId;
    readonly limit: number;
  }): Promise<TenantId[]>;
} {
  return {
    async withPublishedItems(page) {
      let query = scheduler
        .selectFrom('content.items')
        .select('tenant_id')
        .distinct()
        .where('status', '=', 'published')
        .orderBy('tenant_id')
        .limit(page.limit);
      if (page.after !== undefined) query = query.where('tenant_id', '>', page.after);
      return (await query.execute()).map((row) => row.tenant_id as TenantId);
    },
  };
}
