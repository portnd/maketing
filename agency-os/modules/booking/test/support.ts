import { randomBytes } from 'node:crypto';
import { createDatabase, type Database } from '@agency-os/db';
import { uuidV7Generator, type TenantId } from '@agency-os/kernel';
import { withClient, type ManualClock } from '@agency-os/testing';
import { inject } from 'vitest';
import { createBookingService } from '../src/application/booking-service.js';
import { createCatalogueService } from '../src/application/catalogue-service.js';
import { createCustomerService } from '../src/application/customer-service.js';
import type { BookingScope } from '../src/application/ports.js';
import type { Actor, BrandId } from '../src/domain/ids.js';
import { BOOKING_TIME_ZONE } from '../src/domain/zoned-time.js';
import {
  createCustomerCipher,
  generateBookingKey,
  parseDataKeys,
  parseLookupKey,
} from '../src/infrastructure/customer-cipher.js';
import { createKyselyBookingUnitOfWork } from '../src/infrastructure/kysely-booking.js';

export const { adminUrl, appUrl, relayUrl } = inject('postgres');
export const ids = uuidV7Generator;
export const ACTOR: Actor = { type: 'user', id: 'user-1' };

export function database(connectionString: string, applicationName: string): Database {
  return createDatabase({
    connectionString,
    applicationName,
    maxConnections: 10,
    connectionTimeoutMs: 5_000,
    idleTimeoutMs: 1_000,
    statementTimeoutMs: 10_000,
    lockTimeoutMs: 5_000,
    idleInTransactionTimeoutMs: 10_000,
    tls: 'disabled',
  });
}

export async function newBrand(): Promise<BookingScope> {
  const tenantId = ids.next<'TenantId'>();
  const brandId = ids.next<'BrandId'>();
  const slug = `bk-${randomBytes(5).toString('hex')}`;
  await withClient(adminUrl, async (client) => {
    await client.query('INSERT INTO core.tenants (id, slug, name) VALUES ($1, $2, $2)', [
      tenantId,
      slug,
    ]);
    await client.query('INSERT INTO brand_brain.brands (id, tenant_id, name) VALUES ($1, $2, $3)', [
      brandId,
      tenantId,
      'Sound Healing',
    ]);
  });
  return { tenantId, brandId };
}

export const DATA_KEY = generateBookingKey();
export const LOOKUP_KEY = generateBookingKey();

export function testCipher() {
  const dataKeys = parseDataKeys(`t1:${DATA_KEY}`);
  const lookupKey = parseLookupKey(LOOKUP_KEY);
  if (!dataKeys.ok || !lookupKey.ok) throw new Error('test keys');
  return createCustomerCipher({
    dataKeys: dataKeys.value,
    activeKeyId: 't1',
    lookupKey: lookupKey.value,
  });
}

/** Every service on one database, with a clock the test moves. */
export function services(db: Database, clock: ManualClock) {
  const uow = createKyselyBookingUnitOfWork(db, ids);
  return {
    uow,
    catalogue: createCatalogueService({ uow, ids, clock }),
    bookings: createBookingService({
      uow,
      ids,
      clock,
      timeZone: BOOKING_TIME_ZONE,
      slotStepMinutes: 15,
    }),
    customers: createCustomerService({ uow, cipher: testCipher(), ids, clock }),
  };
}

export type Services = ReturnType<typeof services>;

export function expectOk<T>(result: { ok: true; value: T } | { ok: false; error: Error }): T {
  if (!result.ok) throw result.error;
  return result.value;
}

/**
 * A brand ready to book: one 60-minute service (15-minute buffer), one area 30 minutes away and
 * one provider working Monday–Friday 09:00–18:00 Bangkok time.
 */
export async function bookableBrand(svc: Services) {
  const scope = await newBrand();
  const service = expectOk(
    await svc.catalogue.createService(
      scope,
      {
        name: 'Sound bath at home',
        durationMinutes: 60,
        bufferMinutes: 15,
        priceMinor: 350_000,
        currency: 'THB',
        audience: 'b2c',
        active: true,
      },
      ACTOR,
    ),
  );
  const area = expectOk(
    await svc.catalogue.createArea(
      scope,
      { name: 'Sathorn', travelMinutes: 30, active: true },
      ACTOR,
    ),
  );
  const provider = expectOk(
    await svc.catalogue.createProvider(
      scope,
      { displayName: 'Ploy', active: true, serviceIds: [service.id] },
      ACTOR,
    ),
  );
  expectOk(
    await svc.catalogue.replaceWeeklyHours(
      scope,
      provider.id,
      [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 540, endMinute: 1080 })),
      ACTOR,
    ),
  );
  return { scope, service, area, provider };
}

export async function count(sql: string, params: unknown[]): Promise<number> {
  return withClient(adminUrl, async (client) => {
    const result = await client.query<{ n: number }>(sql, params);
    return result.rows[0]?.n ?? 0;
  });
}

export type { BrandId, TenantId };
