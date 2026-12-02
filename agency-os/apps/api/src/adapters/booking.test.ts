import type {
  AreaId,
  AreaView,
  BookingId,
  BookingService,
  BookingView,
  CatalogueService,
  CustomerId,
  CustomerService,
  CustomerView,
  ProviderId,
  ProviderView,
  ServiceId,
  ServiceView,
  TimeOffId,
  TimeOffView,
} from '@agency-os/booking';
import { AppError, err, ok, type TenantId, type UserId } from '@agency-os/kernel';
import { describe, expect, it } from 'vitest';
import { createBookingAdapter, toBookingDto, toCustomerDto, toTimeOffDto } from './booking.js';

const SCOPE = {
  tenantId: '00000000-0000-7000-8000-00000000000a' as TenantId,
  userId: '00000000-0000-7000-8000-0000000000a1' as UserId,
};
const BRAND = '00000000-0000-7000-8000-0000000000b1';
const ID = '00000000-0000-7000-8000-0000000000c1';
const AT = new Date('2026-12-01T03:00:00Z');
const ACTOR = { type: 'user', id: SCOPE.userId };
const MODULE_SCOPE = { tenantId: SCOPE.tenantId, brandId: BRAND };

const service: ServiceView = {
  id: ID as ServiceId,
  name: 'S',
  durationMinutes: 60,
  bufferMinutes: 0,
  priceMinor: 100,
  currency: 'THB',
  audience: 'b2c',
  active: true,
  createdAt: AT,
};
const provider: ProviderView = {
  id: ID as ProviderId,
  displayName: 'P',
  active: true,
  serviceIds: [ID as ServiceId],
  createdAt: AT,
};
const area: AreaView = {
  id: ID as AreaId,
  name: 'A',
  travelMinutes: 30,
  active: true,
  createdAt: AT,
};
const timeOff: TimeOffView = {
  id: ID as TimeOffId,
  providerId: ID as ProviderId,
  startsAt: AT,
  endsAt: new Date('2026-12-02T03:00:00Z'),
  note: null,
  createdAt: AT,
};
const booking: BookingView = {
  id: ID as BookingId,
  serviceId: ID as ServiceId,
  providerId: ID as ProviderId,
  areaId: ID as AreaId,
  customerId: null,
  startsAt: AT,
  endsAt: new Date('2026-12-01T04:00:00Z'),
  blocked: { start: new Date('2026-12-01T02:30:00Z'), end: new Date('2026-12-01T04:30:00Z') },
  status: 'requested',
  channel: 'chat',
  notes: null,
  priceMinor: 100,
  currency: 'THB',
  cancellation: null,
  createdBy: { type: 'user', id: 'u1' },
  createdAt: AT,
  updatedAt: AT,
};
const customer: CustomerView = { id: ID as CustomerId, name: 'N', createdAt: AT };

/** Records every call to a module service and answers with fixed views. */
function recorder() {
  const calls: { method: string; args: unknown[] }[] = [];
  const answer =
    <T>(method: string, value: T) =>
    (...args: unknown[]): Promise<T> => {
      calls.push({ method, args });
      return Promise.resolve(value);
    };
  const catalogue: CatalogueService = {
    listServices: answer('listServices', [service]),
    createService: answer('createService', ok(service)),
    updateService: answer('updateService', ok(service)),
    listProviders: answer('listProviders', [provider]),
    createProvider: answer('createProvider', ok(provider)),
    updateProvider: answer('updateProvider', ok(provider)),
    listAreas: answer('listAreas', [area]),
    createArea: answer('createArea', ok(area)),
    updateArea: answer('updateArea', ok(area)),
    getWeeklyHours: answer('getWeeklyHours', ok([])),
    replaceWeeklyHours: answer('replaceWeeklyHours', ok([])),
    listTimeOff: answer('listTimeOff', ok([timeOff])),
    addTimeOff: answer('addTimeOff', ok(timeOff)),
    removeTimeOff: answer('removeTimeOff', ok(undefined)),
    getSettings: answer('getSettings', { lateCancellationHours: 24 }),
    updateSettings: answer('updateSettings', ok({ lateCancellationHours: 24 })),
  };
  const bookings: BookingService = {
    findAvailability: answer(
      'findAvailability',
      ok([{ providerId: ID as ProviderId, startsAt: AT, endsAt: AT }]),
    ),
    listBookings: answer(
      'listBookings',
      ok({ items: [booking], next: { startsAt: AT, id: ID as BookingId } }),
    ),
    getBooking: answer('getBooking', ok(booking)),
    requestBooking: answer('requestBooking', ok(booking)),
    reschedule: answer('reschedule', ok(booking)),
    confirm: answer('confirm', ok(booking)),
    complete: answer('complete', ok(booking)),
    markNoShow: answer('markNoShow', ok(booking)),
    cancel: answer('cancel', ok(booking)),
  };
  const customers: CustomerService = {
    createCustomer: answer('createCustomer', ok({ id: ID as CustomerId, createdAt: AT })),
    readCustomer: answer('readCustomer', ok(customer)),
    findByPhone: answer('findByPhone', ok([customer])),
  };
  return { calls, adapter: createBookingAdapter({ catalogue, bookings, customers }) };
}

