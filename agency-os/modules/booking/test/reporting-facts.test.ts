/** Booking counts for the progress reports (ADR 0052) against PostgreSQL 17. */
import type { Database } from '@agency-os/db';
import { ManualClock, withClient } from '@agency-os/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createBookingReportingFacts } from '../src/infrastructure/kysely-reporting-facts.js';
import {
  ACTOR,
  adminUrl,
  appUrl,
  bookableBrand,
  database,
  expectOk,
  newBrand,
  services,
  type Services,
} from './support.js';

describe('booking reporting facts', () => {
  let db: Database;
  let svc: Services;
  const clock = new ManualClock('2026-12-01T00:00:00Z');

  beforeAll(() => {
    db = database(appUrl, 'booking-reporting-facts');
    svc = services(db, clock);
  });
  afterAll(async () => {
    await db.destroy();
  });

  it('knows nothing before the brand sets up a service', async () => {
    const scope = await newBrand();
    expect(
      await createBookingReportingFacts(db).activity(scope, {
        from: '2026-12-01',
        to: '2026-12-07',
      }),
    ).toEqual({
      trackedFrom: null,
      requested: 0,
      completed: 0,
    });
  });

  it('counts requests by when they were made and completions by session day', async () => {
    const brand = await bookableBrand(svc);
    const book = async (startsAt: string) =>
      expectOk(
        await svc.bookings.requestBooking(
          brand.scope,
          {
            serviceId: brand.service.id,
            areaId: brand.area.id,
            providerId: brand.provider.id,
            startsAt: new Date(startsAt),
            channel: 'line',
          },
          ACTOR,
        ),
      );
    const customerId = expectOk(
      await svc.customers.createCustomer(
        brand.scope,
        { name: 'Somchai', phone: '0812345678' },
        ACTOR,
      ),
    ).id;
    // Monday 7 and Tuesday 8 Dec, 10:00 Bangkok.
    const monday = await book('2026-12-07T03:00:00Z');
    const tuesday = await book('2026-12-08T03:00:00Z');
    for (const booking of [monday, tuesday]) {
      expectOk(await svc.bookings.confirm(brand.scope, booking.id, { customerId }, ACTOR));
    }
    clock.set('2026-12-08T06:00:00Z');
    for (const booking of [monday, tuesday]) {
      expectOk(await svc.bookings.complete(brand.scope, booking.id, ACTOR));
    }
    // Pin the request times: 23:30 on 30 Nov and 00:30 on 1 Dec in Bangkok.
    await withClient(adminUrl, async (client) => {
      await client.query('UPDATE booking.services SET created_at = $2 WHERE id = $1', [
        brand.service.id,
        '2026-11-20T03:00:00Z',
      ]);
      await client.query('UPDATE booking.bookings SET created_at = $2 WHERE id = $1', [
        monday.id,
        '2026-11-30T16:30:00Z',
      ]);
      await client.query('UPDATE booking.bookings SET created_at = $2 WHERE id = $1', [
        tuesday.id,
        '2026-11-30T17:30:00Z',
      ]);
    });
    const facts = createBookingReportingFacts(db);
    expect(await facts.activity(brand.scope, { from: '2026-12-01', to: '2026-12-07' })).toEqual({
      trackedFrom: '2026-11-20',
      requested: 1,
      completed: 1,
    });
    expect(
      await facts.activity(brand.scope, { from: '2026-11-24', to: '2026-12-31' }),
    ).toMatchObject({
      requested: 2,
      completed: 2,
    });
  });
});
