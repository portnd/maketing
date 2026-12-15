import { withAccessScope, type Database } from '@agency-os/db';
import { sql } from 'kysely';
import type { LocalSearchReportingFacts } from '../application/reporting-facts.js';

/** Local Search aggregates for the progress reports (ADR 0052), in the tenant's scope (RLS). */
export function createLocalSearchReportingFacts(db: Database): LocalSearchReportingFacts {
  return {
    async reviewActivity(ref, range) {
      const row = await withAccessScope(db, { tenantId: ref.tenantId }, (trx) =>
        trx
          .selectFrom('local_search.reviews')
          .select([
            sql<string | null>`min(reviewed_on)::text`.as('first_reviewed_on'),
            sql<string | null>`(max(created_at) AT TIME ZONE 'Asia/Bangkok')::date::text`.as(
              'last_imported_on',
            ),
            sql<string>`count(*) FILTER (WHERE reviewed_on BETWEEN ${range.from}::date AND ${range.to}::date)`.as(
              'in_range',
            ),
          ])
          .where('tenant_id', '=', ref.tenantId)
          .where('brand_id', '=', ref.brandId)
          .executeTakeFirstOrThrow(),
      );
      return {
        firstReviewedOn: row.first_reviewed_on,
        lastImportedOn: row.last_imported_on,
        reviewsInRange: Number(row.in_range),
      };
    },

    async latestSnapshots(ref, window) {
      const rows = await withAccessScope(db, { tenantId: ref.tenantId }, (trx) =>
        trx
          .selectFrom('local_search.rating_snapshots')
          .distinctOn('location_id')
          .select([
            'location_id',
            sql<string>`captured_on::text`.as('captured_on'),
            sql<string>`rating_x100::text`.as('rating_x100'),
            sql<string>`review_count::text`.as('review_count'),
          ])
          .where('tenant_id', '=', ref.tenantId)
          .where('brand_id', '=', ref.brandId)
          .where(sql<boolean>`captured_on BETWEEN ${window.from}::date AND ${window.to}::date`)
          .orderBy('location_id')
          .orderBy('captured_on', 'desc')
          .execute(),
      );
      return rows.map((row) => ({
        locationId: row.location_id,
        capturedOn: row.captured_on,
        ratingX100: Number(row.rating_x100),
        reviewCount: Number(row.review_count),
      }));
    },
  };
}
