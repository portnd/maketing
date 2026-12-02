import { AppError, err } from '@agency-os/kernel';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  PERMISSIONS,
  ROLES,
  roleGrants,
  type Permission,
  type Role,
} from '../src/auth/permissions.js';
import { encodeCursor } from '../src/http/cursor.js';
import {
  AREA_1,
  BOOKING_1,
  bookingDto,
  CUSTOMER_1,
  customerDto,
  PROVIDER_1,
  SERVICE_1,
  TIME_OFF_1,
} from './booking-fakes.js';
import { ALICE, BRAND_1, createTestApi, TENANT_A, type TestApi } from './fakes.js';

const BASE = `/v1/tenants/${TENANT_A}/brands/${BRAND_1}/booking`;
const SCOPE = { tenantId: TENANT_A, userId: ALICE };

interface RouteCase {
  readonly name: string;
  readonly method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  readonly url: string;
  readonly permission: Permission;
  readonly payload?: Record<string, unknown>;
  readonly status: number;
}

const SERVICE_BODY = {
  name: 'Sound bath at home',
  durationMinutes: 60,
  bufferMinutes: 15,
  priceMinor: 350_000,
  currency: 'THB',
  audience: 'b2c',
  active: true,
};
const PROVIDER_BODY = { displayName: 'Ploy', active: true, serviceIds: [SERVICE_1] };
const AREA_BODY = { name: 'Sathorn', travelMinutes: 30, active: true };
const WEEK_BODY = { windows: [{ weekday: 1, startMinute: 540, endMinute: 1080 }] };
const TIME_OFF_BODY = {
  startsAt: '2026-12-31T17:00:00.000Z',
  endsAt: '2027-01-01T17:00:00.000Z',
  note: 'New Year',
};
const BOOKING_BODY = {
  serviceId: SERVICE_1,
  areaId: AREA_1,
  providerId: PROVIDER_1,
  startsAt: '2026-12-07T03:00:00.000Z',
  channel: 'console',
};
const CUSTOMER_BODY = { name: 'สมชาย', phone: '081-234-5678', address: '99 Sathorn' };
const AVAILABILITY = `${BASE}/availability?serviceId=${SERVICE_1}&areaId=${AREA_1}&from=2026-12-07&to=2026-12-08`;
const BOOKINGS = `${BASE}/bookings?from=2026-12-06T17:00:00Z&to=2026-12-13T17:00:00Z`;

const R = (
  name: string,
  method: RouteCase['method'],
  path: string,
  permission: Permission,
  status: number,
  payload?: Record<string, unknown>,
): RouteCase => ({
  name,
  method,
  url: path.startsWith('/') ? path : `${BASE}/${path}`,
  permission,
  status,
  ...(payload !== undefined && { payload }),
});

