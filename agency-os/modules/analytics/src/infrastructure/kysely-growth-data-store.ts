import { withAccessScope, type Database } from '@agency-os/db';
import { sql } from 'kysely';
import {
  BASELINE_QUERY_DAYS,
  CONTENT_CAMPAIGN_PREFIX,
  RECENT_QUERY_DAYS,
  type GrowthDataStore,
} from '../application/growth-data.js';
import type { BrandId } from '../domain/connection.js';
import { addDays, type LocalDate } from '../domain/local-date.js';

/** Escapes LIKE wildcards so the prefix matches literally. */
const likeLiteral = (value: string) => value.replace(/[\\%_]/g, (char) => `\\${char}`);

/** Growth Content Loop reads (ADR 0040) on PostgreSQL, as agency_app in the tenant's scope. */
export function createGrowthDataStore(deps: { readonly db: Database }): GrowthDataStore {
  const prefixPattern = `${likeLiteral(CONTENT_CAMPAIGN_PREFIX)}%`;
  return {
    async searchConsoleBrands(tenantId) {
      const rows = await withAccessScope(deps.db, { tenantId }, (trx) =>
        trx
          .selectFrom('analytics.connections')
          .select(['brand_id', sql<string>`min(synced_through)::text`.as('synced_through')])
          .where('tenant_id', '=', tenantId)
          .where('provider', '=', 'search_console')
          .where('status', '=', 'active')
          .where('synced_through', 'is not', null)
          .groupBy('brand_id')
          .orderBy('brand_id')
          .execute(),
      );
      return rows.map((row) => ({
        brandId: row.brand_id as BrandId,
        syncedThrough: row.synced_through as LocalDate,
      }));
    },

    async searchQueryWindows(ref, query) {
      const recentStart = addDays(query.end, 1 - RECENT_QUERY_DAYS);
      const baselineStart = addDays(recentStart, -BASELINE_QUERY_DAYS);
      const inRecent = sql<boolean>`f.date >= ${recentStart}::date`;
      const recentImpressions = sql<string>`coalesce(sum(f.impressions) FILTER (WHERE ${inRecent}), 0)`;
      const rows = await withAccessScope(deps.db, { tenantId: ref.tenantId }, (trx) => {
        let select = trx
          .selectFrom('analytics.search_console_daily as f')
          .innerJoin('analytics.connections as c', (join) =>
            join.onRef('c.tenant_id', '=', 'f.tenant_id').onRef('c.id', '=', 'f.connection_id'),
          )
          .select([
            sql<string>`lower(f.query)`.as('query'),
            recentImpressions.as('recent_impressions'),
            sql<string>`coalesce(sum(f.clicks) FILTER (WHERE ${inRecent}), 0)`.as('recent_clicks'),
            sql<string>`coalesce(sum(f.impressions) FILTER (WHERE NOT ${inRecent}), 0)`.as(
              'baseline_impressions',
            ),
            sql<string>`coalesce(sum(f.clicks) FILTER (WHERE NOT ${inRecent}), 0)`.as(
              'baseline_clicks',
            ),
          ])
          .where('c.tenant_id', '=', ref.tenantId)
          .where('c.brand_id', '=', ref.brandId)
          .where('c.provider', '=', 'search_console')
          .where('c.status', '!=', 'revoked')
          .where(sql<boolean>`f.date BETWEEN ${baselineStart}::date AND ${query.end}::date`)
          .groupBy(sql`lower(f.query)`);
        select =
          query.queries === undefined
            ? select.having(recentImpressions, '>=', String(query.minRecentImpressions))
            : select.where(sql<boolean>`lower(f.query) = ANY(${[...query.queries]}::text[])`);
        return select
          .orderBy(recentImpressions, 'desc')
          .orderBy(sql`lower(f.query)`)
          .limit(query.limit)
          .execute();
      });
      return rows.map((row) => ({
        query: row.query,
        recentImpressions: Number(row.recent_impressions),
        recentClicks: Number(row.recent_clicks),
        baselineImpressions: Number(row.baseline_impressions),
        baselineClicks: Number(row.baseline_clicks),
      }));
    },

    async contentCampaignDays(ref, range, limit) {
      const rows = await withAccessScope(deps.db, { tenantId: ref.tenantId }, (trx) =>
        trx
          .selectFrom('analytics.ga4_daily as f')
          .innerJoin('analytics.connections as c', (join) =>
            join.onRef('c.tenant_id', '=', 'f.tenant_id').onRef('c.id', '=', 'f.connection_id'),
          )
          .select([
            sql<string>`f.date::text`.as('date'),
            sql<string>`lower(f.campaign)`.as('campaign'),
            sql<string>`sum(f.sessions)`.as('sessions'),
            sql<string>`sum(f.key_events)`.as('key_events'),
            sql<string>`sum(f.revenue_minor)`.as('revenue_minor'),
            'f.currency',
          ])
          .where('c.tenant_id', '=', ref.tenantId)
          .where('c.brand_id', '=', ref.brandId)
          .where('c.provider', '=', 'ga4')
          .where('c.status', '!=', 'revoked')
          .where(sql<boolean>`f.date BETWEEN ${range.from}::date AND ${range.to}::date`)
          .where(sql<boolean>`f.campaign ILIKE ${prefixPattern}`)
          .groupBy([sql`f.date`, sql`lower(f.campaign)`, 'f.currency'])
          .orderBy(sql`f.date`)
          .orderBy(sql`lower(f.campaign)`)
          .limit(limit)
          .execute(),
      );
      return rows.map((row) => ({
        date: row.date as LocalDate,
        campaign: row.campaign,
        sessions: Number(row.sessions),
        keyEvents: Number(row.key_events),
        revenueMinor: Number(row.revenue_minor),
        currency: row.currency,
      }));
    },

    async metaCampaignDays(ref, range, limit) {
      const rows = await withAccessScope(deps.db, { tenantId: ref.tenantId }, (trx) =>
        trx
          .selectFrom('analytics.meta_ads_daily as f')
          .innerJoin('analytics.connections as c', (join) =>
            join.onRef('c.tenant_id', '=', 'f.tenant_id').onRef('c.id', '=', 'f.connection_id'),
          )
          .select([
            sql<string>`f.date::text`.as('date'),
            'f.campaign_name',
            sql<string>`sum(f.leads)`.as('leads'),
            sql<string>`sum(f.spend_minor)`.as('spend_minor'),
            'f.currency',
          ])
          .where('c.tenant_id', '=', ref.tenantId)
          .where('c.brand_id', '=', ref.brandId)
          .where('c.provider', '=', 'meta_ads')
          .where('c.status', '!=', 'revoked')
          .where(sql<boolean>`f.date BETWEEN ${range.from}::date AND ${range.to}::date`)
          .where(sql<boolean>`f.campaign_name ILIKE ${`%${prefixPattern}`}`)
          .groupBy([sql`f.date`, 'f.campaign_name', 'f.currency'])
          .orderBy(sql`f.date`)
          .orderBy('f.campaign_name')
          .limit(limit)
          .execute(),
      );
      return rows.map((row) => ({
        date: row.date as LocalDate,
        campaignName: row.campaign_name,
        leads: Number(row.leads),
        spendMinor: Number(row.spend_minor),
        currency: row.currency,
      }));
    },
  };
}
