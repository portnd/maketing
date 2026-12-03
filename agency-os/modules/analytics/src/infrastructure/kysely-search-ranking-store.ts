import { withAccessScope, type Database } from '@agency-os/db';
import { sql } from 'kysely';
import { MAX_RANKING_ROWS, type SearchRankingStore } from '../application/search-ranking.js';

/** Query rankings on PostgreSQL, as agency_app in the tenant's scope (RLS). */
export function createSearchRankingStore(deps: { readonly db: Database }): SearchRankingStore {
  return {
    async queryRankings(ref, range, options) {
      const limit = Math.min(Math.max(options.limit, 0), MAX_RANKING_ROWS);
      if (limit === 0 || options.queries?.length === 0) return [];
      const lowered = sql<string>`lower(f.query)`;
      const weighted = sql<number>`sum(f.position * f.impressions) / nullif(sum(f.impressions), 0)`;
      const rows = await withAccessScope(deps.db, { tenantId: ref.tenantId }, (trx) => {
        let query = trx
          .selectFrom('analytics.search_console_daily as f')
          .innerJoin('analytics.connections as c', (join) =>
            join.onRef('c.tenant_id', '=', 'f.tenant_id').onRef('c.id', '=', 'f.connection_id'),
          )
          .select([
            lowered.as('query'),
            sql<string>`sum(f.clicks)`.as('clicks'),
            sql<string>`sum(f.impressions)`.as('impressions'),
            weighted.as('position'),
          ])
          .where('c.tenant_id', '=', ref.tenantId)
          .where('c.brand_id', '=', ref.brandId)
          .where('c.provider', '=', 'search_console')
          .where('c.status', '!=', 'revoked')
          .where(sql<boolean>`f.date BETWEEN ${range.from}::date AND ${range.to}::date`);
        if (options.queries !== undefined) {
          query = query.where(
            lowered,
            'in',
            options.queries.map((value) => value.toLowerCase()),
          );
        }
        return query
          .groupBy(lowered)
          .having(sql<boolean>`sum(f.impressions) > 0`)
          .orderBy(sql`sum(f.impressions)`, 'desc')
          .orderBy(lowered)
          .limit(limit)
          .execute();
      });
      return rows.map((row) => ({
        query: row.query,
        clicks: Number(row.clicks),
        impressions: Number(row.impressions),
        position: row.position,
      }));
    },
  };
}
