import { describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../api/client';
import { ApiProblem } from '../api/problem';
import {
  audiencePath,
  decidePersona,
  decidePlannerExport,
  parsePersonaDecisionForm,
  parsePlannerExportDecisionForm,
  retirePersona,
} from './insight-handlers';

const T = '01938f3e-0000-7000-8000-000000000001';
const B = '01938f3e-0000-7000-8000-000000000002';
const X = '01938f3e-0000-7000-8000-000000000003';
const PAGE = `/t/${T}/brands/${B}/audience`;

function stubApi(overrides: Record<string, unknown> = {}) {
  const ok = () => Promise.resolve(undefined);
  const insight = {
    decidePersona: vi.fn(ok),
    retirePersona: vi.fn(ok),
    decidePlannerExport: vi.fn(ok),
    ...overrides,
  };
  return { api: { insight } as unknown as ApiClient, insight };
}

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

const BAD_REFERENCE = {
  state: { status: 'error', message: 'รหัสอ้างอิงไม่ถูกต้อง กรุณารีเฟรชหน้าแล้วลองใหม่' },
};

describe('insight handlers', () => {
  it('builds the tab path', () => {
    expect(audiencePath(T, B)).toBe(PAGE);
  });

  it('confirms or rejects a persona with its note, and refuses a form without a decision', async () => {
    const { api, insight } = stubApi();
    expect(await decidePersona(api, T, B, X, form({ decision: 'approve', note: '' }))).toEqual({
      state: { status: 'success', message: 'ยืนยันกลุ่มลูกค้านี้แล้ว คอนเทนต์ใหม่เลือกใช้ได้' },
      revalidate: PAGE,
    });
    expect(insight.decidePersona).toHaveBeenCalledWith(T, B, X, 'approve', undefined);
    const rejected = await decidePersona(
      api,
      T,
      B,
      X,
      form({ decision: 'reject', note: ' กว้างไป ' }),
    );
    expect(rejected.state).toMatchObject({ message: 'บันทึกว่าไม่ยืนยันแล้ว' });
    expect(insight.decidePersona).toHaveBeenLastCalledWith(T, B, X, 'reject', 'กว้างไป');
    expect((await decidePersona(api, T, B, X, form({}))).state).toMatchObject({
      fieldErrors: { decision: 'กรุณาเลือกยืนยันหรือไม่ยืนยัน' },
    });
    expect(await decidePersona(api, T, B, 'x', form({ decision: 'approve' }))).toEqual(
      BAD_REFERENCE,
    );
    expect(insight.decidePersona).toHaveBeenCalledTimes(2);
  });

  it('shows a refusal from the API (no approval rights) as an error', async () => {
    const { api } = stubApi({
      decidePersona: vi.fn(() => Promise.reject(new ApiProblem(403, 'FORBIDDEN', 'req-1'))),
    });
    const refused = await decidePersona(api, T, B, X, form({ decision: 'approve' }));
    expect(refused.state).toMatchObject({ status: 'error' });
    expect(refused.revalidate).toBe(PAGE);
  });

  it('retires a persona and refuses a bad reference', async () => {
    const { api, insight } = stubApi();
    expect((await retirePersona(api, T, B, X)).state).toMatchObject({
      status: 'success',
      message: 'เลิกใช้กลุ่มลูกค้านี้แล้ว',
    });
    expect(insight.retirePersona).toHaveBeenCalledWith(T, B, X);
    expect(await retirePersona(api, T, 'x', X)).toEqual(BAD_REFERENCE);
  });

  it('caps the note', () => {
    expect(
      parsePersonaDecisionForm(form({ decision: 'approve', note: 'ก'.repeat(2001) })).success,
    ).toBe(false);
    expect(
      parsePlannerExportDecisionForm(form({ decision: 'reject', note: 'ก'.repeat(2001) })).success,
    ).toBe(false);
  });

  it('approves or rejects a planner export with its note, and refuses a bad form or reference', async () => {
    const { api, insight } = stubApi();
    expect(
      await decidePlannerExport(api, T, B, X, form({ decision: 'approve', note: '' })),
    ).toEqual({
      state: {
        status: 'success',
        message: 'อนุมัติแล้ว บันทึกเป็นหลักฐานและนับปริมาณการค้นหาเป็นดีมานด์',
      },
      revalidate: PAGE,
    });
    expect(insight.decidePlannerExport).toHaveBeenCalledWith(T, B, X, 'approve', undefined);
    const rejected = await decidePlannerExport(
      api,
      T,
      B,
      X,
      form({ decision: 'reject', note: ' ช่วงเวลาผิด ' }),
    );
    expect(rejected.state).toMatchObject({ message: 'บันทึกว่าไม่อนุมัติแล้ว' });
    expect(insight.decidePlannerExport).toHaveBeenLastCalledWith(T, B, X, 'reject', 'ช่วงเวลาผิด');
    expect(
      (await decidePlannerExport(api, T, B, X, form({ decision: 'maybe' }))).state,
    ).toMatchObject({ fieldErrors: { decision: 'กรุณาเลือกอนุมัติหรือไม่อนุมัติ' } });
    expect(await decidePlannerExport(api, T, B, '../x', form({ decision: 'approve' }))).toEqual(
      BAD_REFERENCE,
    );
    expect(insight.decidePlannerExport).toHaveBeenCalledTimes(2);
  });

  it('shows a refused planner decision (no approval rights, already decided) as an error', async () => {
    const { api } = stubApi({
      decidePlannerExport: vi.fn(() => Promise.reject(new ApiProblem(409, 'CONFLICT', 'req-2'))),
    });
    const refused = await decidePlannerExport(api, T, B, X, form({ decision: 'approve' }));
    expect(refused.state).toMatchObject({ status: 'error' });
    expect(refused.revalidate).toBe(PAGE);
  });
});
