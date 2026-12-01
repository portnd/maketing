import { withAccessScope, type Database } from '@agency-os/db';
import { sql } from 'kysely';
import type { SeoReportStore } from '../application/seo-reports-service.js';
import type { LocalDate } from '../domain/local-date.js';

/**
 * The most candidate rows one report reads. The ranking itself happens in the domain; this only
 * bounds the work for a very large site (the most-seen terms come first).
 */
export const MAX_CANDIDATES = 5_000;

/** SEO report queries on PostgreSQL, as agency_app in the tenant's scope (RLS). */
export function createSeoReportStore(deps: { readonly db: Database }): SeoReportStore {
  return {
    async searchConsoleSyncedThrough(ref) {
      const row = await withAccessScope(deps.db, { tenantId: ref.tenantId }, (trx) =>
        trx
          .selectFrom('analytics.connections')
          .select(sql<string | null>`min(synced_through)::text`.as('synced_through'))
          .where('tenant_id', '=', ref.tenantId)
          .where('brand_id', '=', ref.brandId)
          .where('provider', '=', 'search_console')
          .where('status', '!=', 'revoked')
          .where('synced_through', 'is not', null)
          .executeTakeFirst(),
      );
      return (row?.synced_through ?? null) as LocalDate | null;
    },

    async searchConsolePerformance(ref, query) {
      const weightedPosition = sql<number>`sum(f.position * f.impressions) / nullif(sum(f.impressions), 0)`;
      const rows = await withAccessScope(deps.db, { tenantId: ref.tenantId }, (trx) =>
        trx
          .selectFrom('analytics.search_console_daily as f')
          .innerJoin('analytics.connections as c', (join) =>
            join.onRef('c.tenant_id', '=', 'f.tenant_id').onRef('c.id', '=', 'f.connection_id'),
          )
          .select([
            'f.query',
            'f.page',
            sql<string>`sum(f.clicks)`.as('clicks'),
            sql<string>`sum(f.impressions)`.as('impressions'),
            weightedPosition.as('position'),
          ])
          .where('c.tenant_id', '=', ref.tenantId)
          .where('c.brand_id', '=', ref.brandId)
          .where('c.provider', '=', 'search_console')
          .where('c.status', '!=', 'revoked')
          .where(
            sql<boolean>`f.date BETWEEN ${query.window.start}::date AND ${query.window.end}::date`,
          )
          .groupBy(['f.query', 'f.page'])
          .having(sql<boolean>`sum(f.impressions) >= ${query.minImpressions}`)
          .having(weightedPosition, '>=', query.positionFrom)
          .having(weightedPosition, '<', query.positionTo)
          .orderBy(sql`sum(f.impressions)`, 'desc')
          .orderBy('f.query')
          .orderBy('f.page')
          .limit(MAX_CANDIDATES)
          .execute(),
      );
      return rows.map((row) => ({
        query: row.query,
        page: row.page,
        clicks: Number(row.clicks),
        impressions: Number(row.impressions),
        position: row.position,
      }));
    },
  };
}
