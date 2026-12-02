/**
 * Bookings against PostgreSQL 17: availability from real schedules, the request → confirm →
 * complete lifecycle with audit and outbox, and no double booking, enforced by the exclusion
 * constraint even when requests race.
 */
import type { Database } from '@agency-os/db';
import { ManualClock, withClient } from '@agency-os/testing';
import fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { overlaps } from '../src/domain/availability.js';
import type { BookingId, CustomerId } from '../src/domain/ids.js';
import type { LocalDate } from '../src/domain/zoned-time.js';
import {
  ACTOR,
  adminUrl,
  appUrl,
  bookableBrand,
  count,
  database,
  expectOk,
  ids,
  services,
  type Services,
} from './support.js';

/** Monday 2026-12-07 in Bangkok: 09:00 is 02:00 UTC. */
const MONDAY_10AM = new Date('2026-12-07T03:00:00Z');
const day = (value: string) => value as LocalDate;

describe('booking service (PostgreSQL)', () => {
  let db: Database;
  let svc: Services;
  const clock = new ManualClock('2026-12-01T00:00:00Z');

  beforeAll(() => {
    db = database(appUrl, 'booking-tests');
    svc = services(db, clock);
  });

  afterAll(async () => {
    await db.destroy();
  });

  const events = (tenantId: string) =>
    withClient(adminUrl, async (client) => {
      const result = await client.query<{ event_type: string; payload: Record<string, unknown> }>(
        'SELECT event_type, payload FROM core.outbox_events WHERE tenant_id = $1 ORDER BY id',
        [tenantId],
      );
      return result.rows;
    });

  async function customer(brand: Awaited<ReturnType<typeof bookableBrand>>): Promise<CustomerId> {
    return expectOk(
      await svc.customers.createCustomer(
        brand.scope,
        { name: 'Somchai', phone: '0812345678' },
        ACTOR,
      ),
    ).id;
  }

  const request = (
    brand: Awaited<ReturnType<typeof bookableBrand>>,
    startsAt = MONDAY_10AM,
    patch = {},
  ) =>
    svc.bookings.requestBooking(
      brand.scope,
      {
        serviceId: brand.service.id,
        areaId: brand.area.id,
        providerId: brand.provider.id,
        startsAt,
        channel: 'console',
        ...patch,
      },
      ACTOR,
    );

  describe('availability', () => {
    it('offers the provider’s free slots and leaves out booked and off time', async () => {
      const brand = await bookableBrand(svc);
      const query = {
        serviceId: brand.service.id,
        areaId: brand.area.id,
        from: day('2026-12-07'),
        to: day('2026-12-07'),
      };
      const before = expectOk(await svc.bookings.findAvailability(brand.scope, query));
      // 09:30 … 16:15 every 15 minutes (travel 30 + 60 + buffer 15 + travel 30 inside 09–18).
      expect(before).toHaveLength(28);
      expect(before[0]).toEqual({
        providerId: brand.provider.id,
        startsAt: new Date('2026-12-07T02:30:00Z'),
        endsAt: new Date('2026-12-07T03:30:00Z'),
      });

      const booked = expectOk(await request(brand));
      expectOk(
        await svc.catalogue.addTimeOff(
          brand.scope,
          brand.provider.id,
          { startsAt: new Date('2026-12-07T07:00:00Z'), endsAt: new Date('2026-12-07T11:00:00Z') },
          ACTOR,
        ),
      );
      const after = expectOk(await svc.bookings.findAvailability(brand.scope, query));
      expect(after.length).toBeLessThan(before.length);
      for (const slot of after) {
        const blocked = {
          start: new Date(slot.startsAt.getTime() - 30 * 60_000),
          end: new Date(slot.endsAt.getTime() + 45 * 60_000),
        };
        expect(overlaps(blocked, booked.blocked)).toBe(false);
        expect(blocked.end.getTime()).toBeLessThanOrEqual(
          new Date('2026-12-07T07:00:00Z').getTime(),
        );
      }
    });

    it('filters by provider and answers nothing when no one delivers the service', async () => {
      const brand = await bookableBrand(svc);
      const base = {
        serviceId: brand.service.id,
        areaId: brand.area.id,
        from: day('2026-12-07'),
        to: day('2026-12-08'),
      };
      expect(
        expectOk(
          await svc.bookings.findAvailability(brand.scope, {
            ...base,
            providerId: ids.next<'ProviderId'>(),
          }),
        ),
      ).toEqual([]);
      expectOk(
        await svc.catalogue.updateProvider(
          brand.scope,
          brand.provider.id,
          { displayName: 'Ploy', active: false, serviceIds: [brand.service.id] },
          ACTOR,
        ),
      );
      expect(expectOk(await svc.bookings.findAvailability(brand.scope, base))).toEqual([]);
    });

    it('refuses a backwards or too long range, and inactive or unknown services and areas', async () => {
      const brand = await bookableBrand(svc);
      const base = { serviceId: brand.service.id, areaId: brand.area.id };
      expect(
        await svc.bookings.findAvailability(brand.scope, {
          ...base,
          from: day('2026-12-08'),
          to: day('2026-12-07'),
        }),
      ).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
      expect(
        await svc.bookings.findAvailability(brand.scope, {
          ...base,
          from: day('2026-12-01'),
          to: day('2026-12-15'),
        }),
      ).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
      expect(
        await svc.bookings.findAvailability(brand.scope, {
          ...base,
          areaId: ids.next<'AreaId'>(),
          from: day('2026-12-07'),
          to: day('2026-12-07'),
        }),
      ).toMatchObject({ ok: false, error: { details: { field: 'areaId' } } });
      expect(
        await svc.bookings.findAvailability(brand.scope, {
          ...base,
          serviceId: ids.next<'ServiceId'>(),
          from: day('2026-12-07'),
          to: day('2026-12-07'),
        }),
      ).toMatchObject({ ok: false, error: { details: { field: 'serviceId' } } });
    });
  });

  describe('lifecycle', () => {
    it('requests, confirms with a customer and completes, with audit and outbox events', async () => {
      const brand = await bookableBrand(svc);
      const requested = expectOk(
        await request(brand, MONDAY_10AM, { notes: '  quiet room please ' }),
      );
      expect(requested).toMatchObject({
        status: 'requested',
        channel: 'console',
        customerId: null,
        notes: 'quiet room please',
        priceMinor: 350_000,
        currency: 'THB',
        startsAt: MONDAY_10AM,
        endsAt: new Date('2026-12-07T04:00:00Z'),
        blocked: { start: new Date('2026-12-07T02:30:00Z'), end: new Date('2026-12-07T04:45:00Z') },
        cancellation: null,
        createdBy: ACTOR,
      });

      expect(await svc.bookings.confirm(brand.scope, requested.id, {}, ACTOR)).toMatchObject({
        ok: false,
        error: { details: { field: 'customerId' } },
      });
      const customerId = await customer(brand);
      const confirmed = expectOk(
        await svc.bookings.confirm(brand.scope, requested.id, { customerId }, ACTOR),
      );
      expect(confirmed).toMatchObject({ status: 'confirmed', customerId });
      expect(await svc.bookings.complete(brand.scope, requested.id, ACTOR)).toMatchObject({
        ok: false,
        error: { code: 'CONFLICT' },
      });

      clock.set('2026-12-07T04:00:00Z');
      try {
        const completed = expectOk(await svc.bookings.complete(brand.scope, requested.id, ACTOR));
        expect(completed.status).toBe('completed');
      } finally {
        clock.set('2026-12-01T00:00:00Z');
      }
      expect(await svc.bookings.getBooking(brand.scope, requested.id)).toMatchObject({
        ok: true,
        value: { status: 'completed' },
      });
      expect(await events(brand.scope.tenantId)).toEqual([
        {
          event_type: 'booking.requested',
          payload: { bookingId: requested.id, brandId: brand.scope.brandId },
        },
        {
          event_type: 'booking.confirmed',
          payload: { bookingId: requested.id, brandId: brand.scope.brandId },
        },
        {
          event_type: 'booking.completed',
          payload: { bookingId: requested.id, brandId: brand.scope.brandId },
        },
      ]);
      expect(
        await count(
          "SELECT count(*)::int AS n FROM core.audit_events WHERE tenant_id = $1 AND action LIKE 'booking.booking_%'",
          [brand.scope.tenantId],
        ),
      ).toBe(3);
    });

    it('marks a no-show after the start', async () => {
      const brand = await bookableBrand(svc);
      const customerId = await customer(brand);
      const booking = expectOk(await request(brand, MONDAY_10AM, { customerId }));
      expectOk(await svc.bookings.confirm(brand.scope, booking.id, {}, ACTOR));
      clock.set('2026-12-07T05:00:00Z');
      try {
        expect(await svc.bookings.markNoShow(brand.scope, booking.id, ACTOR)).toMatchObject({
          ok: true,
          value: { status: 'no_show' },
        });
      } finally {
        clock.set('2026-12-01T00:00:00Z');
      }
      expect((await events(brand.scope.tenantId)).map((e) => e.event_type)).toContain(
        'booking.no_show',
      );
    });

    it('cancels with a reason and flags a late cancellation by the brand’s policy', async () => {
      const brand = await bookableBrand(svc);
      expectOk(
        await svc.catalogue.updateSettings(brand.scope, { lateCancellationHours: 48 }, ACTOR),
      );
      const early = expectOk(await request(brand, MONDAY_10AM));
      const cancelled = expectOk(
        await svc.bookings.cancel(brand.scope, early.id, 'customer_request', ACTOR),
      );
      expect(cancelled.status).toBe('cancelled');
      expect(cancelled.cancellation).toEqual({
        reason: 'customer_request',
        at: clock.now(),
        late: false,
      });

      const late = expectOk(await request(brand, new Date('2026-12-02T03:00:00Z')));
      expect(
        expectOk(await svc.bookings.cancel(brand.scope, late.id, 'emergency', ACTOR)).cancellation
          ?.late,
      ).toBe(true);
      expect(await svc.bookings.cancel(brand.scope, late.id, 'emergency', ACTOR)).toMatchObject({
        ok: false,
        error: { code: 'CONFLICT' },
      });
      expect(
        await svc.bookings.cancel(brand.scope, late.id, 'bored' as 'other', ACTOR),
      ).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
    });

    it('frees the provider’s time when a booking is cancelled', async () => {
      const brand = await bookableBrand(svc);
      const first = expectOk(await request(brand));
      expect(await request(brand)).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
      expectOk(await svc.bookings.cancel(brand.scope, first.id, 'duplicate', ACTOR));
      expectOk(await request(brand));
    });

    it('reschedules to a free time or another provider, and refuses a taken one', async () => {
      const brand = await bookableBrand(svc);
      const booking = expectOk(await request(brand));
      const moved = expectOk(
        await svc.bookings.reschedule(
          brand.scope,
          booking.id,
          { startsAt: new Date('2026-12-07T06:00:00Z') },
          ACTOR,
        ),
      );
      expect(moved).toMatchObject({
        startsAt: new Date('2026-12-07T06:00:00Z'),
        endsAt: new Date('2026-12-07T07:00:00Z'),
        blocked: { start: new Date('2026-12-07T05:30:00Z'), end: new Date('2026-12-07T07:45:00Z') },
      });
      // Moving onto (part of) its own old time is fine: it does not collide with itself.
      expectOk(
        await svc.bookings.reschedule(
          brand.scope,
          booking.id,
          { startsAt: new Date('2026-12-07T06:15:00Z') },
          ACTOR,
        ),
      );
      const other = expectOk(await request(brand, MONDAY_10AM));
      expect(
        await svc.bookings.reschedule(
          brand.scope,
          other.id,
          { startsAt: new Date('2026-12-07T06:00:00Z') },
          ACTOR,
        ),
      ).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });

      const second = expectOk(
        await svc.catalogue.createProvider(
          brand.scope,
          { displayName: 'Nok', active: true, serviceIds: [brand.service.id] },
          ACTOR,
        ),
      );
      expectOk(
        await svc.catalogue.replaceWeeklyHours(
          brand.scope,
          second.id,
          [{ weekday: 1, startMinute: 540, endMinute: 1080 }],
          ACTOR,
        ),
      );
      expect(
        expectOk(
          await svc.bookings.reschedule(
            brand.scope,
            other.id,
            { startsAt: new Date('2026-12-07T06:00:00Z'), providerId: second.id },
            ACTOR,
          ),
        ).providerId,
      ).toBe(second.id);
      expect(
        (await events(brand.scope.tenantId)).filter((e) => e.event_type === 'booking.rescheduled'),
      ).toHaveLength(3);

      expectOk(await svc.bookings.cancel(brand.scope, booking.id, 'other', ACTOR));
      expect(
        await svc.bookings.reschedule(brand.scope, booking.id, { startsAt: MONDAY_10AM }, ACTOR),
      ).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
      expect(
        await svc.bookings.reschedule(
          brand.scope,
          ids.next<'BookingId'>(),
          { startsAt: MONDAY_10AM },
          ACTOR,
        ),
      ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    });

    it.each([
      ['outside working hours', new Date('2026-12-07T01:00:00Z'), 'outside_hours'],
      ['on a weekend', new Date('2026-12-12T03:00:00Z'), 'outside_hours'],
      ['in the past', new Date('2026-11-30T03:00:00Z'), 'in_past'],
      ['off the 5-minute grid', new Date('2026-12-07T03:01:00Z'), 'misaligned'],
    ])('refuses a request %s', async (_case, startsAt, reason) => {
      const brand = await bookableBrand(svc);
      expect(await request(brand, startsAt)).toMatchObject({
        ok: false,
        error: { code: 'VALIDATION_FAILED', details: { reason } },
      });
    });

    it('refuses unknown references, a provider who does not deliver the service, bad channels and notes', async () => {
      const brand = await bookableBrand(svc);
      expect(
        await request(brand, MONDAY_10AM, { customerId: ids.next<'CustomerId'>() }),
      ).toMatchObject({
        ok: false,
        error: { details: { field: 'customerId' } },
      });
      expect(
        await request(brand, MONDAY_10AM, { providerId: ids.next<'ProviderId'>() }),
      ).toMatchObject({
        ok: false,
        error: { details: { field: 'providerId' } },
      });
      const idle = expectOk(
        await svc.catalogue.createProvider(
          brand.scope,
          { displayName: 'Idle', active: true, serviceIds: [] },
          ACTOR,
        ),
      );
      expect(await request(brand, MONDAY_10AM, { providerId: idle.id })).toMatchObject({
        ok: false,
        error: { details: { field: 'providerId' } },
      });
      expect(await request(brand, MONDAY_10AM, { channel: 'fax' })).toMatchObject({
        ok: false,
        error: { details: { field: 'channel' } },
      });
      expect(await request(brand, MONDAY_10AM, { notes: 'x'.repeat(2001) })).toMatchObject({
        ok: false,
        error: { details: { field: 'notes' } },
      });
      expect(
        await svc.bookings.confirm(brand.scope, ids.next<'BookingId'>(), {}, ACTOR),
      ).toMatchObject({
        ok: false,
        error: { code: 'NOT_FOUND' },
      });
      const booking = expectOk(await request(brand));
      expect(
        await svc.bookings.confirm(
          brand.scope,
          booking.id,
          { customerId: ids.next<'CustomerId'>() },
          ACTOR,
        ),
      ).toMatchObject({ ok: false, error: { details: { field: 'customerId' } } });
      expect(await svc.bookings.getBooking(brand.scope, ids.next<'BookingId'>())).toMatchObject({
        ok: false,
        error: { code: 'NOT_FOUND' },
      });
    });
  });

  describe('list', () => {
    it('pages by start time and filters by status and provider', async () => {
      const brand = await bookableBrand(svc);
      const starts = ['2026-12-07T03:00:00Z', '2026-12-07T06:00:00Z', '2026-12-08T03:00:00Z'];
      const made = [];
      for (const start of starts) made.push(expectOk(await request(brand, new Date(start))));
      expectOk(
        await svc.bookings.cancel(brand.scope, made[1]?.id ?? ('' as BookingId), 'other', ACTOR),
      );
      const window = {
        from: new Date('2026-12-06T17:00:00Z'),
        to: new Date('2026-12-08T17:00:00Z'),
      };

      const first = expectOk(await svc.bookings.listBookings(brand.scope, window, { limit: 2 }));
      expect(first.items.map((b) => b.id)).toEqual([made[0]?.id, made[1]?.id]);
      expect(first.next).toBeDefined();
      const second = expectOk(
        await svc.bookings.listBookings(brand.scope, window, {
          limit: 2,
          ...(first.next !== undefined && { after: first.next }),
        }),
      );
      expect(second).toEqual({ items: [made[2]] });

      const open = expectOk(
        await svc.bookings.listBookings(
          brand.scope,
          { ...window, statuses: ['requested'] },
          { limit: 10 },
        ),
      );
      expect(open.items).toHaveLength(2);
      const nobody = expectOk(
        await svc.bookings.listBookings(
          brand.scope,
          { ...window, providerId: ids.next<'ProviderId'>() },
          { limit: 10 },
        ),
      );
      expect(nobody.items).toEqual([]);
    });

    it('refuses an empty or over-long range', async () => {
      const brand = await bookableBrand(svc);
      const from = new Date('2026-12-07T00:00:00Z');
      expect(
        await svc.bookings.listBookings(brand.scope, { from, to: from }, { limit: 10 }),
      ).toMatchObject({
        ok: false,
      });
      expect(
        await svc.bookings.listBookings(
          brand.scope,
          { from, to: new Date('2027-03-01T00:00:00Z') },
          { limit: 10 },
        ),
      ).toMatchObject({ ok: false });
    });
  });

  describe('no double booking', () => {
    it('is enforced by the database itself: an overlapping insert fails with 23P01', async () => {
      const brand = await bookableBrand(svc);
      const booking = expectOk(await request(brand));
      const attempt = withClient(adminUrl, (client) =>
        client.query(
          `INSERT INTO booking.bookings (id, tenant_id, brand_id, service_id, provider_id, area_id,
             starts_at, ends_at, blocked, channel, price_minor, currency, created_by_type, created_by_id)
           VALUES ($1, $2, $3, $4, $5, $6, '2026-12-07T04:30:00Z', '2026-12-07T05:30:00Z',
             tstzrange('2026-12-07T04:00:00Z', '2026-12-07T06:00:00Z', '[)'), 'console', 0, 'THB', 'system', 'test')`,
          [
            ids.next(),
            brand.scope.tenantId,
            brand.scope.brandId,
            brand.service.id,
            brand.provider.id,
            brand.area.id,
          ],
        ),
      );
      await expect(attempt).rejects.toMatchObject({
        code: '23P01',
        constraint: 'bookings_no_overlap',
      });
      expect(booking.status).toBe('requested');
    });

    it('lets the same time go to another provider, and a cancelled booking hold nothing', async () => {
      const brand = await bookableBrand(svc);
      const insert = (providerId: string, status: string) =>
        withClient(adminUrl, (client) =>
          client.query(
            `INSERT INTO booking.bookings (id, tenant_id, brand_id, service_id, provider_id, area_id,
               starts_at, ends_at, blocked, status, channel, price_minor, currency, created_by_type, created_by_id,
               cancellation_reason, cancelled_at, late_cancellation)
             VALUES ($1, $2, $3, $4, $5, $6, '2026-12-09T03:00:00Z', '2026-12-09T04:00:00Z',
               tstzrange('2026-12-09T02:30:00Z', '2026-12-09T04:45:00Z', '[)'), $7, 'console', 0, 'THB', 'system', 'test',
               CASE WHEN $7 = 'cancelled' THEN 'other' END, CASE WHEN $7 = 'cancelled' THEN now() END,
               CASE WHEN $7 = 'cancelled' THEN false END)`,
            [
              ids.next(),
              brand.scope.tenantId,
              brand.scope.brandId,
              brand.service.id,
              providerId,
              brand.area.id,
              status,
            ],
          ),
        );
      await insert(brand.provider.id, 'cancelled');
      await insert(brand.provider.id, 'requested');
      const other = expectOk(
        await svc.catalogue.createProvider(
          brand.scope,
          { displayName: 'Nok', active: true, serviceIds: [] },
          ACTOR,
        ),
      );
      await insert(other.id, 'requested');
      expect(
        await count('SELECT count(*)::int AS n FROM booking.bookings WHERE tenant_id = $1', [
          brand.scope.tenantId,
        ]),
      ).toBe(3);
    });

    it('never stores overlapping bookings, however requests race (property)', async () => {
      // Each run: a fresh brand, then a burst of concurrent requests at random quarter hours on
      // one Monday. Whatever wins, the provider's active bookings never overlap, and every loser
      // was refused with CONFLICT (never a half-written booking or an unexpected error).
      await fc.assert(
        fc.asyncProperty(
          fc.array(fc.integer({ min: 0, max: 27 }), { minLength: 2, maxLength: 12 }),
          async (quarters) => {
            const brand = await bookableBrand(svc);
            const results = await Promise.all(
              quarters.map((quarter) =>
                request(
                  brand,
                  new Date(new Date('2026-12-07T02:30:00Z').getTime() + quarter * 15 * 60_000),
                ),
              ),
            );
            const refusals = results.flatMap((result) => (result.ok ? [] : [result.error.code]));
            expect(refusals.every((code) => code === 'CONFLICT')).toBe(true);
            const stored = await withClient(adminUrl, async (client) => {
              const rows = await client.query<{ start: Date; end: Date }>(
                `SELECT lower(blocked) AS start, upper(blocked) AS end FROM booking.bookings
                  WHERE tenant_id = $1 AND status <> 'cancelled' ORDER BY lower(blocked)`,
                [brand.scope.tenantId],
              );
              return rows.rows;
            });
            expect(stored.length).toBe(results.filter((result) => result.ok).length);
            expect(stored.length).toBeGreaterThanOrEqual(1);
            const clashes = stored.filter((current, index) => {
              const previous = stored[index - 1];
              return previous !== undefined && overlaps(previous, current);
            });
            expect(clashes).toEqual([]);
          },
        ),
        { numRuns: 15 },
      );
    }, 120_000);
  });
});
