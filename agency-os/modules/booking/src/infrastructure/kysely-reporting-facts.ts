import { withAccessScope, type Database } from '@agency-os/db';
import { sql } from 'kysely';
import type { BookingReportingFacts } from '../application/reporting-facts.js';

/** Start of a Bangkok day as an instant, and the start of the day after `to` (exclusive end). */
const dayStart = (day: string) => sql<Date>`(${day}::date::timestamp AT TIME ZONE 'Asia/Bangkok')`;
const dayAfter = (day: string) =>
  sql<Date>`((${day}::date + 1)::timestamp AT TIME ZONE 'Asia/Bangkok')`;

/** Booking counts for the progress reports (ADR 0052), in the tenant's scope (RLS). */
export function createBookingReportingFacts(db: Database): BookingReportingFacts {
  return {
    activity(ref, range) {
      return withAccessScope(db, { tenantId: ref.tenantId }, async (trx) => {
        const first = await trx
          .selectNoFrom([
            sql<string | null>`(least(
              (SELECT min(created_at) FROM booking.services WHERE tenant_id = ${ref.tenantId} AND brand_id = ${ref.brandId}),
              (SELECT min(created_at) FROM booking.bookings WHERE tenant_id = ${ref.tenantId} AND brand_id = ${ref.brandId})
            ) AT TIME ZONE 'Asia/Bangkok')::date::text`.as('tracked_from'),
          ])
          .executeTakeFirstOrThrow();
        const requested = await trx
          .selectFrom('booking.bookings')
          .select(sql<string>`count(*)`.as('n'))
          .where('tenant_id', '=', ref.tenantId)
          .where('brand_id', '=', ref.brandId)
          .where('created_at', '>=', dayStart(range.from))
          .where('created_at', '<', dayAfter(range.to))
          .executeTakeFirstOrThrow();
        const completed = await trx
          .selectFrom('booking.bookings')
          .select(sql<string>`count(*)`.as('n'))
          .where('tenant_id', '=', ref.tenantId)
          .where('brand_id', '=', ref.brandId)
          .where('status', '=', 'completed')
          .where('starts_at', '>=', dayStart(range.from))
          .where('starts_at', '<', dayAfter(range.to))
          .executeTakeFirstOrThrow();
        return {
          trackedFrom: first.tracked_from,
          requested: Number(requested.n),
          completed: Number(completed.n),
        };
      });
    },
  };
}
