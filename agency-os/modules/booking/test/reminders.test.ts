/**
 * Reminder recording against PostgreSQL 17: the cross-tenant scan as the worker's system role,
 * recording in each tenant's scope, once per booking time, published through the outbox.
 */
import type { Database } from '@agency-os/db';
import { ManualClock, withClient } from '@agency-os/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createReminderService } from '../src/application/reminder-service.js';
import { createReminderScanner } from '../src/infrastructure/kysely-booking.js';
import {
  ACTOR,
  adminUrl,
  appUrl,
  bookableBrand,
  database,
  expectOk,
  ids,
  relayUrl,
  services,
  type Services,
} from './support.js';

// January 2027: no other test file books then, so a scan here never touches their bookings.
const START = new Date('2027-01-11T03:00:00Z');

describe('reminder service (PostgreSQL)', () => {
  let app: Database;
  let relay: Database;
  let svc: Services;
  const clock = new ManualClock('2026-12-01T00:00:00Z');

  beforeAll(() => {
    app = database(appUrl, 'booking-reminder-tests');
    relay = database(relayUrl, 'booking-reminder-scan-tests');
    svc = services(app, clock);
  });

  afterAll(async () => {
    await app.destroy();
    await relay.destroy();
  });

  const reminders = () =>
    createReminderService({ scanner: createReminderScanner(relay), uow: svc.uow, ids, clock });

  async function confirmedBooking(startsAt = START) {
    const brand = await bookableBrand(svc);
    const customer = expectOk(
      await svc.customers.createCustomer(brand.scope, { name: 'A', phone: '0812345678' }, ACTOR),
    );
    const booking = expectOk(
      await svc.bookings.requestBooking(
        brand.scope,
        {
          serviceId: brand.service.id,
          areaId: brand.area.id,
          providerId: brand.provider.id,
          startsAt,
          channel: 'chat',
          customerId: customer.id,
        },
        ACTOR,
      ),
    );
    return { brand, booking };
  }

  const recorded = (bookingId: string) =>
    withClient(adminUrl, async (client) => {
      const rows = await client.query<{ kind: string }>(
        'SELECT kind FROM booking.reminders WHERE booking_id = $1 ORDER BY kind',
        [bookingId],
      );
      const events = await client.query<{ payload: Record<string, unknown> }>(
        `SELECT payload FROM core.outbox_events WHERE aggregate_id = $1 AND event_type = 'booking.reminder_due' ORDER BY id`,
        [bookingId],
      );
      return {
        kinds: rows.rows.map((row) => row.kind),
        payloads: events.rows.map((row) => row.payload),
      };
    });

  it('records the day-before and two-hour reminders once each, for confirmed bookings only', async () => {
    const { brand, booking } = await confirmedBooking();
    clock.set('2027-01-10T04:00:00Z'); // 23 hours ahead
    try {
      // Still only requested: no reminder.
      await reminders().recordDueReminders(10_000);
      expect((await recorded(booking.id)).kinds).toEqual([]);

      clock.set('2026-12-01T00:00:00Z');
      expectOk(await svc.bookings.confirm(brand.scope, booking.id, {}, ACTOR));
      clock.set('2027-01-10T04:00:00Z');
      const first = await reminders().recordDueReminders(10_000);
      expect(first.recorded).toBeGreaterThanOrEqual(1);
      // A second run in the same window records nothing new.
      await reminders().recordDueReminders(10_000);
      expect(await recorded(booking.id)).toEqual({
        kinds: ['24h'],
        payloads: [{ bookingId: booking.id, brandId: brand.scope.brandId, kind: '24h' }],
      });

      clock.set('2027-01-11T01:30:00Z'); // 90 minutes ahead
      await reminders().recordDueReminders(10_000);
      await reminders().recordDueReminders(10_000);
      expect((await recorded(booking.id)).kinds).toEqual(['24h', '2h']);
    } finally {
      clock.set('2026-12-01T00:00:00Z');
    }
  });

  it('skips cancelled bookings and records fresh reminders for a new time after a reschedule', async () => {
    const cancelled = await confirmedBooking(new Date('2027-01-12T03:00:00Z'));
    expectOk(await svc.bookings.confirm(cancelled.brand.scope, cancelled.booking.id, {}, ACTOR));
    expectOk(
      await svc.bookings.cancel(cancelled.brand.scope, cancelled.booking.id, 'other', ACTOR),
    );

    const moved = await confirmedBooking(new Date('2027-01-12T03:00:00Z'));
    expectOk(await svc.bookings.confirm(moved.brand.scope, moved.booking.id, {}, ACTOR));
    clock.set('2027-01-11T04:00:00Z');
    try {
      await reminders().recordDueReminders(10_000);
      expect((await recorded(cancelled.booking.id)).kinds).toEqual([]);
      expect((await recorded(moved.booking.id)).kinds).toEqual(['24h']);

      clock.set('2027-01-11T05:00:00Z');
      expectOk(
        await svc.bookings.reschedule(
          moved.brand.scope,
          moved.booking.id,
          { startsAt: new Date('2027-01-12T06:00:00Z') },
          ACTOR,
        ),
      );
      clock.set('2027-01-11T07:00:00Z');
      await reminders().recordDueReminders(10_000);
      const sessions = await withClient(adminUrl, async (client) => {
        const rows = await client.query<{ session_starts_at: Date }>(
          'SELECT session_starts_at FROM booking.reminders WHERE booking_id = $1 ORDER BY session_starts_at',
          [moved.booking.id],
        );
        return rows.rows.map((row) => row.session_starts_at.toISOString());
      });
      expect(sessions).toEqual(['2027-01-12T03:00:00.000Z', '2027-01-12T06:00:00.000Z']);
    } finally {
      clock.set('2026-12-01T00:00:00Z');
    }
  });

  it('lets the system role see only confirmed bookings, and only four columns', async () => {
    const { brand, booking } = await confirmedBooking(new Date('2027-01-13T03:00:00Z'));
    const scanner = createReminderScanner(relay);
    const window = {
      start: new Date('2027-01-12T00:00:00Z'),
      end: new Date('2027-01-14T00:00:00Z'),
    };
    const before = await scanner.listConfirmedStarting(window, 10_000);
    expect(before.map((row) => row.bookingId)).not.toContain(booking.id);
    expectOk(await svc.bookings.confirm(brand.scope, booking.id, {}, ACTOR));
    const after = await scanner.listConfirmedStarting(window, 10_000);
    expect(after).toContainEqual({
      tenantId: brand.scope.tenantId,
      bookingId: booking.id,
      startsAt: new Date('2027-01-13T03:00:00Z'),
    });
    await expect(relay.selectFrom('booking.bookings').select('notes').execute()).rejects.toThrow(
      /permission denied/,
    );
    await expect(relay.selectFrom('booking.customers').select('id').execute()).rejects.toThrow(
      /permission denied/,
    );
  });

  it('makes reminders append-only', async () => {
    const { brand, booking } = await confirmedBooking(new Date('2027-01-14T03:00:00Z'));
    expectOk(await svc.bookings.confirm(brand.scope, booking.id, {}, ACTOR));
    clock.set('2027-01-13T04:00:00Z');
    try {
      await reminders().recordDueReminders(10_000);
    } finally {
      clock.set('2026-12-01T00:00:00Z');
    }
    await expect(
      withClient(adminUrl, (client) =>
        client.query("UPDATE booking.reminders SET kind = '2h' WHERE booking_id = $1", [
          booking.id,
        ]),
      ),
    ).rejects.toThrow(/append-only/);
  });
});
