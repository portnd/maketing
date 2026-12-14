import { withAccessScope, type Database } from '@agency-os/db';
import { sql } from 'kysely';
import type { ContentReportingFacts } from '../application/reporting-facts.js';

/** Start of a Bangkok day as an instant, and the start of the day after `to` (exclusive end). */
const dayStart = (day: string) => sql<Date>`(${day}::date::timestamp AT TIME ZONE 'Asia/Bangkok')`;
const dayAfter = (day: string) =>
  sql<Date>`((${day}::date + 1)::timestamp AT TIME ZONE 'Asia/Bangkok')`;

/** Content counts for the progress reports (ADR 0052), in the tenant's scope (RLS). */
export function createContentReportingFacts(db: Database): ContentReportingFacts {
  return {
    activity(ref, range) {
      return withAccessScope(db, { tenantId: ref.tenantId }, async (trx) => {
        const row = await trx
          .selectFrom('content.items')
          .select([
            sql<
              string | null
            >`(least(min(created_at), min(published_at)) AT TIME ZONE 'Asia/Bangkok')::date::text`.as(
              'tracked_from',
            ),
            sql<string>`count(*) FILTER (WHERE published_at >= ${dayStart(range.from)} AND published_at < ${dayAfter(range.to)})`.as(
              'published',
            ),
          ])
          .where('tenant_id', '=', ref.tenantId)
          .where('brand_id', '=', ref.brandId)
          .executeTakeFirstOrThrow();
        return { trackedFrom: row.tracked_from, published: Number(row.published) };
      });
    },
  };
}
