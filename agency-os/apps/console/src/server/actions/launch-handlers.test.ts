import { describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../api/client';
import { ApiProblem } from '../api/problem';
import {
  approveIntake,
  launchAttempt,
  launchPath,
  lines,
  parseIntakeForm,
  reopen,
  saveIntake,
  startStrategy,
} from './launch-handlers';

const T = '01938f3e-0000-7000-8000-000000000001';
const B = '01938f3e-0000-7000-8000-000000000002';
const PAGE = `/t/${T}/brands/${B}/launch`;

function stubApi(overrides: Record<string, unknown> = {}) {
  const ok = () => Promise.resolve(undefined);
  const launch = {
    saveIntake: vi.fn(ok),
    approveIntake: vi.fn(ok),
    reopen: vi.fn(ok),
    startStrategy: vi.fn(ok),
    ...overrides,
  };
  return { api: { launch } as unknown as ApiClient, launch };
}

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

const BAD_REFERENCE = {
  state: { status: 'error', message: 'รหัสอ้างอิงไม่ถูกต้อง กรุณารีเฟรชหน้าแล้วลองใหม่' },
};

const INTAKE = {
  goals: ' เพิ่มการจอง \n\nได้ลูกค้าองค์กร\nเพิ่มการจอง',
  b2c: 'on',
  b2cConversion: 'line_add',
  b2cDescription: ' คนทำงาน ',
  b2b: 'on',
  b2bConversion: 'b2b_quote',
  b2bDescription: 'ฝ่าย HR',
  currentSiteUrl: ' https://brand.example/ ',
  constraints: 'ห้ามอ้างผลทางการแพทย์',
};

describe('launch handlers', () => {
  it('builds the tab path and splits lines', () => {
    expect(launchPath(T, B)).toBe(PAGE);
    expect(lines(' a \r\n\nb\na')).toEqual(['a', 'b']);
  });

  it('saves the intake with both audiences, the site and the constraints', async () => {
    const { api, launch } = stubApi();
    expect(await saveIntake(api, T, B, form(INTAKE))).toEqual({
      state: { status: 'success', message: 'บันทึกโจทย์แล้ว พร้อม baseline 28/90 วันจากข้อมูลการตลาด' },
      revalidate: PAGE,
    });
    expect(launch.saveIntake).toHaveBeenCalledWith(T, B, {
      goals: ['เพิ่มการจอง', 'ได้ลูกค้าองค์กร'],
      audiences: [
        { audience: 'b2c', primaryConversion: 'line_add', description: 'คนทำงาน' },
        { audience: 'b2b', primaryConversion: 'b2b_quote', description: 'ฝ่าย HR' },
      ],
      currentSiteUrl: 'https://brand.example/',
      constraints: ['ห้ามอ้างผลทางการแพทย์'],
    });
  });

  it("passes every conversion an audience can have to the API, which checks the brand's playbook", async () => {
    const { api, launch } = stubApi();
    await saveIntake(
      api,
      T,
      B,
      form({ ...INTAKE, b2cConversion: 'quote_request', b2bConversion: 'phone_call' }),
    );
    expect(launch.saveIntake).toHaveBeenCalledWith(
      T,
      B,
      expect.objectContaining({
        audiences: [
          { audience: 'b2c', primaryConversion: 'quote_request', description: 'คนทำงาน' },
          { audience: 'b2b', primaryConversion: 'phone_call', description: 'ฝ่าย HR' },
        ],
      }),
    );
  });

  it('saves an intake for one audience without a site', async () => {
    const { api, launch } = stubApi();
    await saveIntake(api, T, B, form({ ...INTAKE, b2b: '', currentSiteUrl: '', constraints: '' }));
    expect(launch.saveIntake).toHaveBeenCalledWith(T, B, {
      goals: ['เพิ่มการจอง', 'ได้ลูกค้าองค์กร'],
      audiences: [{ audience: 'b2c', primaryConversion: 'line_add', description: 'คนทำงาน' }],
      currentSiteUrl: null,
      constraints: [],
    });
  });

  it.each([
    ['no goals', { goals: ' ' }, 'goals'],
    ['four goals', { goals: 'a\nb\nc\nd' }, 'goals'],
    ['no audience', { b2c: '', b2b: '' }, 'audiences'],
    ['a B2C without a description', { b2cDescription: '' }, 'b2cDescription'],
    ['a B2B without a description', { b2bDescription: '' }, 'b2bDescription'],
    ['an http site', { currentSiteUrl: 'http://brand.example/' }, 'currentSiteUrl'],
    [
      'eleven constraints',
      { constraints: Array.from({ length: 11 }, (_, i) => `c${String(i)}`).join('\n') },
      'constraints',
    ],
    ['an unknown conversion', { b2cConversion: 'likes' }, 'b2cConversion'],
    ['a B2C-only conversion for B2B', { b2bConversion: 'booking_request' }, 'b2bConversion'],
    ['a B2B quote for B2C', { b2cConversion: 'b2b_quote' }, 'b2cConversion'],
  ])('refuses an intake with %s before calling the API', async (_name, overrides, fieldName) => {
    const { api, launch } = stubApi();
    const outcome = await saveIntake(api, T, B, form({ ...INTAKE, ...overrides }));
    expect(outcome.state).toMatchObject({
      status: 'error',
      fieldErrors: { [fieldName]: expect.any(String) as string },
    });
    expect(launch.saveIntake).not.toHaveBeenCalled();
    expect(parseIntakeForm(form({ ...INTAKE, ...overrides })).success).toBe(false);
  });

  it('refuses bad ids before calling the API', async () => {
    const { api, launch } = stubApi();
    expect(await saveIntake(api, 'x', B, form(INTAKE))).toEqual(BAD_REFERENCE);
    expect(await approveIntake(api, T, 'x')).toEqual(BAD_REFERENCE);
    expect(await reopen(api, 'x', B, form({}))).toEqual(BAD_REFERENCE);
    expect(await startStrategy(api, 'x', B)).toEqual(BAD_REFERENCE);
    expect(Object.values(launch).every((fn) => fn.mock.calls.length === 0)).toBe(true);
  });

  it('runs the stage steps', async () => {
    const { api, launch } = stubApi();
    expect((await approveIntake(api, T, B)).state).toEqual({
      status: 'success',
      message: 'อนุมัติโจทย์แล้ว โปรเจกต์รองานวิจัยแบรนด์ที่อนุมัติแล้ว',
    });
    expect((await startStrategy(api, T, B)).revalidate).toBe(PAGE);
    expect(launch.startStrategy).toHaveBeenCalledWith(T, B);
  });

  it('reopens with a reason and an optional note', async () => {
    const { api, launch } = stubApi();
    await reopen(api, T, B, form({ to: 'research', reason: 'new_evidence', note: '' }));
    expect(launch.reopen).toHaveBeenCalledWith(T, B, { to: 'research', reason: 'new_evidence' });
    await reopen(api, T, B, form({ to: 'intake', reason: 'brief_changed', note: 'เปลี่ยนเป้า' }));
    expect(launch.reopen).toHaveBeenLastCalledWith(T, B, {
      to: 'intake',
      reason: 'brief_changed',
      note: 'เปลี่ยนเป้า',
    });
    expect((await reopen(api, T, B, form({ to: 'strategy', reason: 'whim' }))).state).toMatchObject(
      {
        status: 'error',
        fieldErrors: { to: expect.any(String) as string, reason: expect.any(String) as string },
      },
    );
  });

  it('explains known refusals in Thai, others by code, and hides everything else', async () => {
    const refuse = (problem: Error) => () => Promise.reject(problem);
    expect(
      await launchAttempt(
        refuse(new ApiProblem(409, 'CONFLICT', undefined, 'research_not_approved')),
        'x',
      ),
    ).toEqual({
      status: 'error',
      message: 'งานวิจัยแบรนด์ยังไม่ได้รับอนุมัติ อนุมัติในแท็บวิจัยแบรนด์ก่อน',
    });
    expect(await launchAttempt(refuse(new ApiProblem(403, 'FORBIDDEN', undefined)), 'x')).toEqual({
      status: 'error',
      message: 'คุณไม่มีสิทธิ์ทำรายการนี้',
    });
    expect(
      await launchAttempt(refuse(new ApiProblem(409, 'CONFLICT', undefined, 'unheard_of')), 'x'),
    ).toMatchObject({
      status: 'error',
      message: expect.stringContaining('ข้อมูลนี้ถูกเปลี่ยนแปลง') as string,
    });
    expect(await launchAttempt(refuse(new Error('boom')), 'x')).toEqual({
      status: 'error',
      message: 'ไม่สามารถติดต่อระบบได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง',
    });
  });
});
