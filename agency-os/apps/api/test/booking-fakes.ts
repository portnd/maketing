import { ok, type AppError } from '@agency-os/kernel';
import type {
  AreaDto,
  BookableServiceDto,
  BookingDto,
  BookingPort,
  CustomerDto,
  ProviderDto,
  TimeOffDto,
} from '../src/ports.js';

export const SERVICE_1 = '01938f3e-0000-7000-8000-0000000005e1';
export const PROVIDER_1 = '01938f3e-0000-7000-8000-0000000000a6';
export const AREA_1 = '01938f3e-0000-7000-8000-0000000000a2';
export const TIME_OFF_1 = '01938f3e-0000-7000-8000-0000000000a3';
export const BOOKING_1 = '01938f3e-0000-7000-8000-0000000000a4';
export const CUSTOMER_1 = '01938f3e-0000-7000-8000-0000000000a5';

export const serviceDto = (): BookableServiceDto => ({
  id: SERVICE_1,
  name: 'Sound bath at home',
  durationMinutes: 60,
  bufferMinutes: 15,
  priceMinor: 350_000,
  currency: 'THB',
  audience: 'b2c',
  active: true,
  createdAt: '2026-12-01T03:00:00.000Z',
});

export const providerDto = (): ProviderDto => ({
  id: PROVIDER_1,
  displayName: 'Ploy',
  active: true,
  serviceIds: [SERVICE_1],
  createdAt: '2026-12-01T03:00:00.000Z',
});

export const areaDto = (): AreaDto => ({
  id: AREA_1,
  name: 'Sathorn',
  travelMinutes: 30,
  active: true,
  createdAt: '2026-12-01T03:00:00.000Z',
});

export const timeOffDto = (): TimeOffDto => ({
  id: TIME_OFF_1,
  providerId: PROVIDER_1,
  startsAt: '2026-12-31T17:00:00.000Z',
  endsAt: '2027-01-01T17:00:00.000Z',
  note: 'New Year',
  createdAt: '2026-12-01T03:00:00.000Z',
});

export const bookingDto = (overrides: Partial<BookingDto> = {}): BookingDto => ({
  id: BOOKING_1,
  serviceId: SERVICE_1,
  providerId: PROVIDER_1,
  areaId: AREA_1,
  startsAt: '2026-12-07T03:00:00.000Z',
  endsAt: '2026-12-07T04:00:00.000Z',
  blockedFrom: '2026-12-07T02:30:00.000Z',
  blockedUntil: '2026-12-07T04:45:00.000Z',
  status: 'requested',
  channel: 'console',
  priceMinor: 350_000,
  currency: 'THB',
  createdBy: { type: 'user', id: 'u1' },
  createdAt: '2026-12-01T03:00:00.000Z',
  updatedAt: '2026-12-01T03:00:00.000Z',
  ...overrides,
});

export const customerDto = (): CustomerDto => ({
  id: CUSTOMER_1,
  name: 'สมชาย',
  phone: '+66812345678',
  createdAt: '2026-12-01T03:00:00.000Z',
});

export interface BookingCall {
  readonly method: keyof BookingPort;
  readonly args: readonly unknown[];
}

/** A scripted booking port that records its calls; `next` fails the next call once. */
export function fakeBooking(): BookingPort & {
  calls: BookingCall[];
  next: { ok: false; error: AppError } | undefined;
  /** When set, listBookings answers with a next page once. */
  nextPage: boolean;
} {
  const port = {
    calls: [] as BookingCall[],
    next: undefined as { ok: false; error: AppError } | undefined,
    nextPage: false,
  };
  const answer = <T>(method: keyof BookingPort, args: unknown[], value: T) => {
    port.calls.push({ method, args });
    const failure = port.next;
    port.next = undefined;
    return Promise.resolve(failure ?? ok(value));
  };
  const week = [{ weekday: 1, startMinute: 540, endMinute: 1080 }];
  const methods: BookingPort = {
    listServices: (...args) => answer('listServices', args, [serviceDto()]),
    createService: (...args) => answer('createService', args, serviceDto()),
    updateService: (...args) => answer('updateService', args, serviceDto()),
    listProviders: (...args) => answer('listProviders', args, [providerDto()]),
    createProvider: (...args) => answer('createProvider', args, providerDto()),
    updateProvider: (...args) => answer('updateProvider', args, providerDto()),
    listAreas: (...args) => answer('listAreas', args, [areaDto()]),
    createArea: (...args) => answer('createArea', args, areaDto()),
    updateArea: (...args) => answer('updateArea', args, areaDto()),
    getWeeklyHours: (...args) => answer('getWeeklyHours', args, week),
    replaceWeeklyHours: (...args) => answer('replaceWeeklyHours', args, week),
    listTimeOff: (...args) => answer('listTimeOff', args, [timeOffDto()]),
    addTimeOff: (...args) => answer('addTimeOff', args, timeOffDto()),
    removeTimeOff: (...args) => answer('removeTimeOff', args, undefined),
    getSettings: (...args) => answer('getSettings', args, { lateCancellationHours: 24 }),
    updateSettings: (...args) => answer('updateSettings', args, { lateCancellationHours: 48 }),
    findAvailability: (...args) =>
      answer('findAvailability', args, [
        {
          providerId: PROVIDER_1,
          startsAt: '2026-12-07T02:30:00.000Z',
          endsAt: '2026-12-07T03:30:00.000Z',
        },
      ]),
    listBookings: (...args) => {
      const more = port.nextPage;
      port.nextPage = false;
      return answer(
        'listBookings',
        args,
        more
          ? {
              items: [bookingDto()],
              next: { startsAt: new Date('2026-12-07T03:00:00Z'), id: BOOKING_1 },
            }
          : { items: [bookingDto()] },
      );
    },
    getBooking: (...args) => answer('getBooking', args, bookingDto()),
    requestBooking: (...args) => answer('requestBooking', args, bookingDto()),
    rescheduleBooking: (...args) => answer('rescheduleBooking', args, bookingDto()),
    confirmBooking: (...args) =>
      answer('confirmBooking', args, bookingDto({ status: 'confirmed', customerId: CUSTOMER_1 })),
    completeBooking: (...args) =>
      answer('completeBooking', args, bookingDto({ status: 'completed' })),
    markNoShow: (...args) => answer('markNoShow', args, bookingDto({ status: 'no_show' })),
    cancelBooking: (...args) =>
      answer(
        'cancelBooking',
        args,
        bookingDto({
          status: 'cancelled',
          cancellation: { reason: 'customer_request', at: '2026-12-01T04:00:00.000Z', late: false },
        }),
      ),
    createCustomer: (...args) =>
      answer('createCustomer', args, { id: CUSTOMER_1, createdAt: '2026-12-01T03:00:00.000Z' }),
    readCustomer: (...args) => answer('readCustomer', args, customerDto()),
    findCustomersByPhone: (...args) => answer('findCustomersByPhone', args, [customerDto()]),
  };
  return Object.assign(port, methods);
}
