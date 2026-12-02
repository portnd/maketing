import { withAccessScope, type Database } from '@agency-os/db';
import { sql } from 'kysely';
import type { MetaAdsReportStore } from '../application/meta-ads-report.js';
import type { LocalDate } from '../domain/local-date.js';

/**
 * Reads analytics.meta_ads_daily with its connection's ad account as agency_app, in the tenant's
 * scope (RLS). The table rather than the analytics_read view, whose columns are all nullable to
 * the type generator. Each of the brand's connections is a range scan on the primary key
 * (tenant_id, connection_id, date, …).
 */
export function createMetaAdsReportStore(deps: { readonly db: Database }): MetaAdsReportStore {
  return {
    async metaAdsDaily(ref, range, limit) {
      const rows = await withAccessScope(deps.db, { tenantId: ref.tenantId }, (trx) =>
        trx
          .selectFrom('analytics.meta_ads_daily as f')
          .innerJoin('analytics.connections as c', (join) =>
            join.onRef('c.tenant_id', '=', 'f.tenant_id').onRef('c.id', '=', 'f.connection_id'),
          )
          .select([
            sql<string>`f.date::text`.as('date'),
            'c.external_account',
            'f.campaign_id',
            'f.campaign_name',
            'f.impressions',
            'f.clicks',
            'f.spend_minor',
            'f.currency',
            'f.leads',
            'f.purchases',
            'f.purchase_value_minor',
          ])
          .where('c.brand_id', '=', ref.brandId)
          .where(sql<boolean>`f.date BETWEEN ${range.from}::date AND ${range.to}::date`)
          .orderBy('f.date')
          .orderBy('f.campaign_name')
          .orderBy('f.campaign_id')
          .orderBy('c.external_account')
          .limit(limit)
          .execute(),
      );
      return rows.map((row) => ({
        date: row.date as LocalDate,
        adAccount: row.external_account,
        campaignId: row.campaign_id,
        campaignName: row.campaign_name,
        impressions: Number(row.impressions),
        clicks: Number(row.clicks),
        spendMinor: Number(row.spend_minor),
        currency: row.currency,
        leads: Number(row.leads),
        purchases: Number(row.purchases),
        purchaseValueMinor: Number(row.purchase_value_minor),
      }));
    },
  };
}
