import { describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../api/client';
import { ApiProblem } from '../api/problem';
import {
  addTimeOff,
  cancelBooking,
  confirmWithCustomer,
  createBooking,
  moveBooking,
  removeTimeOff,
  saveArea,
  saveBookingSettings,
  saveProvider,
  saveService,
  saveWeeklyHours,
} from './handlers';

const T = '01938f3e-0000-7000-8000-000000000001';
const B = '01938f3e-0000-7000-8000-000000000002';
const S = '01938f3e-0000-7000-8000-000000000003';
const P = '01938f3e-0000-7000-8000-000000000004';
const A = '01938f3e-0000-7000-8000-000000000005';
const X = '01938f3e-0000-7000-8000-000000000006';
const C = '01938f3e-0000-7000-8000-000000000007';
const PATH = `/t/${T}/brands/${B}/booking`;

function stubApi(overrides: Partial<Record<keyof ApiClient, unknown>> = {}): ApiClient {
  const ok = () => Promise.resolve(undefined);
  return {
    saveService: vi.fn(ok),
    saveArea: vi.fn(ok),
    saveProvider: vi.fn(ok),
    replaceWeeklyHours: vi.fn(ok),
    addTimeOff: vi.fn(ok),
    removeTimeOff: vi.fn(ok),
    updateBookingSettings: vi.fn(ok),
    createCustomer: vi.fn(() => Promise.resolve({ id: C })),
    requestBooking: vi.fn(() => Promise.resolve({ id: X })),
    confirmBooking: vi.fn(ok),
    completeBooking: vi.fn(ok),
    markNoShow: vi.fn(ok),
    cancelBooking: vi.fn(ok),
    ...overrides,
  } as unknown as ApiClient;
}

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

const refusing = (code: string) => () => Promise.reject(new ApiProblem(409, code, 'req-1'));
const BAD = { state: { status: 'error', message: 'รหัสอ้างอิงไม่ถูกต้อง กรุณารีเฟรชหน้าแล้วลองใหม่' } };

describe('catalogue handlers', () => {
  const service = {
    name: 'Sound bath',
    durationMinutes: '60',
    bufferMinutes: '15',
    price: '3500',
    audience: 'b2c',
    active: 'on',
  };

  it('adds a service in THB and edits one by id', async () => {
    const api = stubApi();
    expect(await saveService(api, T, B, undefined, form(service))).toEqual({
      state: { status: 'success', message: 'เพิ่มบริการ "Sound bath" แล้ว' },
      revalidate: `${PATH}/catalogue`,
    });
    expect(api.saveService).toHaveBeenCalledWith(
      T,
      B,
      {
        name: 'Sound bath',
        durationMinutes: 60,
        bufferMinutes: 15,
        priceMinor: 350_000,
        audience: 'b2c',
        active: true,
        currency: 'THB',
      },
      undefined,
    );
    expect((await saveService(api, T, B, S, form(service))).state).toEqual({
      status: 'success',
      message: 'บันทึกบริการแล้ว',
    });
    expect(vi.mocked(api.saveService).mock.calls[1]?.[3]).toBe(S);
  });

  it('adds and edits areas and providers', async () => {
    const api = stubApi();
    expect(
      (await saveArea(api, T, B, undefined, form({ name: 'Sathorn', travelMinutes: '30' }))).state
        .status,
    ).toBe('success');
    expect(
      (await saveArea(api, T, B, A, form({ name: 'Sathorn', travelMinutes: '30' }))).state,
    ).toEqual({
      status: 'success',
      message: 'บันทึกพื้นที่แล้ว',
    });
    const provider = new FormData();
    provider.set('displayName', 'Ploy');
    provider.append('serviceIds', S);
    expect((await saveProvider(api, T, B, undefined, provider)).state.status).toBe('success');
    expect((await saveProvider(api, T, B, P, provider)).state).toEqual({
      status: 'success',
      message: 'บันทึกผู้ให้บริการแล้ว',
    });
    expect(api.saveProvider).toHaveBeenCalledWith(
      T,
      B,
      { displayName: 'Ploy', active: false, serviceIds: [S] },
      P,
    );
  });

  it('refuses bad ids before parsing and invalid forms before calling the API', async () => {
    const api = stubApi();
    expect(await saveService(api, 'x', B, undefined, form(service))).toEqual(BAD);
    expect(await saveService(api, T, B, 'not-an-id', form(service))).toEqual(BAD);
    expect(await saveArea(api, T, B, 'bad', form({}))).toEqual(BAD);
    expect(await saveArea(api, 'bad', B, undefined, form({}))).toEqual(BAD);
    expect(await saveProvider(api, T, B, 'bad', form({}))).toEqual(BAD);
    expect(await saveProvider(api, T, 'bad', undefined, form({}))).toEqual(BAD);
    for (const outcome of [
      await saveService(api, T, B, undefined, form({ ...service, name: '' })),
      await saveArea(api, T, B, undefined, form({ name: '', travelMinutes: '1' })),
      await saveProvider(api, T, B, undefined, form({ displayName: '' })),
      await saveWeeklyHours(api, T, B, P, form({ 'start-1': '09:00' })),
      await addTimeOff(api, T, B, P, form({})),
      await saveBookingSettings(api, T, B, form({ lateCancellationHours: 'x' })),
    ]) {
      expect(outcome.state.status).toBe('error');
      expect(Object.keys(outcome.state)).toContain('fieldErrors');
    }
    expect(api.saveService).not.toHaveBeenCalled();
    expect(api.replaceWeeklyHours).not.toHaveBeenCalled();
  });

  it('shows the API refusing a duplicate name as a Thai message', async () => {
    const api = stubApi({ saveService: refusing('CONFLICT') });
    const { state } = await saveService(api, T, B, undefined, form(service));
    expect(state.status).toBe('error');
    expect(JSON.stringify(state)).toContain('มีอยู่แล้ว');
  });
});

describe('schedule handlers', () => {
  it('replaces weekly hours, adds and removes time off, and saves the policy', async () => {
    const api = stubApi();
    const hours = await saveWeeklyHours(
      api,
      T,
      B,
      P,
      form({ 'start-1': '09:00', 'end-1': '18:00' }),
    );
    expect(hours).toEqual({
      state: { status: 'success', message: 'บันทึกเวลาทำงานแล้ว' },
      revalidate: `${PATH}/providers/${P}`,
    });
    expect(api.replaceWeeklyHours).toHaveBeenCalledWith(T, B, P, [
      { weekday: 1, startMinute: 540, endMinute: 1080 },
    ]);
    expect(
      (await addTimeOff(api, T, B, P, form({ startDate: '2026-12-31', endDate: '2027-01-01' })))
        .state.status,
    ).toBe('success');
    expect(api.addTimeOff).toHaveBeenCalledWith(T, B, P, {
      startsAt: '2026-12-31T00:00:00+07:00',
      endsAt: '2027-01-01T00:00:00+07:00',
    });
    expect((await removeTimeOff(api, T, B, P, X)).state).toEqual({
      status: 'success',
      message: 'ลบวันหยุดแล้ว',
    });
    expect(
      (await saveBookingSettings(api, T, B, form({ lateCancellationHours: '48' }))).revalidate,
    ).toBe(`${PATH}/catalogue`);
    expect(api.updateBookingSettings).toHaveBeenCalledWith(T, B, { lateCancellationHours: 48 });
  });

  it('refuses bad ids', async () => {
    const api = stubApi();
    expect(await saveWeeklyHours(api, T, B, 'x', form({}))).toEqual(BAD);
    expect(await addTimeOff(api, T, 'x', P, form({}))).toEqual(BAD);
    expect(await removeTimeOff(api, T, B, P, 'x')).toEqual(BAD);
    expect(await saveBookingSettings(api, 'x', B, form({}))).toEqual(BAD);
  });
});

describe('createBooking', () => {
  const slot = `${P}|2026-12-07T02:30:00.000Z`;

  it('adds the customer, requests the slot with them, confirms, and opens the list', async () => {
    const api = stubApi();
    const outcome = await createBooking(
      api,
      T,
      B,
      form({
        serviceId: S,
        areaId: A,
        slot,
        name: 'Somchai',
        phone: '0812345678',
        confirmNow: 'on',
      }),
    );
    expect(outcome).toEqual({
      state: { status: 'success', message: 'จองและยืนยันแล้ว' },
      revalidate: PATH,
      redirectTo: PATH,
    });
    expect(api.createCustomer).toHaveBeenCalledWith(T, B, { name: 'Somchai', phone: '0812345678' });
    expect(api.requestBooking).toHaveBeenCalledWith(T, B, {
      serviceId: S,
      areaId: A,
      providerId: P,
      startsAt: '2026-12-07T02:30:00.000Z',
      customerId: C,
    });
    expect(api.confirmBooking).toHaveBeenCalledWith(T, B, X);
  });

  it('requests without a customer and without confirming', async () => {
    const api = stubApi();
    const outcome = await createBooking(api, T, B, form({ serviceId: S, areaId: A, slot }));
    expect(outcome.state).toEqual({
      status: 'success',
      message: 'สร้างคำขอจองแล้ว รอยืนยันในรายการจอง',
    });
    expect(api.createCustomer).not.toHaveBeenCalled();
    expect(api.confirmBooking).not.toHaveBeenCalled();
  });

  it('says the slot was taken when the API answers CONFLICT, and stays on the page', async () => {
    const api = stubApi({ requestBooking: refusing('CONFLICT') });
    const outcome = await createBooking(api, T, B, form({ serviceId: S, areaId: A, slot }));
    expect(outcome).toEqual({
      state: { status: 'error', message: 'เวลานี้ถูกจองไปแล้วหรือไม่ว่างแล้ว กรุณาเลือกเวลาอื่น' },
      revalidate: PATH,
    });
  });

  it('reports other refusals and an unreachable API in Thai', async () => {
    const forbidden = stubApi({
      requestBooking: () => Promise.reject(new ApiProblem(403, 'FORBIDDEN', undefined)),
    });
    expect(
      (await createBooking(forbidden, T, B, form({ serviceId: S, areaId: A, slot }))).state,
    ).toEqual({
      status: 'error',
      message: 'คุณไม่มีสิทธิ์ทำรายการนี้',
    });
    const down = stubApi({ requestBooking: () => Promise.reject(new TypeError('fetch failed')) });
    expect(
      (await createBooking(down, T, B, form({ serviceId: S, areaId: A, slot }))).state,
    ).toEqual({ status: 'error', message: 'ไม่สามารถติดต่อระบบได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง' });
  });

  it('refuses bad ids and an invalid form', async () => {
    const api = stubApi();
    expect(await createBooking(api, 'x', B, form({}))).toEqual(BAD);
    expect((await createBooking(api, T, B, form({ serviceId: S, areaId: A }))).state.status).toBe(
      'error',
    );
    expect(api.requestBooking).not.toHaveBeenCalled();
  });
});

describe('booking moves', () => {
  it.each([
    ['confirm', 'confirmBooking', 'ยืนยันการจองแล้ว'],
    ['complete', 'completeBooking', 'บันทึกว่าให้บริการแล้ว'],
    ['no_show', 'markNoShow', 'บันทึกว่าลูกค้าไม่มาตามนัดแล้ว'],
  ] as const)('%s calls %s', async (move, method, message) => {
    const api = stubApi();
    expect(await moveBooking(api, T, B, X, move)).toEqual({
      state: { status: 'success', message },
      revalidate: PATH,
    });
    expect(api[method]).toHaveBeenCalledWith(T, B, X);
  });

  it('refuses an unknown move or id', async () => {
    const api = stubApi();
    expect(await moveBooking(api, T, B, X, 'teleport')).toEqual(BAD);
    expect(await moveBooking(api, T, B, 'x', 'confirm')).toEqual(BAD);
  });

  it('adds the customer and confirms with them', async () => {
    const api = stubApi();
    const outcome = await confirmWithCustomer(api, T, B, X, form({ name: 'A', lineId: 'abc' }));
    expect(outcome.state).toEqual({ status: 'success', message: 'เพิ่มลูกค้าและยืนยันการจองแล้ว' });
    expect(api.confirmBooking).toHaveBeenCalledWith(T, B, X, C);
    expect((await confirmWithCustomer(api, T, B, X, form({ name: 'A' }))).state.status).toBe(
      'error',
    );
    expect(await confirmWithCustomer(api, T, B, 'x', form({}))).toEqual(BAD);
  });

  it('cancels with a reason from the list', async () => {
    const api = stubApi();
    expect((await cancelBooking(api, T, B, X, form({ reason: 'duplicate' }))).state).toEqual({
      status: 'success',
      message: 'ยกเลิกการจองแล้ว',
    });
    expect(api.cancelBooking).toHaveBeenCalledWith(T, B, X, 'duplicate');
    expect((await cancelBooking(api, T, B, X, form({ reason: '' }))).state.status).toBe('error');
    expect(await cancelBooking(api, 'x', B, X, form({}))).toEqual(BAD);
  });
});
