import { describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../api/client';
import {
  captureGeoBaseline,
  clearWaiver,
  decideResearch,
  reopenResearch,
  requestPerformanceRun,
  researchPath,
  saveScope,
  sendToContent,
  setWaiver,
  submitResearch,
} from './research-handlers';

const T = '01938f3e-0000-7000-8000-000000000001';
const B = '01938f3e-0000-7000-8000-000000000002';
const X = '01938f3e-0000-7000-8000-000000000003';
const PAGE = `/t/${T}/brands/${B}/research`;

function stubApi() {
  const ok = () => Promise.resolve(undefined);
  const research = {
    saveScope: vi.fn(ok),
    submit: vi.fn(ok),
    decide: vi.fn(ok),
    reopen: vi.fn(ok),
    setPerformanceWaiver: vi.fn(ok),
    sendToContent: vi.fn(ok),
    captureGeoBaseline: vi.fn(ok),
    requestPerformanceRun: vi.fn(ok),
  };
  return { api: { research } as unknown as ApiClient, research };
}

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

const BAD_REFERENCE = {
  state: { status: 'error', message: 'รหัสอ้างอิงไม่ถูกต้อง กรุณารีเฟรชหน้าแล้วลองใหม่' },
};

const SCOPE = {
  goals: 'เพิ่มการจอง',
  b2c: 'on',
  b2cConversion: 'booking_request',
  b2cDescription: 'คนทำงาน',
  b2b: '',
  b2bConversion: 'b2b_quote',
  b2bDescription: '',
  currentSiteUrl: '',
  constraints: '',
};

describe('research handlers', () => {
  it('builds the tab path', () => {
    expect(researchPath(T, B)).toBe(PAGE);
  });

  it('saves the scope with the brief form rules', async () => {
    const { api, research } = stubApi();
    expect(await saveScope(api, T, B, form(SCOPE))).toEqual({
      state: {
        status: 'success',
        message: 'บันทึกขอบเขตงานวิจัยแล้ว พร้อม baseline 28/90 วันจากข้อมูลการตลาด',
      },
      revalidate: PAGE,
    });
    expect(research.saveScope).toHaveBeenCalledWith(T, B, {
      goals: ['เพิ่มการจอง'],
      audiences: [
        { audience: 'b2c', primaryConversion: 'booking_request', description: 'คนทำงาน' },
      ],
      currentSiteUrl: null,
      constraints: [],
    });
    expect((await saveScope(api, T, B, form({ ...SCOPE, goals: ' ' }))).state).toMatchObject({
      status: 'error',
      fieldErrors: { goals: expect.any(String) as string },
    });
    expect(research.saveScope).toHaveBeenCalledTimes(1);
  });

  it('refuses bad ids before calling the API', async () => {
    const { api, research } = stubApi();
    expect(await saveScope(api, 'x', B, form(SCOPE))).toEqual(BAD_REFERENCE);
    expect(await submitResearch(api, T, 'x')).toEqual(BAD_REFERENCE);
    expect(await decideResearch(api, 'x', B, form({ decision: 'approve' }))).toEqual(BAD_REFERENCE);
    expect(await reopenResearch(api, 'x', B, form({ reason: 'new_evidence' }))).toEqual(
      BAD_REFERENCE,
    );
    expect(await setWaiver(api, 'x', B, form({}))).toEqual(BAD_REFERENCE);
    expect(await clearWaiver(api, 'x', B)).toEqual(BAD_REFERENCE);
    expect(await sendToContent(api, T, B, 'nope')).toEqual(BAD_REFERENCE);
    expect(await captureGeoBaseline(api, 'x', B)).toEqual(BAD_REFERENCE);
    expect(await requestPerformanceRun(api, 'x', B, form({}))).toEqual(BAD_REFERENCE);
    expect(Object.values(research).every((fn) => fn.mock.calls.length === 0)).toBe(true);
  });

  it('submits the dossier and decides it with an optional note', async () => {
    const { api, research } = stubApi();
    expect((await submitResearch(api, T, B)).state).toEqual({
      status: 'success',
      message: 'ส่ง Research Dossier ขออนุมัติแล้ว',
    });
    expect(research.submit).toHaveBeenCalledWith(T, B);
    expect(
      (await decideResearch(api, T, B, form({ decision: 'approve', note: ' ' }))).state,
    ).toEqual({ status: 'success', message: 'อนุมัติงานวิจัยแล้ว ทุก engine ใช้ Dossier ฉบับนี้ได้' });
    expect(research.decide).toHaveBeenCalledWith(T, B, 'approve', undefined);
    expect(
      (await decideResearch(api, T, B, form({ decision: 'reject', note: 'เพิ่มคู่แข่ง' }))).state,
    ).toEqual({
      status: 'success',
      message: 'บันทึกว่าไม่อนุมัติแล้ว งานวิจัยกลับไปเก็บข้อมูลต่อ',
    });
    expect(research.decide).toHaveBeenLastCalledWith(T, B, 'reject', 'เพิ่มคู่แข่ง');
    expect((await decideResearch(api, T, B, form({}))).state).toMatchObject({
      status: 'error',
      fieldErrors: { decision: 'กรุณาเลือกอนุมัติหรือไม่อนุมัติ' },
    });
  });

  it('reopens approved research with a listed reason only', async () => {
    const { api, research } = stubApi();
    expect((await reopenResearch(api, T, B, form({ reason: 'new_evidence' }))).revalidate).toBe(
      PAGE,
    );
    expect(research.reopen).toHaveBeenCalledWith(T, B, 'new_evidence');
    expect((await reopenResearch(api, T, B, form({ reason: 'whim' }))).state).toMatchObject({
      status: 'error',
      fieldErrors: { reason: 'กรุณาเลือกเหตุผล' },
    });
    expect(research.reopen).toHaveBeenCalledTimes(1);
  });

  it('sets and clears the performance waiver', async () => {
    const { api, research } = stubApi();
    await setWaiver(api, T, B, form({ reason: ' ยังไม่มีเว็บเดิม เริ่มใหม่ ' }));
    expect(research.setPerformanceWaiver).toHaveBeenCalledWith(T, B, 'ยังไม่มีเว็บเดิม เริ่มใหม่');
    expect((await setWaiver(api, T, B, form({ reason: 'สั้น' }))).state).toMatchObject({
      fieldErrors: { reason: 'เหตุผลต้องยาวอย่างน้อย 10 ตัวอักษร' },
    });
    await clearWaiver(api, T, B);
    expect(research.setPerformanceWaiver).toHaveBeenLastCalledWith(T, B, null);
  });

  it('sends an opportunity, captures the GEO baseline and requests a measurement', async () => {
    const { api, research } = stubApi();
    expect((await sendToContent(api, T, B, X)).state).toEqual({
      status: 'success',
      message: 'ส่งไปเป็นไอเดียในแท็บคอนเทนต์แล้ว',
    });
    expect(research.sendToContent).toHaveBeenCalledWith(T, B, X);
    expect((await captureGeoBaseline(api, T, B)).revalidate).toBe(PAGE);
    await requestPerformanceRun(api, T, B, form({ strategy: 'desktop' }));
    expect(research.requestPerformanceRun).toHaveBeenCalledWith(T, B, 'desktop');
    expect((await requestPerformanceRun(api, T, B, form({ strategy: 'tablet' }))).state).toEqual({
      status: 'error',
      message: 'กรุณาเลือกมือถือหรือเดสก์ท็อป',
    });
  });
});
