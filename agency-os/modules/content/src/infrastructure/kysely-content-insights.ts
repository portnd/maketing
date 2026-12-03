import { withAccessScope, type Database } from '@agency-os/db';
import { sql } from 'kysely';
import type { ContentInsights } from '../application/ports.js';
import {
  CONTENT_AUDIENCES,
  CONTENT_CHANNELS,
  CONTENT_FORMATS,
  CONTENT_GOALS,
  CONTENT_STATUSES,
  HOOK_TYPES,
  type BrandId,
  type ContentItemId,
} from '../domain/content-item.js';
import { EXAMPLE_EXCERPT_CHARS } from '../domain/embedding-source.js';
import { toVectorLiteral } from './kysely-item-embeddings.js';
import { narrow } from './narrow.js';

/** HNSW candidate list per search; iterative scans extend it until enough rows pass the filter. */
export const HNSW_EF_SEARCH = 100;

const goalOf = (value: string | null) =>
  value === null ? null : narrow(CONTENT_GOALS, value, 'goal');
const hookTypeOf = (value: string | null) =>
  value === null ? null : narrow(HOOK_TYPES, value, 'hook type');

/**
 * Read-only queries for the growth loop (ADR 0040) and leads per persona (ADR 0035) on
 * PostgreSQL, as agency_app in the tenant's scope (RLS). They read the brief and the review
 * history; only the example search (ADR 0043) returns words: the title, the hook and the
 * body's opening.
 */
