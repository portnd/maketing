import { describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../api/client';
import { ApiProblem } from '../api/problem';
import {
  decideLesson,
  growthPath,
  proposeLessonRetirement,
  saveGrowthSettings,
  setTrendStatus,
} from './growth-handlers';
import { parseGrowthSettingsForm, parseLessonDecisionForm } from './growth-inputs';

const T = '01938f3e-0000-7000-8000-000000000001';
const B = '01938f3e-0000-7000-8000-000000000002';
const X = '01938f3e-0000-7000-8000-000000000003';
const PAGE = `/t/${T}/brands/${B}/growth`;

function stubApi(overrides: Record<string, unknown> = {}) {
  const ok = () => Promise.resolve(undefined);
  const growth = {
    setTrendStatus: vi.fn(ok),
    decideLesson: vi.fn(ok),
    proposeRetirement: vi.fn(ok),
    saveSettings: vi.fn(ok),
    ...overrides,
  };
  return { api: { growth } as unknown as ApiClient, growth };
}

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

const SETTINGS = {
  default: 'https://brand.example/',
  line_add: '',
  booking_request: ' https://brand.example/book ',
  quote_request: '',
  b2b_quote: '',
  phone_call: '',
  form_lead: 'https://brand.example/form',
  purchase: '',
  halfLifeWeeks: '6',
  staleAfterWeeks: '8',
};

const BAD_REFERENCE = {
  state: { status: 'error', message: 'รหัสอ้างอิงไม่ถูกต้อง กรุณารีเฟรชหน้าแล้วลองใหม่' },
};

describe('growth handlers', () => {
  it('builds the tab path', () => {
    expect(growthPath(T, B)).toBe(PAGE);
  });

  it('marks a trend used or dismissed, and refuses an unknown status or id', async () => {
    const { api, growth } = stubApi();
    expect(await setTrendStatus(api, T, B, X, 'used')).toEqual({
      state: { status: 'success', message: 'บันทึกว่าใช้เทรนด์นี้แล้ว' },
      revalidate: PAGE,
    });
    expect(growth.setTrendStatus).toHaveBeenCalledWith(T, B, X, 'used');
    expect((await setTrendStatus(api, T, B, X, 'dismissed')).state).toMatchObject({
      message: 'ซ่อนเทรนด์นี้จากบอร์ดแล้ว',
    });
    expect((await setTrendStatus(api, T, B, X, 'new')).state).toMatchObject({ status: 'success' });
    expect(await setTrendStatus(api, T, B, X, 'hot')).toEqual(BAD_REFERENCE);
    expect(await setTrendStatus(api, T, B, 'x', 'used')).toEqual(BAD_REFERENCE);
    expect(growth.setTrendStatus).toHaveBeenCalledTimes(3);
  });

  it('decides a lesson with its note, and refuses a form without a decision', async () => {
    const { api, growth } = stubApi();
    expect(await decideLesson(api, T, B, X, form({ decision: 'approve', note: '' }))).toEqual({
      state: { status: 'success', message: 'บันทึกการอนุมัติแล้ว' },
      revalidate: PAGE,
    });
    expect(growth.decideLesson).toHaveBeenCalledWith(T, B, X, 'approve', undefined);
    await decideLesson(api, T, B, X, form({ decision: 'reject', note: ' ยังเร็วไป ' }));
    expect(growth.decideLesson).toHaveBeenLastCalledWith(T, B, X, 'reject', 'ยังเร็วไป');
    expect((await decideLesson(api, T, B, X, form({}))).state).toMatchObject({
      fieldErrors: { decision: 'กรุณาเลือกอนุมัติหรือไม่อนุมัติ' },
    });
    expect(await decideLesson(api, T, B, 'x', form({ decision: 'approve' }))).toEqual(
      BAD_REFERENCE,
    );
  });

  it('puts a lesson up for retirement and shows an API refusal', async () => {
    const { api } = stubApi({
      proposeRetirement: vi.fn(() => Promise.reject(new ApiProblem(409, 'CONFLICT', 'req-9'))),
    });
    const refused = await proposeLessonRetirement(api, T, B, X);
    expect(refused.state).toMatchObject({ status: 'error' });
    expect(refused.revalidate).toBe(PAGE);
    const { api: fine } = stubApi();
    expect((await proposeLessonRetirement(fine, T, B, X)).state).toMatchObject({
      status: 'success',
    });
    expect(await proposeLessonRetirement(fine, 'x', B, X)).toEqual(BAD_REFERENCE);
  });

  it('saves the settings with emptied landing pages cleared', async () => {
    const { api, growth } = stubApi();
    expect((await saveGrowthSettings(api, T, B, form(SETTINGS))).state).toMatchObject({
      status: 'success',
    });
    expect(growth.saveSettings).toHaveBeenCalledWith(T, B, {
      landingPages: {
        default: 'https://brand.example/',
        line_add: null,
        booking_request: 'https://brand.example/book',
        quote_request: null,
        b2b_quote: null,
        phone_call: null,
        form_lead: 'https://brand.example/form',
        purchase: null,
      },
      halfLifeWeeks: 6,
      staleAfterWeeks: 8,
    });
    const invalid = await saveGrowthSettings(api, T, B, form({ ...SETTINGS, default: 'http://x' }));
    expect(invalid.state).toMatchObject({
      fieldErrors: { 'landingPages.default': 'หน้า landing ต้องขึ้นต้นด้วย https://' },
    });
    expect(await saveGrowthSettings(api, T, 'x', form(SETTINGS))).toEqual(BAD_REFERENCE);
    expect(growth.saveSettings).toHaveBeenCalledTimes(1);
  });
});

describe('growth inputs', () => {
  it.each([
    [{ halfLifeWeeks: '0' }, 'halfLifeWeeks'],
    [{ halfLifeWeeks: '53' }, 'halfLifeWeeks'],
    [{ halfLifeWeeks: '1.5' }, 'halfLifeWeeks'],
    [{ halfLifeWeeks: 'six' }, 'halfLifeWeeks'],
    [{ staleAfterWeeks: '1' }, 'staleAfterWeeks'],
    [{ b2b_quote: 'ftp://x.co' }, 'landingPages.b2b_quote'],
    [{ purchase: 'http://shop.example/' }, 'landingPages.purchase'],
  ])('refuses settings %o', (overrides, fieldName) => {
    const result = parseGrowthSettingsForm(form({ ...SETTINGS, ...overrides }));
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path.join('.')).toBe(fieldName);
  });

  it('caps the lesson note', () => {
    expect(
      parseLessonDecisionForm(form({ decision: 'approve', note: 'ก'.repeat(2001) })).success,
    ).toBe(false);
  });
});
