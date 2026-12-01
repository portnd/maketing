import { withAccessScope, type Database } from '@agency-os/db';
import { sql } from 'kysely';
import type { MarketingDailyStore } from '../application/marketing-daily.js';
import type { LocalDate } from '../domain/local-date.js';

/** Reads analytics_read.marketing_daily as agency_app, in the tenant's scope (RLS). */
export function createMarketingDailyStore(deps: { readonly db: Database }): MarketingDailyStore {
  return {
    async marketingDaily(ref, range) {
      const rows = await withAccessScope(deps.db, { tenantId: ref.tenantId }, (trx) =>
        trx
          .selectFrom('analytics_read.marketing_daily')
          .select([
            sql<string>`date::text`.as('date'),
            'search_clicks',
            'search_impressions',
            'sessions',
            'engaged_sessions',
            'key_events',
            'revenue_minor',
            'currency',
          ])
          .where('brand_id', '=', ref.brandId)
          .where(sql<boolean>`date BETWEEN ${range.from}::date AND ${range.to}::date`)
          .orderBy('date')
          .execute(),
      );
      return rows.map((row) => ({
        date: row.date as LocalDate,
        searchClicks: Number(row.search_clicks),
        searchImpressions: Number(row.search_impressions),
        sessions: Number(row.sessions),
        engagedSessions: Number(row.engaged_sessions),
        keyEvents: Number(row.key_events),
        revenueMinor: Number(row.revenue_minor),
        currency: row.currency,
      }));
    },
  };
}
