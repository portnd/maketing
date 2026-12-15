import { withAccessScope, type Database } from '@agency-os/db';
import { sql } from 'kysely';
import type { PipelineReportingFacts } from '../application/reporting-facts.js';

/** Start of a Bangkok day as an instant, and the start of the day after `to` (exclusive end). */
const dayStart = (day: string) => sql<Date>`(${day}::date::timestamp AT TIME ZONE 'Asia/Bangkok')`;
const dayAfter = (day: string) =>
  sql<Date>`((${day}::date + 1)::timestamp AT TIME ZONE 'Asia/Bangkok')`;

/** Pipeline aggregates for the progress reports (ADR 0052), in the tenant's scope (RLS). */
export function createPipelineReportingFacts(db: Database): PipelineReportingFacts {
  return {
    activity(ref, range) {
      return withAccessScope(db, { tenantId: ref.tenantId }, async (trx) => {
        const first = await trx
          .selectNoFrom([
            sql<string | null>`(least(
              (SELECT min(created_at) FROM pipeline.accounts WHERE tenant_id = ${ref.tenantId} AND brand_id = ${ref.brandId}),
              (SELECT min(created_at) FROM pipeline.deals WHERE tenant_id = ${ref.tenantId} AND brand_id = ${ref.brandId})
            ) AT TIME ZONE 'Asia/Bangkok')::date::text`.as('tracked_from'),
          ])
          .executeTakeFirstOrThrow();
        const created = await trx
          .selectFrom('pipeline.deals')
          .select(sql<string>`count(*)`.as('deals'))
          .where('tenant_id', '=', ref.tenantId)
          .where('brand_id', '=', ref.brandId)
          .where('created_at', '>=', dayStart(range.from))
          .where('created_at', '<', dayAfter(range.to))
          .executeTakeFirstOrThrow();
        const won = await trx
          .selectFrom('pipeline.deals')
          .select([
            'currency',
            sql<string>`count(*)`.as('deals'),
            sql<string>`sum(value_minor)`.as('value_minor'),
          ])
          .where('tenant_id', '=', ref.tenantId)
          .where('brand_id', '=', ref.brandId)
          .where('stage', '=', 'won')
          .where('stage_changed_at', '>=', dayStart(range.from))
          .where('stage_changed_at', '<', dayAfter(range.to))
          .groupBy('currency')
          .orderBy('currency')
          .execute();
        return {
          trackedFrom: first.tracked_from,
          dealsCreated: Number(created.deals),
          won: won.map((row) => ({
            currency: row.currency,
            deals: Number(row.deals),
            valueMinor: Number(row.value_minor),
          })),
        };
      });
    },
  };
}
