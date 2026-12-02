import { describe, expect, it } from 'vitest';
import { createApiClient } from './client';
import { ApiProblem } from './problem';

const T = '01938f3e-0000-7000-8000-000000000001';
const B = '01938f3e-0000-7000-8000-000000000002';
const S = '01938f3e-0000-7000-8000-000000000003';
const P = '01938f3e-0000-7000-8000-000000000004';
const A = '01938f3e-0000-7000-8000-000000000005';
const X = '01938f3e-0000-7000-8000-000000000006';
const BASE = `/v1/tenants/${T}/brands/${B}/booking`;

interface Recorded {
  method: string;
  path: string;
  body: unknown;
}

/** Answers like the API: lists, weekly hours, a created customer, 204 for deletes. */
function fakeApi(status = 200) {
  const calls: Recorded[] = [];
  const fetch = async (request: Request): Promise<Response> => {
    const text = await request.text();
    const url = new URL(request.url);
    calls.push({
      method: request.method,
      path: `${url.pathname}${url.search}`,
      body: text === '' ? undefined : (JSON.parse(text) as unknown),
    });
    if (status !== 200) return Response.json({ status, code: 'CONFLICT' }, { status });
    if (request.method === 'DELETE') return new Response(null, { status: 204 });
    if (url.pathname.endsWith('/weekly-hours')) return Response.json({ windows: [] });
    if (url.pathname.endsWith('/customers')) return Response.json({ id: X, createdAt: 'now' });
    if (
      request.method === 'GET' &&
      !url.pathname.endsWith('/settings') &&
      !url.pathname.includes('/customers/')
    ) {
      return Response.json({ items: [{ id: X }] });
    }
    return Response.json({ id: X, lateCancellationHours: 24 });
  };
  return {
    calls,
    api: createApiClient({
      baseUrl: new URL('http://api.internal:8080/'),
      accessToken: 't',
      fetch,
    }),
  };
}

const SERVICE = {
  name: 'Sound bath',
  durationMinutes: 60,
  bufferMinutes: 15,
  priceMinor: 350_000,
  currency: 'THB',
  audience: 'b2c' as const,
  active: true,
};

describe('booking API client', () => {
  it('reads and saves the catalogue (POST to add, PUT to change)', async () => {
    const { api, calls } = fakeApi();
    expect(await api.listServices(T, B)).toEqual([{ id: X }]);
    await api.saveService(T, B, SERVICE);
    await api.saveService(T, B, SERVICE, S);
    await api.listProviders(T, B);
    await api.saveProvider(T, B, { displayName: 'Ploy', active: true, serviceIds: [S] });
    await api.saveProvider(T, B, { displayName: 'Ploy', active: true, serviceIds: [S] }, P);
    await api.listAreas(T, B);
    await api.saveArea(T, B, { name: 'Sathorn', travelMinutes: 30, active: true });
    await api.saveArea(T, B, { name: 'Sathorn', travelMinutes: 30, active: true }, A);
    expect(await api.getBookingSettings(T, B)).toMatchObject({ lateCancellationHours: 24 });
    await api.updateBookingSettings(T, B, { lateCancellationHours: 48 });
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      `GET ${BASE}/services`,
      `POST ${BASE}/services`,
      `PUT ${BASE}/services/${S}`,
      `GET ${BASE}/providers`,
      `POST ${BASE}/providers`,
      `PUT ${BASE}/providers/${P}`,
      `GET ${BASE}/areas`,
      `POST ${BASE}/areas`,
      `PUT ${BASE}/areas/${A}`,
      `GET ${BASE}/settings`,
      `PUT ${BASE}/settings`,
    ]);
    expect(calls[1]?.body).toEqual(SERVICE);
  });

  it('reads and changes a provider’s schedule', async () => {
    const { api, calls } = fakeApi();
    expect(await api.getWeeklyHours(T, B, P)).toEqual([]);
    await api.replaceWeeklyHours(T, B, P, [{ weekday: 1, startMinute: 540, endMinute: 1080 }]);
    await api.listTimeOff(T, B, P);
    await api.addTimeOff(T, B, P, {
      startsAt: '2026-12-31T00:00:00+07:00',
      endsAt: '2027-01-01T00:00:00+07:00',
    });
    await api.removeTimeOff(T, B, P, X);
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      `GET ${BASE}/providers/${P}/weekly-hours`,
      `PUT ${BASE}/providers/${P}/weekly-hours`,
      `GET ${BASE}/providers/${P}/time-off`,
      `POST ${BASE}/providers/${P}/time-off`,
      `DELETE ${BASE}/providers/${P}/time-off/${X}`,
    ]);
    expect(calls[1]?.body).toEqual({
      windows: [{ weekday: 1, startMinute: 540, endMinute: 1080 }],
    });
  });

  it('finds slots, lists, requests and moves bookings, always as the console channel', async () => {
    const { api, calls } = fakeApi();
    await api.findAvailability(T, B, {
      serviceId: S,
      areaId: A,
      from: '2026-12-07',
      to: '2026-12-07',
    });
    await api.listBookings(T, B, {
      from: '2026-12-07T00:00:00+07:00',
      to: '2026-12-08T00:00:00+07:00',
    });
    await api.requestBooking(T, B, {
      serviceId: S,
      areaId: A,
      providerId: P,
      startsAt: '2026-12-07T10:00:00+07:00',
    });
    await api.confirmBooking(T, B, X);
    await api.confirmBooking(T, B, X, S);
    await api.completeBooking(T, B, X);
    await api.markNoShow(T, B, X);
    await api.cancelBooking(T, B, X, 'emergency');
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      `GET ${BASE}/availability?serviceId=${S}&areaId=${A}&from=2026-12-07&to=2026-12-07`,
      `GET ${BASE}/bookings?from=2026-12-07T00%3A00%3A00%2B07%3A00&to=2026-12-08T00%3A00%3A00%2B07%3A00&limit=200`,
      `POST ${BASE}/bookings`,
      `POST ${BASE}/bookings/${X}/confirm`,
      `POST ${BASE}/bookings/${X}/confirm`,
      `POST ${BASE}/bookings/${X}/complete`,
      `POST ${BASE}/bookings/${X}/no-show`,
      `POST ${BASE}/bookings/${X}/cancel`,
    ]);
    expect(calls[2]?.body).toMatchObject({ channel: 'console' });
    expect(calls[3]?.body).toEqual({});
    expect(calls[4]?.body).toEqual({ customerId: S });
    expect(calls[7]?.body).toEqual({ reason: 'emergency' });
  });

  it('creates a customer (id only back) and reads one', async () => {
    const { api, calls } = fakeApi();
    expect(await api.createCustomer(T, B, { name: 'A', phone: '0812345678' })).toEqual({ id: X });
    await api.getCustomer(T, B, X);
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      `POST ${BASE}/customers`,
      `GET ${BASE}/customers/${X}`,
    ]);
  });

  it('turns a refusal into an ApiProblem', async () => {
    const { api } = fakeApi(409);
    await expect(
      api.requestBooking(T, B, { serviceId: S, areaId: A, providerId: P, startsAt: 'x' }),
    ).rejects.toBeInstanceOf(ApiProblem);
    await expect(api.removeTimeOff(T, B, P, X)).rejects.toBeInstanceOf(ApiProblem);
  });
});
