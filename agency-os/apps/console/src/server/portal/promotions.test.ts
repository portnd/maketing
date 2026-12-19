import { describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../api/client';
import { ApiProblem } from '../api/problem';
import { addPromotion, promotionsPath, switchPromotion } from './promotions';

const T = '01938f3e-0000-7000-8000-000000000001';
const B = '01938f3e-0000-7000-8000-000000000002';
const P = '01938f3e-0000-7000-8000-000000000003';
const PAGE = `/portal/t/${T}/brands/${B}/promotions`;

function stubApi(fail?: Error) {
  const respond = () => (fail === undefined ? Promise.resolve({}) : Promise.reject(fail));
  const api = { addPromotion: vi.fn(respond), updatePromotion: vi.fn(respond) };
  return { api, client: api as unknown as ApiClient };
}

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

describe('promotionsPath', () => {
  it('is the brand page in the portal', () => {
    expect(promotionsPath(T, B)).toBe(PAGE);
  });
});

describe('addPromotion', () => {
  it('sends the offer trimmed, as the client, leaving blank days to the API', async () => {
    const { api, client } = stubApi();
    const outcome = await addPromotion(
      client,
      T,
      B,
      'client',
      form({
        name: '  บัตรของขวัญ ',
        offer: ' บัตร 1,000 บาท\nใช้ได้ทุกบริการ ',
        startsOn: '',
        endsOn: '',
      }),
    );
    expect(api.addPromotion).toHaveBeenCalledWith(T, B, {
      name: 'บัตรของขวัญ',
      offer: 'บัตร 1,000 บาท\nใช้ได้ทุกบริการ',
      origin: 'client',
    });
    expect(outcome).toEqual({
      state: { status: 'success', message: 'บันทึกโปรแล้ว ทีมงานจะใช้โปรนี้ในงานต่อจากนี้' },
      revalidate: PAGE,
    });
  });

  it('passes the days when given, and the team as the one who added it', async () => {
    const { api, client } = stubApi();
    await addPromotion(
      client,
      T,
      B,
      'team',
      form({ name: 'ปีใหม่', offer: 'ลด 10%', startsOn: '2026-12-25', endsOn: '2027-01-15' }),
    );
    expect(api.addPromotion).toHaveBeenCalledWith(T, B, {
      name: 'ปีใหม่',
      offer: 'ลด 10%',
      origin: 'team',
      startsOn: '2026-12-25',
      endsOn: '2027-01-15',
    });
  });

  it.each([
    [{ name: '', offer: 'x' }, 'name', 'กรุณาตั้งชื่อโปร'],
    [{ name: 'x', offer: '   ' }, 'offer', 'บอกหน่อยว่าลูกค้าได้อะไร ราคาเท่าไร'],
    [{ name: 'x'.repeat(121), offer: 'x' }, 'name', 'ชื่อโปรยาวได้ไม่เกิน 120 ตัวอักษร'],
    [{ name: 'x', offer: 'x', startsOn: '25/12/2026' }, 'startsOn', 'กรุณาเลือกวันที่'],
    [
      { name: 'x', offer: 'x', startsOn: '2026-12-25', endsOn: '2026-12-20' },
      'endsOn',
      'วันสุดท้ายต้องไม่ก่อนวันเริ่ม',
    ],
  ])('refuses %o before calling the API', async (fields, field, message) => {
    const { api, client } = stubApi();
    const outcome = await addPromotion(client, T, B, 'client', form(fields));
    expect(outcome.state).toMatchObject({ status: 'error', fieldErrors: { [field]: message } });
    expect(api.addPromotion).not.toHaveBeenCalled();
  });

  it.each([
    ['not-an-id', B, 'client'],
    [T, B, 'found'],
    [T, B, undefined],
  ])('refuses a bad reference (%s, %s, %s)', async (tenantId, brandId, origin) => {
    const { api, client } = stubApi();
    const outcome = await addPromotion(
      client,
      tenantId,
      brandId,
      origin,
      form({ name: 'x', offer: 'x' }),
    );
    expect(outcome.state.status).toBe('error');
    expect(outcome.revalidate).toBeUndefined();
    expect(api.addPromotion).not.toHaveBeenCalled();
  });

  it("shows the API's refusal in Thai and an outage as a generic message", async () => {
    const refused = await addPromotion(
      stubApi(new ApiProblem(403, 'FORBIDDEN', undefined)).client,
      T,
      B,
      'client',
      form({ name: 'x', offer: 'x' }),
    );
    expect(refused.state.status).toBe('error');
    const down = await addPromotion(
      stubApi(new Error('ECONNREFUSED secret detail')).client,
      T,
      B,
      'client',
      form({ name: 'x', offer: 'x' }),
    );
    expect(down.state).toEqual({
      status: 'error',
      message: 'ไม่สามารถติดต่อระบบได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง',
    });
  });
});

describe('switchPromotion', () => {
  it('switches an offer off, and back on, and says what that means', async () => {
    const { api, client } = stubApi();
    const off = await switchPromotion(client, T, B, P, false);
    const on = await switchPromotion(client, T, B, P, true);
    expect(api.updatePromotion.mock.calls).toEqual([
      [T, B, P, { active: false }],
      [T, B, P, { active: true }],
    ]);
    expect(off).toEqual({
      state: { status: 'success', message: 'ปิดโปรนี้แล้ว ทีมงานจะไม่ใช้โปรนี้ในงานใหม่' },
      revalidate: PAGE,
    });
    expect(on.state).toEqual({ status: 'success', message: 'เปิดโปรนี้อีกครั้งแล้ว' });
  });

  it.each([
    [T, B, 'nope', false],
    [T, B, P, 'false'],
  ])('refuses a bad reference (%s, %s, %s, %o)', async (tenantId, brandId, id, active) => {
    const { api, client } = stubApi();
    expect((await switchPromotion(client, tenantId, brandId, id, active)).state.status).toBe(
      'error',
    );
    expect(api.updatePromotion).not.toHaveBeenCalled();
  });
});