export function createContentInsightsReader(deps: { readonly db: Database }): ContentInsights {
  return {
    async publishedItems(ref, window, limit) {
      const rows = await withAccessScope(deps.db, { tenantId: ref.tenantId }, (trx) =>
        trx
          .selectFrom('content.items')
          .select([
            'id',
            'title',
            'format',
            'channel',
            'audience',
            'goal',
            'hook_type',
            'trend_signal_ids',
            'variant_group',
            'variant_label',
            'published_at',
          ])
          .where('tenant_id', '=', ref.tenantId)
          .where('brand_id', '=', ref.brandId)
          .where('published_at', '>=', window.start)
          .where('published_at', '<', window.end)
          .orderBy('published_at')
          .orderBy('id')
          .limit(limit)
          .execute(),
      );
      return rows.flatMap((row) =>
        row.published_at === null
          ? /* v8 ignore next -- the WHERE clause excludes it */ []
          : [
              {
                id: row.id as ContentItemId,
                title: row.title,
                format: narrow(CONTENT_FORMATS, row.format, 'format'),
                channel: narrow(CONTENT_CHANNELS, row.channel, 'channel'),
                audience: narrow(CONTENT_AUDIENCES, row.audience, 'audience'),
                goal: goalOf(row.goal),
                hookType: hookTypeOf(row.hook_type),
                trendSignalIds: row.trend_signal_ids,
                variantGroup: row.variant_group,
                variantLabel: row.variant_label,
                publishedAt: row.published_at,
              },
            ],
      );
    },

    async personaItems(ref, window, limit) {
      const rows = await withAccessScope(deps.db, { tenantId: ref.tenantId }, (trx) =>
        trx
          .selectFrom('content.items')
          .select(['id', 'persona_id', 'published_at'])
          .where('tenant_id', '=', ref.tenantId)
          .where('brand_id', '=', ref.brandId)
          .where('persona_id', 'is not', null)
          .where('published_at', '>=', window.start)
          .where('published_at', '<', window.end)
          .orderBy('published_at')
          .orderBy('id')
          .limit(limit)
          .execute(),
      );
      return rows.flatMap((row) =>
        row.persona_id === null || row.published_at === null
          ? /* v8 ignore next -- the WHERE clause excludes it */ []
          : [
              {
                itemId: row.id as ContentItemId,
                personaId: row.persona_id,
                publishedAt: row.published_at,
              },
            ],
      );
    },

    async itemsUsingTrends(ref, limit) {
      const rows = await withAccessScope(deps.db, { tenantId: ref.tenantId }, (trx) =>
        trx
          .selectFrom('content.items')
          .select(['id', 'title', 'status', 'trend_signal_ids', 'planned_at'])
          .where('tenant_id', '=', ref.tenantId)
          .where('brand_id', '=', ref.brandId)
          .where('status', 'not in', ['published', 'archived'])
          .where(sql<boolean>`cardinality(trend_signal_ids) > 0`)
          .orderBy('id', 'desc')
          .limit(limit)
          .execute(),
      );
      return rows.map((row) => ({
        id: row.id as ContentItemId,
        title: row.title,
        status: narrow(CONTENT_STATUSES, row.status, 'status'),
        trendSignalIds: row.trend_signal_ids,
        plannedAt: row.planned_at,
      }));
    },

    async similarPublished(ref, vector, limit) {
      const query = toVectorLiteral(vector);
      const rows = await withAccessScope(deps.db, { tenantId: ref.tenantId }, async (trx) => {
        // Filtered HNSW search: iterative scans keep returning candidates until `limit` rows
        // pass the brand and status filter (pgvector ≥ 0.8), in exact distance order.
        await sql`SET LOCAL hnsw.iterative_scan = strict_order`.execute(trx);
        await sql`SELECT set_config('hnsw.ef_search', ${String(HNSW_EF_SEARCH)}, true)`.execute(
          trx,
        );
        const result = await sql<{
          id: string;
          title: string;
          hook: string | null;
          excerpt: string;
          truncated: boolean;
          format: string;
          channel: string;
          audience: string;
          goal: string | null;
          hook_type: string | null;
          trend_signal_ids: string[];
          variant_group: string | null;
          variant_label: string | null;
          published_at: Date | null;
          distance: number;
        }>`
          SELECT i.id, i.title, i.hook,
                 left(i.body, ${EXAMPLE_EXCERPT_CHARS}) AS excerpt,
                 char_length(i.body) > ${EXAMPLE_EXCERPT_CHARS} AS truncated,
                 i.format, i.channel, i.audience, i.goal, i.hook_type, i.trend_signal_ids,
                 i.variant_group, i.variant_label, i.published_at,
                 e.embedding OPERATOR(extensions.<=>) ${query}::extensions.vector AS distance
            FROM content.item_embeddings AS e
            JOIN content.items AS i ON i.tenant_id = e.tenant_id AND i.id = e.item_id
           WHERE e.tenant_id = ${ref.tenantId}
             AND e.brand_id = ${ref.brandId}
             AND e.status = 'embedded'
             AND i.status = 'published'
           ORDER BY e.embedding OPERATOR(extensions.<=>) ${query}::extensions.vector
           LIMIT ${limit}`.execute(trx);
        return result.rows;
      });
      return rows.flatMap((row) =>
        row.published_at === null
          ? /* v8 ignore next -- a published item always has its time (CHECK) */ []
          : [
              {
                id: row.id as ContentItemId,
                title: row.title,
                format: narrow(CONTENT_FORMATS, row.format, 'format'),
                channel: narrow(CONTENT_CHANNELS, row.channel, 'channel'),
                audience: narrow(CONTENT_AUDIENCES, row.audience, 'audience'),
                goal: goalOf(row.goal),
                hookType: hookTypeOf(row.hook_type),
                trendSignalIds: row.trend_signal_ids,
                variantGroup: row.variant_group,
                variantLabel: row.variant_label,
                publishedAt: row.published_at,
                hook: row.hook,
                bodyExcerpt: row.excerpt,
                bodyTruncated: row.truncated,
                similarity: 1 - row.distance,
              },
            ],
      );
    },

    async embeddingCoverage(ref) {
      const row = await withAccessScope(deps.db, { tenantId: ref.tenantId }, (trx) =>
        trx
          .selectFrom('content.items as i')
          .leftJoin('content.item_embeddings as e', (join) =>
            join
              .onRef('e.tenant_id', '=', 'i.tenant_id')
              .onRef('e.item_id', '=', 'i.id')
              .on('e.status', '=', 'embedded'),
          )
          .select([
            sql<number>`count(*)::int`.as('published'),
            sql<number>`count(e.item_id)::int`.as('embedded'),
          ])
          .where('i.tenant_id', '=', ref.tenantId)
          .where('i.brand_id', '=', ref.brandId)
          .where('i.status', '=', 'published')
          .executeTakeFirstOrThrow(),
      );
      return { published: row.published, embedded: row.embedded };
    },

    async reviewRounds(ref, window, limit) {
      const rows = await withAccessScope(deps.db, { tenantId: ref.tenantId }, (trx) =>
        trx
          .selectFrom((qb) =>
            qb
              .selectFrom('content.item_reviews as r')
              .innerJoin('content.items as i', (join) =>
                join.onRef('i.tenant_id', '=', 'r.tenant_id').onRef('i.id', '=', 'r.item_id'),
              )
              .select([
                'r.id',
                'r.item_id',
                'r.brand_id',
                'r.round',
                'r.submitted_at',
                'r.findings',
                'r.missing_disclaimers',
                'r.outcome',
                'r.decided_at',
                'i.format',
                'i.channel',
                'i.audience',
                'i.goal',
                'i.hook_type',
                sql<Date>`min(r.submitted_at) OVER (PARTITION BY r.item_id)`.as(
                  'first_submitted_at',
                ),
                sql<string>`count(*) FILTER (WHERE r.outcome = 'approved') OVER (
                  PARTITION BY r.item_id ORDER BY r.round
                  ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING)`.as('prior_approvals'),
              ])
              .where('r.tenant_id', '=', ref.tenantId)
              .where('r.brand_id', '=', ref.brandId)
              .as('h'),
          )
          .selectAll('h')
          .where((eb) =>
            eb.or([
              eb.and([
                eb('h.submitted_at', '>=', window.start),
                eb('h.submitted_at', '<', window.end),
              ]),
              eb.and([eb('h.decided_at', '>=', window.start), eb('h.decided_at', '<', window.end)]),
            ]),
          )
          .orderBy('h.submitted_at')
          .orderBy('h.id')
          .limit(limit)
          .execute(),
      );
      return rows.map((row) => ({
        approvalId: row.id,
        itemId: row.item_id as ContentItemId,
        brandId: row.brand_id as BrandId,
        round: Number(row.round),
        submittedAt: row.submitted_at,
        findings: Number(row.findings),
        missingDisclaimers: Number(row.missing_disclaimers),
        outcome:
          row.outcome === null
            ? null
            : narrow(['approved', 'changes_requested'] as const, row.outcome, 'outcome'),
        decidedAt: row.decided_at,
        format: narrow(CONTENT_FORMATS, row.format, 'format'),
        channel: narrow(CONTENT_CHANNELS, row.channel, 'channel'),
        audience: narrow(CONTENT_AUDIENCES, row.audience, 'audience'),
        goal: goalOf(row.goal),
        hookType: hookTypeOf(row.hook_type),
        firstSubmittedAt: row.first_submitted_at,
        priorApprovals: Number(row.prior_approvals),
      }));
    },
  };
}
