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
import { narrow } from './kysely-content.js';

const goalOf = (value: string | null) =>
  value === null ? null : narrow(CONTENT_GOALS, value, 'goal');
const hookTypeOf = (value: string | null) =>
  value === null ? null : narrow(HOOK_TYPES, value, 'hook type');

/**
 * Read-only queries for the growth loop (ADR 0040) and leads per persona (ADR 0035) on PostgreSQL, as agency_app in the tenant's
 * scope (RLS). They read the brief and the review history, never the words.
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