describe('booking adapter', () => {
  it('passes every catalogue call through with the brand scope and the caller as actor', async () => {
    const { calls, adapter } = recorder();
    const serviceInput = {
      name: 'S',
      durationMinutes: 60,
      bufferMinutes: 0,
      priceMinor: 100,
      currency: 'THB',
      audience: 'b2c' as const,
      active: true,
    };
    const providerInput = { displayName: 'P', active: true, serviceIds: [ID] };
    const areaInput = { name: 'A', travelMinutes: 30, active: true };
    expect(await adapter.listServices(SCOPE, BRAND)).toEqual(
      ok([{ ...serviceInput, id: ID, createdAt: AT.toISOString() }]),
    );
    await adapter.createService(SCOPE, BRAND, serviceInput);
    await adapter.updateService(SCOPE, BRAND, ID, serviceInput);
    expect(await adapter.listProviders(SCOPE, BRAND)).toEqual(
      ok([{ ...providerInput, id: ID, createdAt: AT.toISOString() }]),
    );
    await adapter.createProvider(SCOPE, BRAND, providerInput);
    await adapter.updateProvider(SCOPE, BRAND, ID, providerInput);
    expect(await adapter.listAreas(SCOPE, BRAND)).toEqual(
      ok([{ ...areaInput, id: ID, createdAt: AT.toISOString() }]),
    );
    await adapter.createArea(SCOPE, BRAND, areaInput);
    await adapter.updateArea(SCOPE, BRAND, ID, areaInput);
    await adapter.getWeeklyHours(SCOPE, BRAND, ID);
    await adapter.replaceWeeklyHours(SCOPE, BRAND, ID, []);
    expect(await adapter.listTimeOff(SCOPE, BRAND, ID)).toEqual(ok([toTimeOffDto(timeOff)]));
    await adapter.addTimeOff(SCOPE, BRAND, ID, {
      startsAt: AT.toISOString(),
      endsAt: AT.toISOString(),
      note: 'n',
    });
    await adapter.addTimeOff(SCOPE, BRAND, ID, {
      startsAt: AT.toISOString(),
      endsAt: AT.toISOString(),
    });
    await adapter.removeTimeOff(SCOPE, BRAND, ID, ID);
    expect(await adapter.getSettings(SCOPE, BRAND)).toEqual(ok({ lateCancellationHours: 24 }));
    await adapter.updateSettings(SCOPE, BRAND, { lateCancellationHours: 24 });

    expect(calls.find((call) => call.method === 'createService')?.args).toEqual([
      MODULE_SCOPE,
      serviceInput,
      ACTOR,
    ]);
    expect(calls.find((call) => call.method === 'addTimeOff')?.args).toEqual([
      MODULE_SCOPE,
      ID,
      { startsAt: AT, endsAt: AT, note: 'n' },
      ACTOR,
    ]);
    expect(calls.filter((call) => call.method === 'addTimeOff')[1]?.args[2]).toEqual({
      startsAt: AT,
      endsAt: AT,
    });
    expect(calls).toHaveLength(17);
  });

  it('turns availability dates into local dates and refuses impossible ones', async () => {
    const { calls, adapter } = recorder();
    expect(
      await adapter.findAvailability(SCOPE, BRAND, {
        serviceId: ID,
        areaId: ID,
        from: '2026-12-07',
        to: '2026-12-08',
        providerId: ID,
      }),
    ).toEqual(ok([{ providerId: ID, startsAt: AT.toISOString(), endsAt: AT.toISOString() }]));
    expect(calls[0]?.args[1]).toEqual({
      serviceId: ID,
      areaId: ID,
      from: '2026-12-07',
      to: '2026-12-08',
      providerId: ID,
    });
    await adapter.findAvailability(SCOPE, BRAND, {
      serviceId: ID,
      areaId: ID,
      from: '2026-12-07',
      to: '2026-12-08',
    });
    expect(calls[1]?.args[1]).not.toHaveProperty('providerId');
    expect(
      await adapter.findAvailability(SCOPE, BRAND, {
        serviceId: ID,
        areaId: ID,
        from: '2026-02-30',
        to: '2026-12-08',
      }),
    ).toMatchObject({
      ok: false,
      error: { details: { field: 'from' } },
    });
    expect(
      await adapter.findAvailability(SCOPE, BRAND, {
        serviceId: ID,
        areaId: ID,
        from: '2026-12-07',
        to: '2026-13-01',
      }),
    ).toMatchObject({
      ok: false,
      error: { details: { field: 'to' } },
    });
  });

  it('passes bookings calls through and maps views to DTOs', async () => {
    const { calls, adapter } = recorder();
    const listed = await adapter.listBookings(
      SCOPE,
      BRAND,
      {
        from: '2026-12-01T00:00:00Z',
        to: '2026-12-08T00:00:00Z',
        statuses: ['requested'],
        providerId: ID,
      },
      { limit: 10, after: { startsAt: AT, id: ID } },
    );
    expect(listed).toEqual(ok({ items: [toBookingDto(booking)], next: { startsAt: AT, id: ID } }));
    expect(calls[0]?.args.slice(1)).toEqual([
      {
        from: new Date('2026-12-01T00:00:00Z'),
        to: new Date('2026-12-08T00:00:00Z'),
        statuses: ['requested'],
        providerId: ID,
      },
      { limit: 10, after: { startsAt: AT, id: ID } },
    ]);
    await adapter.listBookings(
      SCOPE,
      BRAND,
      { from: '2026-12-01T00:00:00Z', to: '2026-12-08T00:00:00Z' },
      { limit: 10 },
    );
    expect(calls[1]?.args[2]).toEqual({ limit: 10 });
    await adapter.getBooking(SCOPE, BRAND, ID);
    await adapter.requestBooking(SCOPE, BRAND, {
      serviceId: ID,
      areaId: ID,
      providerId: ID,
      startsAt: AT.toISOString(),
      channel: 'chat',
      customerId: ID,
      notes: 'n',
    });
    await adapter.requestBooking(SCOPE, BRAND, {
      serviceId: ID,
      areaId: ID,
      providerId: ID,
      startsAt: AT.toISOString(),
      channel: 'chat',
    });
    await adapter.rescheduleBooking(SCOPE, BRAND, ID, {
      startsAt: AT.toISOString(),
      providerId: ID,
    });
    await adapter.rescheduleBooking(SCOPE, BRAND, ID, { startsAt: AT.toISOString() });
    await adapter.confirmBooking(SCOPE, BRAND, ID, { customerId: ID });
    await adapter.confirmBooking(SCOPE, BRAND, ID, {});
    await adapter.completeBooking(SCOPE, BRAND, ID);
    await adapter.markNoShow(SCOPE, BRAND, ID);
    await adapter.cancelBooking(SCOPE, BRAND, ID, 'duplicate');
    const requests = calls.filter((call) => call.method === 'requestBooking');
    expect(requests[0]?.args[1]).toEqual({
      serviceId: ID,
      areaId: ID,
      providerId: ID,
      startsAt: AT,
      channel: 'chat',
      customerId: ID,
      notes: 'n',
    });
    expect(requests[1]?.args[1]).toEqual({
      serviceId: ID,
      areaId: ID,
      providerId: ID,
      startsAt: AT,
      channel: 'chat',
    });
    const confirms = calls.filter((call) => call.method === 'confirm');
    expect(confirms.map((call) => call.args[2])).toEqual([{ customerId: ID }, {}]);
    expect(calls.find((call) => call.method === 'cancel')?.args.slice(2)).toEqual([
      'duplicate',
      ACTOR,
    ]);
  });

  it('passes customer calls through and returns only the reference on create', async () => {
    const { calls, adapter } = recorder();
    expect(await adapter.createCustomer(SCOPE, BRAND, { name: 'N', phone: '0812345678' })).toEqual(
      ok({ id: ID, createdAt: AT.toISOString() }),
    );
    expect(await adapter.readCustomer(SCOPE, BRAND, ID)).toEqual(ok(toCustomerDto(customer)));
    expect(await adapter.findCustomersByPhone(SCOPE, BRAND, '0812345678')).toEqual(
      ok([toCustomerDto(customer)]),
    );
    expect(calls.map((call) => call.method)).toEqual([
      'createCustomer',
      'readCustomer',
      'findByPhone',
    ]);
  });

  it('passes refusals through unchanged', async () => {
    const refusal = err(new AppError('CONFLICT', 'busy'));
    const adapter = createBookingAdapter({
      catalogue: {} as CatalogueService,
      bookings: { requestBooking: () => Promise.resolve(refusal) } as unknown as BookingService,
      customers: {} as CustomerService,
    });
    expect(
      await adapter.requestBooking(SCOPE, BRAND, {
        serviceId: ID,
        areaId: ID,
        providerId: ID,
        startsAt: AT.toISOString(),
        channel: 'console',
      }),
    ).toBe(refusal);
  });
});

describe('DTO mapping', () => {
  it('includes optional fields only when present', () => {
    expect(toBookingDto(booking)).not.toHaveProperty('customerId');
    expect(toBookingDto(booking)).not.toHaveProperty('cancellation');
    const full = toBookingDto({
      ...booking,
      customerId: ID as CustomerId,
      notes: 'quiet',
      cancellation: { reason: 'emergency', at: AT, late: true },
    });
    expect(full).toMatchObject({
      customerId: ID,
      notes: 'quiet',
      cancellation: { reason: 'emergency', at: AT.toISOString(), late: true },
      blockedFrom: '2026-12-01T02:30:00.000Z',
      blockedUntil: '2026-12-01T04:30:00.000Z',
    });
    expect(toTimeOffDto({ ...timeOff, note: 'n' }).note).toBe('n');
    expect(toCustomerDto({ ...customer, phone: '+66', lineId: 'l', address: 'a' })).toMatchObject({
      phone: '+66',
      lineId: 'l',
      address: 'a',
    });
  });
});