/** Every booking route with a valid request and the permission it must require. */
const ROUTES: readonly RouteCase[] = [
  R('list services', 'GET', 'services', 'booking.read', 200),
  R('create service', 'POST', 'services', 'booking.manage', 201, SERVICE_BODY),
  R('update service', 'PUT', `services/${SERVICE_1}`, 'booking.manage', 200, SERVICE_BODY),
  R('list providers', 'GET', 'providers', 'booking.read', 200),
  R('create provider', 'POST', 'providers', 'booking.manage', 201, PROVIDER_BODY),
  R('update provider', 'PUT', `providers/${PROVIDER_1}`, 'booking.manage', 200, PROVIDER_BODY),
  R('list areas', 'GET', 'areas', 'booking.read', 200),
  R('create area', 'POST', 'areas', 'booking.manage', 201, AREA_BODY),
  R('update area', 'PUT', `areas/${AREA_1}`, 'booking.manage', 200, AREA_BODY),
  R('weekly hours', 'GET', `providers/${PROVIDER_1}/weekly-hours`, 'booking.read', 200),
  R(
    'replace weekly hours',
    'PUT',
    `providers/${PROVIDER_1}/weekly-hours`,
    'booking.manage',
    200,
    WEEK_BODY,
  ),
  R('list time off', 'GET', `providers/${PROVIDER_1}/time-off`, 'booking.read', 200),
  R(
    'add time off',
    'POST',
    `providers/${PROVIDER_1}/time-off`,
    'booking.manage',
    201,
    TIME_OFF_BODY,
  ),
  R(
    'remove time off',
    'DELETE',
    `providers/${PROVIDER_1}/time-off/${TIME_OFF_1}`,
    'booking.manage',
    204,
  ),
  R('settings', 'GET', 'settings', 'booking.read', 200),
  R('update settings', 'PUT', 'settings', 'booking.manage', 200, { lateCancellationHours: 48 }),
  R('availability', 'GET', AVAILABILITY, 'booking.read', 200),
  R('list bookings', 'GET', BOOKINGS, 'booking.read', 200),
  R('request booking', 'POST', 'bookings', 'booking.write', 201, BOOKING_BODY),
  R('get booking', 'GET', `bookings/${BOOKING_1}`, 'booking.read', 200),
  R('reschedule booking', 'POST', `bookings/${BOOKING_1}/reschedule`, 'booking.write', 200, {
    startsAt: '2026-12-07T06:00:00.000Z',
  }),
  R('confirm booking', 'POST', `bookings/${BOOKING_1}/confirm`, 'booking.write', 200, {
    customerId: CUSTOMER_1,
  }),
  R('complete booking', 'POST', `bookings/${BOOKING_1}/complete`, 'booking.write', 200),
  R('no-show booking', 'POST', `bookings/${BOOKING_1}/no-show`, 'booking.write', 200),
  R('cancel booking', 'POST', `bookings/${BOOKING_1}/cancel`, 'booking.write', 200, {
    reason: 'customer_request',
  }),
  R('create customer', 'POST', 'customers', 'booking.write', 201, CUSTOMER_BODY),
  R('search customers', 'POST', 'customers/search', 'booking.customer.read', 200, {
    phone: '0812345678',
  }),
  R('read customer', 'GET', `customers/${CUSTOMER_1}`, 'booking.customer.read', 200),
];

