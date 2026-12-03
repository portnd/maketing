import { withAccessScope, type Database } from '@agency-os/db';
import { sql } from 'kysely';
import type {
  AudienceDataStore,
  DimensionTotals,
  DateRange,
} from '../application/audience-data.js';
import type { BrandRef } from '../application/connections-service.js';

type Provider = 'search_console' | 'ga4' | 'meta_ads';

/** Owned-audience reads (ADR 0035 §2) on PostgreSQL, as agency_app in the tenant's scope. */
export function createAudienceDataStore(deps: { readonly db: Database }): AudienceDataStore {
  const inRange = (range: DateRange) =>
    sql<boolean>`f.date BETWEEN ${range.from}::date AND ${range.to}::date`;

  // Every read takes the brand's connections of one provider that are not revoked, as reports do.
  async function dimension(
    ref: BrandRef,
    range: DateRange,
    column: 'channel_group' | 'device' | 'landing_page',
    limit: number,
  ): Promise<DimensionTotals[]> {
    const rows = await withAccessScope(deps.db, { tenantId: ref.tenantId }, (trx) =>
      trx
        .selectFrom('analytics.ga4_daily as f')
        .innerJoin('analytics.connections as c', (join) =>
          join.onRef('c.tenant_id', '=', 'f.tenant_id').onRef('c.id', '=', 'f.connection_id'),
        )
        .select([
          sql<string>`f.${sql.ref(column)}`.as('value'),
          sql<string>`sum(f.sessions)`.as('sessions'),
          sql<string>`sum(f.key_events)`.as('key_events'),
        ])
        .where('c.tenant_id', '=', ref.tenantId)
        .where('c.brand_id', '=', ref.brandId)
        .where('c.provider', '=', 'ga4' satisfies Provider)
        .where('c.status', '!=', 'revoked')
        .where(inRange(range))
        .groupBy(sql`f.${sql.ref(column)}`)
        .orderBy(sql`sum(f.sessions)`, 'desc')
        .orderBy(sql`f.${sql.ref(column)}`)
        .limit(limit)
        .execute(),
    );
    return rows.map((row) => ({
      value: row.value,
      sessions: Number(row.sessions),
      keyEvents: Number(row.key_events),
    }));
  }

  return {
    async searchQueries(ref, range, limit) {
      const rows = await withAccessScope(deps.db, { tenantId: ref.tenantId }, (trx) =>
        trx
          .selectFrom('analytics.search_console_daily as f')
          .innerJoin('analytics.connections as c', (join) =>
            join.onRef('c.tenant_id', '=', 'f.tenant_id').onRef('c.id', '=', 'f.connection_id'),
          )
          .select([
            sql<string>`lower(f.query)`.as('query'),
            sql<string>`sum(f.impressions)`.as('impressions'),
            sql<string>`sum(f.clicks)`.as('clicks'),
          ])
          .where('c.tenant_id', '=', ref.tenantId)
          .where('c.brand_id', '=', ref.brandId)
          .where('c.provider', '=', 'search_console' satisfies Provider)
          .where('c.status', '!=', 'revoked')
          .where(inRange(range))
          .groupBy(sql`lower(f.query)`)
          .orderBy(sql`sum(f.impressions)`, 'desc')
          .orderBy(sql`lower(f.query)`)
          .limit(limit)
          .execute(),
      );
      return rows.map((row) => ({
        query: row.query,
        impressions: Number(row.impressions),
        clicks: Number(row.clicks),
      }));
    },

    async ga4Breakdown(ref, range, limit) {
      const [channels, devices, landingPages] = await Promise.all([
        dimension(ref, range, 'channel_group', limit),
        dimension(ref, range, 'device', limit),
        dimension(ref, range, 'landing_page', limit),
      ]);
      return { channels, devices, landingPages };
    },

    async metaCampaigns(ref, range, limit) {
      const rows = await withAccessScope(deps.db, { tenantId: ref.tenantId }, (trx) =>
        trx
          .selectFrom('analytics.meta_ads_daily as f')
          .innerJoin('analytics.connections as c', (join) =>
            join.onRef('c.tenant_id', '=', 'f.tenant_id').onRef('c.id', '=', 'f.connection_id'),
          )
          .select([
            'f.campaign_name',
            'f.currency',
            sql<string>`sum(f.impressions)`.as('impressions'),
            sql<string>`sum(f.clicks)`.as('clicks'),
            sql<string>`sum(f.leads)`.as('leads'),
            sql<string>`sum(f.spend_minor)`.as('spend_minor'),
          ])
          .where('c.tenant_id', '=', ref.tenantId)
          .where('c.brand_id', '=', ref.brandId)
          .where('c.provider', '=', 'meta_ads' satisfies Provider)
          .where('c.status', '!=', 'revoked')
          .where(inRange(range))
          .groupBy(['f.campaign_name', 'f.currency'])
          .orderBy(sql`sum(f.spend_minor)`, 'desc')
          .orderBy('f.campaign_name')
          .limit(limit)
          .execute(),
      );
      return rows.map((row) => ({
        campaignName: row.campaign_name,
        impressions: Number(row.impressions),
        clicks: Number(row.clicks),
        leads: Number(row.leads),
        spendMinor: Number(row.spend_minor),
        currency: row.currency,
      }));
    },
  };
}
