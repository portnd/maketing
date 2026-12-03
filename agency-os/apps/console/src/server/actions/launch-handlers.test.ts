import { describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../api/client';
import { ApiProblem } from '../api/problem';
import {
  approveIntake,
  captureGeoBaseline,
  clearWaiver,
  decideGate,
  launchAttempt,
  launchPath,
  lines,
  parseIntakeForm,
  reopen,
  requestPerformanceRun,
  saveIntake,
  sendToContent,
  setWaiver,
  startStrategy,
  submitGate,
} from './launch-handlers';

const T = '01938f3e-0000-7000-8000-000000000001';
const B = '01938f3e-0000-7000-8000-000000000002';
const X = '01938f3e-0000-7000-8000-000000000003';
const PAGE = `/t/${T}/brands/${B}/launch`;

function stubApi(overrides: Record<string, unknown> = {}) {
  const ok = () => Promise.resolve(undefined);
  const launch = {
    saveIntake: vi.fn(ok),
    approveIntake: vi.fn(ok),
    submitGate: vi.fn(ok),
    decideGate: vi.fn(ok),
    reopen: vi.fn(ok),
    startStrategy: vi.fn(ok),
    setPerformanceWaiver: vi.fn(ok),
    sendToContent: vi.fn(ok),
    captureGeoBaseline: vi.fn(ok),
    requestPerformanceRun: vi.fn(ok),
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
    expect(await submitGate(api, T, B, 'go_live')).toEqual(BAD_REFERENCE);
    expect(await decideGate(api, T, B, 'go_live', form({ decision: 'approve' }))).toEqual(
      BAD_REFERENCE,
    );
    expect(await reopen(api, 'x', B, form({}))).toEqual(BAD_REFERENCE);
    expect(await startStrategy(api, 'x', B)).toEqual(BAD_REFERENCE);
    expect(await setWaiver(api, 'x', B, form({}))).toEqual(BAD_REFERENCE);
    expect(await clearWaiver(api, 'x', B)).toEqual(BAD_REFERENCE);
    expect(await sendToContent(api, T, B, 'nope')).toEqual(BAD_REFERENCE);
    expect(await captureGeoBaseline(api, 'x', B)).toEqual(BAD_REFERENCE);
    expect(await requestPerformanceRun(api, 'x', B, form({}))).toEqual(BAD_REFERENCE);
    expect(Object.values(launch).every((fn) => fn.mock.calls.length === 0)).toBe(true);
  });

  it('runs the stage steps and gates', async () => {
    const { api, launch } = stubApi();
    expect((await approveIntake(api, T, B)).state).toMatchObject({ status: 'success' });
    expect((await submitGate(api, T, B, 'research_approved')).state).toEqual({
      status: 'success',
      message: 'ส่ง Research Dossier ขออนุมัติแล้ว',
    });
    expect((await submitGate(api, T, B, 'personas_confirmed')).state).toEqual({
      status: 'success',
      message: 'ส่งให้ลูกค้ายืนยันกลุ่มลูกค้าแล้ว',
    });
    expect((await startStrategy(api, T, B)).revalidate).toBe(PAGE);
    expect(launch.submitGate).toHaveBeenLastCalledWith(T, B, 'personas_confirmed');
  });

  it('decides a gate with its note, and refuses a form without a decision', async () => {
    const { api, launch } = stubApi();
    expect(
      (await decideGate(api, T, B, 'personas_confirmed', form({ decision: 'approve', note: ' ' })))
        .state,
    ).toEqual({ status: 'success', message: 'อนุมัติแล้ว' });
    expect(launch.decideGate).toHaveBeenCalledWith(
      T,
      B,
      'personas_confirmed',
      'approve',
      undefined,
    );
    expect(
      (
        await decideGate(
          api,
          T,
          B,
          'research_approved',
          form({ decision: 'reject', note: 'เพิ่มคู่แข่ง' }),
        )
      ).state,
    ).toEqual({ status: 'success', message: 'บันทึกว่าไม่อนุมัติแล้ว' });
    expect(launch.decideGate).toHaveBeenLastCalledWith(
      T,
      B,
      'research_approved',
      'reject',
      'เพิ่มคู่แข่ง',
    );
    expect((await decideGate(api, T, B, 'research_approved', form({}))).state).toMatchObject({
      status: 'error',
      fieldErrors: { decision: 'กรุณาเลือกอนุมัติหรือไม่อนุมัติ' },
    });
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

  it('sets and clears the performance waiver', async () => {
    const { api, launch } = stubApi();
    await setWaiver(api, T, B, form({ reason: ' ยังไม่มีเว็บเดิม เริ่มใหม่ ' }));
    expect(launch.setPerformanceWaiver).toHaveBeenCalledWith(T, B, 'ยังไม่มีเว็บเดิม เริ่มใหม่');
    expect((await setWaiver(api, T, B, form({ reason: 'สั้น' }))).state).toMatchObject({
      fieldErrors: { reason: 'เหตุผลต้องยาวอย่างน้อย 10 ตัวอักษร' },
    });
    await clearWaiver(api, T, B);
    expect(launch.setPerformanceWaiver).toHaveBeenLastCalledWith(T, B, null);
  });

  it('sends an opportunity, captures the GEO baseline and requests a measurement', async () => {
    const { api, launch } = stubApi();
    expect((await sendToContent(api, T, B, X)).state).toEqual({
      status: 'success',
      message: 'ส่งไปเป็นไอเดียในแท็บคอนเทนต์แล้ว',
    });
    expect(launch.sendToContent).toHaveBeenCalledWith(T, B, X);
    expect((await captureGeoBaseline(api, T, B)).revalidate).toBe(PAGE);
    await requestPerformanceRun(api, T, B, form({ strategy: 'desktop' }));
    expect(launch.requestPerformanceRun).toHaveBeenCalledWith(T, B, 'desktop');
    expect((await requestPerformanceRun(api, T, B, form({ strategy: 'tablet' }))).state).toEqual({
      status: 'error',
      message: 'กรุณาเลือกมือถือหรือเดสก์ท็อป',
    });
  });

  it('explains known refusals in Thai, others by code, and hides everything else', async () => {
    const refuse = (problem: Error) => () => Promise.reject(problem);
    expect(
      await launchAttempt(
        refuse(new ApiProblem(409, 'CONFLICT', undefined, 'dossier_checks_failed')),
        'x',
      ),
    ).toEqual({
      status: 'error',
      message: 'Research Dossier ยังไม่ผ่านด่านคุณภาพ ดูรายการที่ไม่ผ่านในหน้านี้',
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