describe('booking routes', () => {
  let api: TestApi;
  let token: string;

  beforeAll(async () => {
    api = await createTestApi();
    token = await api.tokenFor('idp|alice');
  });

  afterAll(async () => {
    await api.app.close();
  });

  beforeEach(() => {
    api.bookingPort.calls.length = 0;
    api.bookingPort.next = undefined;
    api.bookingPort.nextPage = false;
    api.world.roles.set(`${ALICE}:${TENANT_A}`, 'agency_owner');
  });

  const send = (route: Pick<RouteCase, 'method' | 'url' | 'payload'>, auth = true) =>
    api.app.inject({
      method: route.method,
      url: route.url,
      ...(auth && { headers: { authorization: `Bearer ${token}` } }),
      ...(route.payload !== undefined && { payload: route.payload }),
    });

  const asRole = (role: Role) => {
    api.world.roles.set(`${ALICE}:${TENANT_A}`, role);
  };

  const lastCall = () => api.bookingPort.calls.at(-1);

  it('declares a booking permission for every route, and uses every booking permission', () => {
    const bookingPermissions = PERMISSIONS.filter((p) => p.startsWith('booking.'));
    expect(new Set(ROUTES.map((r) => r.permission))).toEqual(new Set(bookingPermissions));
  });

  it('covers every booking route in the API', async () => {
    const response = await api.app.inject({ method: 'GET', url: '/openapi.json' });
    const paths = Object.entries(
      response.json<{ paths: Record<string, Record<string, unknown>> }>().paths,
    )
      .filter(([path]) => path.includes('/booking/'))
      .flatMap(([, methods]) => Object.keys(methods));
    expect(paths).toHaveLength(ROUTES.length);
  });

  describe('authorization matrix (every role × every route)', () => {
    const cases = ROUTES.flatMap((route) =>
      ROLES.map((role) => ({ route, role, allowed: roleGrants(role, route.permission) })),
    );
    const allowed = cases
      .filter((c) => c.allowed)
      .map((c) => [c.route.name, c.role, c.route] as const);
    const denied = cases
      .filter((c) => !c.allowed)
      .map((c) => [c.route.name, c.role, c.route] as const);

    it('exercises both outcomes', () => {
      expect(allowed.length).toBeGreaterThan(0);
      expect(denied.length).toBeGreaterThan(0);
    });

    it.each(allowed)('%s as %s is allowed', async (_name, role, route) => {
      asRole(role);
      const response = await send(route);
      expect(response.statusCode).toBe(route.status);
      expect(api.bookingPort.calls).toHaveLength(1);
    });

    it.each(denied)(
      '%s as %s is forbidden before the module is called',
      async (_name, role, route) => {
        asRole(role);
        const response = await send(route);
        expect(response.statusCode).toBe(403);
        expect(response.json()).toMatchObject({ code: 'FORBIDDEN' });
        expect(api.bookingPort.calls).toHaveLength(0);
      },
    );
  });

  it.each(ROUTES)('$name: anonymous callers get 401 and reach nothing', async (route) => {
    const response = await send(route, false);
    expect(response.statusCode).toBe(401);
    expect(api.bookingPort.calls).toHaveLength(0);
  });

  it.each(ROUTES)('$name: a non-member gets 404 and reaches nothing', async (route) => {
    api.world.roles.delete(`${ALICE}:${TENANT_A}`);
    const response = await send(route);
    expect(response.statusCode).toBe(404);
    expect(api.bookingPort.calls).toHaveLength(0);
  });

  describe('catalogue', () => {
    it('passes a service through with the scope and brand', async () => {
      const response = await send({
        method: 'POST',
        url: `${BASE}/services`,
        payload: SERVICE_BODY,
      });
      expect(response.json()).toMatchObject({ id: SERVICE_1, priceMinor: 350_000 });
      expect(lastCall()).toEqual({ method: 'createService', args: [SCOPE, BRAND_1, SERVICE_BODY] });
    });

    it.each([
      ['a fractional price', { ...SERVICE_BODY, priceMinor: 10.5 }],
      ['a negative price', { ...SERVICE_BODY, priceMinor: -1 }],
      ['a duration off the 5-minute grid', { ...SERVICE_BODY, durationMinutes: 62 }],
      ['a lower-case currency', { ...SERVICE_BODY, currency: 'thb' }],
      ['an unknown audience', { ...SERVICE_BODY, audience: 'b2g' }],
      ['an unknown field', { ...SERVICE_BODY, color: 'red' }],
      ['a missing field', { name: 'x' }],
    ])('rejects a service with %s before the module is called', async (_case, payload) => {
      const response = await send({ method: 'POST', url: `${BASE}/services`, payload });
      expect(response.statusCode).toBe(400);
      expect(api.bookingPort.calls).toHaveLength(0);
    });

    it('rejects a provider with a malformed service id and an area with odd travel time', async () => {
      expect(
        (
          await send({
            method: 'POST',
            url: `${BASE}/providers`,
            payload: { ...PROVIDER_BODY, serviceIds: ['x'] },
          })
        ).statusCode,
      ).toBe(400);
      expect(
        (
          await send({
            method: 'POST',
            url: `${BASE}/areas`,
            payload: { ...AREA_BODY, travelMinutes: 7 },
          })
        ).statusCode,
      ).toBe(400);
      expect(api.bookingPort.calls).toHaveLength(0);
    });

    it('replaces weekly hours and rejects windows outside the day', async () => {
      const response = await send({
        method: 'PUT',
        url: `${BASE}/providers/${PROVIDER_1}/weekly-hours`,
        payload: WEEK_BODY,
      });
      expect(response.json()).toEqual(WEEK_BODY);
      expect(lastCall()?.args.slice(1)).toEqual([BRAND_1, PROVIDER_1, WEEK_BODY.windows]);
      for (const window of [
        { weekday: 0, startMinute: 540, endMinute: 600 },
        { weekday: 1, startMinute: 540, endMinute: 1445 },
        { weekday: 1, startMinute: 541, endMinute: 600 },
      ]) {
        const bad = await send({
          method: 'PUT',
          url: `${BASE}/providers/${PROVIDER_1}/weekly-hours`,
          payload: { windows: [window] },
        });
        expect(bad.statusCode).toBe(400);
      }
    });

    it('lists time off and removes an absence with 204', async () => {
      const list = await send({ method: 'GET', url: `${BASE}/providers/${PROVIDER_1}/time-off` });
      expect(list.json()).toMatchObject({ items: [{ id: TIME_OFF_1, note: 'New Year' }] });
      const removed = await send({
        method: 'DELETE',
        url: `${BASE}/providers/${PROVIDER_1}/time-off/${TIME_OFF_1}`,
      });
      expect(removed.statusCode).toBe(204);
      expect(lastCall()).toEqual({
        method: 'removeTimeOff',
        args: [SCOPE, BRAND_1, PROVIDER_1, TIME_OFF_1],
      });
    });

    it('rejects time off with a date that is not a timestamp', async () => {
      const response = await send({
        method: 'POST',
        url: `${BASE}/providers/${PROVIDER_1}/time-off`,
        payload: { ...TIME_OFF_BODY, startsAt: '2026-12-31' },
      });
      expect(response.statusCode).toBe(400);
    });

    it('reads and updates the cancellation policy within bounds', async () => {
      expect((await send({ method: 'GET', url: `${BASE}/settings` })).json()).toEqual({
        lateCancellationHours: 24,
      });
      const bad = await send({
        method: 'PUT',
        url: `${BASE}/settings`,
        payload: { lateCancellationHours: 721 },
      });
      expect(bad.statusCode).toBe(400);
    });
  });

  describe('availability and bookings', () => {
    it('passes the availability query through', async () => {
      const response = await send({ method: 'GET', url: AVAILABILITY });
      expect(response.json()).toEqual({
        items: [
          {
            providerId: PROVIDER_1,
            startsAt: '2026-12-07T02:30:00.000Z',
            endsAt: '2026-12-07T03:30:00.000Z',
          },
        ],
      });
      expect(lastCall()).toEqual({
        method: 'findAvailability',
        args: [
          SCOPE,
          BRAND_1,
          { serviceId: SERVICE_1, areaId: AREA_1, from: '2026-12-07', to: '2026-12-08' },
        ],
      });
    });

    it.each([
      `${BASE}/availability?serviceId=${SERVICE_1}&areaId=${AREA_1}&from=2026-12-07`,
      `${BASE}/availability?serviceId=x&areaId=${AREA_1}&from=2026-12-07&to=2026-12-08`,
      `${BASE}/availability?serviceId=${SERVICE_1}&areaId=${AREA_1}&from=07-12-2026&to=2026-12-08`,
      `${AVAILABILITY}&extra=1`,
    ])('rejects a bad availability query %#', async (url) => {
      expect((await send({ method: 'GET', url })).statusCode).toBe(400);
      expect(api.bookingPort.calls).toHaveLength(0);
    });

    it('lists bookings with a status filter, and pages with an opaque cursor', async () => {
      api.bookingPort.nextPage = true;
      const first = await send({
        method: 'GET',
        url: `${BOOKINGS}&status=requested,confirmed&providerId=${PROVIDER_1}&limit=1`,
      });
      const body = first.json<{ items: unknown[]; nextCursor?: string }>();
      expect(body.items).toEqual([bookingDto()]);
      expect(body.nextCursor).toBe(
        encodeCursor({ createdAt: new Date('2026-12-07T03:00:00Z'), id: BOOKING_1 }),
      );
      expect(lastCall()?.args.slice(2)).toEqual([
        {
          from: '2026-12-06T17:00:00Z',
          to: '2026-12-13T17:00:00Z',
          statuses: ['requested', 'confirmed'],
          providerId: PROVIDER_1,
        },
        { limit: 1, after: undefined },
      ]);
      await send({ method: 'GET', url: `${BOOKINGS}&cursor=${body.nextCursor ?? ''}` });
      expect(lastCall()?.args[3]).toEqual({
        limit: 100,
        after: { startsAt: new Date('2026-12-07T03:00:00Z'), id: BOOKING_1 },
      });
    });

    it.each(['&status=lost', '&cursor=%%%', '&cursor=bm9wZQ', '&limit=201'])(
      'rejects a bad list query %j',
      async (query) => {
        expect((await send({ method: 'GET', url: `${BOOKINGS}${query}` })).statusCode).toBe(400);
        expect(api.bookingPort.calls).toHaveLength(0);
      },
    );

    it('requests a booking and never takes a status from the caller', async () => {
      const response = await send({
        method: 'POST',
        url: `${BASE}/bookings`,
        payload: BOOKING_BODY,
      });
      expect(response.statusCode).toBe(201);
      expect(lastCall()).toEqual({
        method: 'requestBooking',
        args: [SCOPE, BRAND_1, BOOKING_BODY],
      });
      const withStatus = await send({
        method: 'POST',
        url: `${BASE}/bookings`,
        payload: { ...BOOKING_BODY, status: 'confirmed' },
      });
      expect(withStatus.statusCode).toBe(400);
    });

    it.each([
      ['an unknown channel', { ...BOOKING_BODY, channel: 'fax' }],
      ['a start without a time zone', { ...BOOKING_BODY, startsAt: '2026-12-07T10:00:00' }],
      ['over-long notes', { ...BOOKING_BODY, notes: 'x'.repeat(2001) }],
    ])('rejects a request with %s', async (_case, payload) => {
      expect((await send({ method: 'POST', url: `${BASE}/bookings`, payload })).statusCode).toBe(
        400,
      );
    });

    it('maps a double booking to 409 CONFLICT', async () => {
      api.bookingPort.next = err(
        new AppError('CONFLICT', 'The provider is already booked at that time', {
          details: { field: 'startsAt', reason: 'busy' },
        }),
      );
      const response = await send({
        method: 'POST',
        url: `${BASE}/bookings`,
        payload: BOOKING_BODY,
      });
      expect(response.statusCode).toBe(409);
      expect(response.json()).toMatchObject({ code: 'CONFLICT' });
    });

    it('cancels only with a reason from the closed list', async () => {
      const ok = await send({
        method: 'POST',
        url: `${BASE}/bookings/${BOOKING_1}/cancel`,
        payload: { reason: 'emergency' },
      });
      expect(ok.json()).toMatchObject({ status: 'cancelled', cancellation: { late: false } });
      expect(lastCall()?.args.slice(2)).toEqual([BOOKING_1, 'emergency']);
      const bad = await send({
        method: 'POST',
        url: `${BASE}/bookings/${BOOKING_1}/cancel`,
        payload: { reason: 'changed my mind' },
      });
      expect(bad.statusCode).toBe(400);
    });

    it('rejects a malformed booking id', async () => {
      expect((await send({ method: 'GET', url: `${BASE}/bookings/nope` })).statusCode).toBe(400);
    });

    it.each([
      ['NOT_FOUND', 404],
      ['VALIDATION_FAILED', 400],
      ['CONFLICT', 409],
    ] as const)('maps the module refusing with %s to %i', async (code, status) => {
      api.bookingPort.next = err(new AppError(code, 'no'));
      const response = await send({
        method: 'POST',
        url: `${BASE}/bookings/${BOOKING_1}/confirm`,
        payload: {},
      });
      expect(response.statusCode).toBe(status);
    });
  });

  describe('customers', () => {
    it('creates a customer and answers with the id only', async () => {
      const response = await send({
        method: 'POST',
        url: `${BASE}/customers`,
        payload: CUSTOMER_BODY,
      });
      expect(response.statusCode).toBe(201);
      expect(response.json()).toEqual({ id: CUSTOMER_1, createdAt: '2026-12-01T03:00:00.000Z' });
      expect(response.body).not.toContain('สมชาย');
      expect(lastCall()).toEqual({
        method: 'createCustomer',
        args: [SCOPE, BRAND_1, CUSTOMER_BODY],
      });
    });

    it('searches by phone in the body, never the URL', async () => {
      const response = await send({
        method: 'POST',
        url: `${BASE}/customers/search`,
        payload: { phone: '0812345678' },
      });
      expect(response.json()).toEqual({ items: [customerDto()] });
      expect(lastCall()?.args.slice(1)).toEqual([BRAND_1, '0812345678']);
    });

    it('reads one customer for a role that may', async () => {
      asRole('ops');
      const response = await send({ method: 'GET', url: `${BASE}/customers/${CUSTOMER_1}` });
      expect(response.json()).toEqual(customerDto());
    });

    it('keeps personal data out of the request logs', async () => {
      await send({ method: 'POST', url: `${BASE}/customers`, payload: CUSTOMER_BODY });
      await send({
        method: 'POST',
        url: `${BASE}/customers/search`,
        payload: { phone: '0812345678' },
      });
      const logged = JSON.stringify(api.logs);
      expect(logged).not.toContain('0812345678');
      expect(logged).not.toContain('081-234-5678');
      expect(logged).not.toContain('สมชาย');
    });

    it.each([
      ['an empty name', { name: '' }],
      ['an over-long address', { name: 'A', phone: '0812345678', address: 'x'.repeat(1001) }],
      ['an unknown field', { name: 'A', phone: '0812345678', email: 'a@b.co' }],
    ])('rejects a customer with %s', async (_case, payload) => {
      expect((await send({ method: 'POST', url: `${BASE}/customers`, payload })).statusCode).toBe(
        400,
      );
    });
  });
});
