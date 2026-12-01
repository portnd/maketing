import { describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../api/client';
import { ApiProblem } from '../api/problem';
import {
  addDocument,
  approveProfile,
  createBrand,
  decideApproval,
  eraseDocument,
  requestProfileExtraction,
  searchBrand,
} from './handlers';

const T = '01938f3e-0000-7000-8000-000000000001';
const B = '01938f3e-0000-7000-8000-000000000002';
const D = '01938f3e-0000-7000-8000-000000000003';
const A = '01938f3e-0000-7000-8000-000000000004';
const X = '01938f3e-0000-7000-8000-000000000005';

function stubApi(overrides: Partial<Record<keyof ApiClient, unknown>> = {}): ApiClient {
  const ok = () => Promise.resolve(undefined);
  return {
    createBrand: vi.fn(ok),
    addDocument: vi.fn(ok),
    eraseDocument: vi.fn(ok),
    search: vi.fn(() => Promise.resolve([])),
    approveProfile: vi.fn(ok),
    requestProfileExtraction: vi.fn(() => Promise.resolve({ id: X })),
    decideApproval: vi.fn(ok),
    ...overrides,
  } as unknown as ApiClient;
}

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

const forbidden = () => Promise.reject(new ApiProblem(403, 'FORBIDDEN', 'req-1'));

describe('createBrand', () => {
  it('creates the brand with the trimmed name and refreshes the brand list', async () => {
    const api = stubApi();
    const outcome = await createBrand(api, T, form({ name: '  Sound Healing  ' }));
    expect(api.createBrand).toHaveBeenCalledWith(T, 'Sound Healing');
    expect(outcome).toEqual({
      state: { status: 'success', message: 'สร้างแบรนด์ "Sound Healing" แล้ว' },
      revalidate: `/t/${T}`,
    });
  });

  it('reports an empty name on its field without calling the API', async () => {
    const api = stubApi();
    const outcome = await createBrand(api, T, form({ name: '   ' }));
    expect(outcome.state).toMatchObject({
      status: 'error',
      fieldErrors: { name: 'กรุณากรอกชื่อแบรนด์' },
    });
    expect(api.createBrand).not.toHaveBeenCalled();
  });

  it.each([['not-a-uuid'], [undefined], [42]])(
    'rejects a tampered tenant id %j',
    async (tenantId) => {
      const api = stubApi();
      const outcome = await createBrand(api, tenantId, form({ name: 'x' }));
      expect(outcome.state.status).toBe('error');
      expect(api.createBrand).not.toHaveBeenCalled();
    },
  );

  it('shows the API refusal in Thai', async () => {
    const outcome = await createBrand(
      stubApi({ createBrand: vi.fn(forbidden) }),
      T,
      form({ name: 'x' }),
    );
    expect(outcome.state).toEqual({
      status: 'error',
      message: 'คุณไม่มีสิทธิ์ทำรายการนี้ (รหัสอ้างอิง req-1)',
    });
  });

  it('hides unexpected errors behind a generic message', async () => {
    const boom = () => Promise.reject(new Error('ECONNREFUSED 10.0.0.5:8080'));
    const outcome = await createBrand(
      stubApi({ createBrand: vi.fn(boom) }),
      T,
      form({ name: 'x' }),
    );
    expect(outcome.state).toEqual({
      status: 'error',
      message: 'ไม่สามารถติดต่อระบบได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง',
    });
  });
});

describe('addDocument', () => {
  const valid = { kind: 'faq', title: ' FAQ ', text: ' ถาม ตอบ ', sourceUri: '' };

  it('adds the document without an empty source link', async () => {
    const api = stubApi();
    const outcome = await addDocument(api, T, B, form(valid));
    expect(api.addDocument).toHaveBeenCalledWith(T, B, {
      kind: 'faq',
      title: 'FAQ',
      text: 'ถาม ตอบ',
    });
    expect(outcome.revalidate).toBe(`/t/${T}/brands/${B}`);
    expect(outcome.state.status).toBe('success');
  });

  it('passes a source link when given', async () => {
    const api = stubApi();
    await addDocument(api, T, B, form({ ...valid, sourceUri: ' https://example.com/a ' }));
    expect(api.addDocument).toHaveBeenCalledWith(T, B, {
      kind: 'faq',
      title: 'FAQ',
      text: 'ถาม ตอบ',
      sourceUri: 'https://example.com/a',
    });
  });

  it('reports every invalid field at once', async () => {
    const api = stubApi();
    const outcome = await addDocument(
      api,
      T,
      B,
      form({ kind: 'secret', title: '', text: '', sourceUri: 'javascript:alert(1)' }),
    );
    expect(outcome.state).toMatchObject({
      status: 'error',
      fieldErrors: {
        kind: 'กรุณาเลือกประเภทเอกสาร',
        title: 'กรุณากรอกชื่อเอกสาร',
        text: 'กรุณาใส่เนื้อหาเอกสาร',
        sourceUri: 'ลิงก์ต้นทางต้องขึ้นต้นด้วย http:// หรือ https://',
      },
    });
    expect(api.addDocument).not.toHaveBeenCalled();
  });

  it('rejects a tampered brand id', async () => {
    const api = stubApi();
    expect((await addDocument(api, T, '../admin', form(valid))).state.status).toBe('error');
    expect(api.addDocument).not.toHaveBeenCalled();
  });
});

describe('eraseDocument', () => {
  it('erases with the chosen legal reason', async () => {
    const api = stubApi();
    const outcome = await eraseDocument(api, T, B, D, form({ reason: 'data_subject_request' }));
    expect(api.eraseDocument).toHaveBeenCalledWith(T, B, D, 'data_subject_request');
    expect(outcome.state.status).toBe('success');
  });

  it('requires a reason', async () => {
    const api = stubApi();
    const outcome = await eraseDocument(api, T, B, D, form({}));
    expect(outcome.state).toMatchObject({ fieldErrors: { reason: 'กรุณาเลือกเหตุผลในการลบ' } });
    expect(api.eraseDocument).not.toHaveBeenCalled();
  });

  it('rejects a tampered document id', async () => {
    const api = stubApi();
    expect(
      (await eraseDocument(api, T, B, 'x', form({ reason: 'client_request' }))).state.status,
    ).toBe('error');
    expect(api.eraseDocument).not.toHaveBeenCalled();
  });
});

describe('searchBrand', () => {
  it('returns the hits with the trimmed query', async () => {
    const hits = [
      { documentId: D, documentTitle: 'T', documentKind: 'faq', content: 'c', score: 0.9 },
    ];
    const api = stubApi({ search: vi.fn(() => Promise.resolve(hits)) });
    expect(await searchBrand(api, T, B, form({ query: ' ราคา ' }))).toEqual({
      status: 'results',
      query: 'ราคา',
      hits,
    });
    expect(api.search).toHaveBeenCalledWith(T, B, 'ราคา');
  });

  it('asks for a query when it is empty', async () => {
    expect(await searchBrand(stubApi(), T, B, form({ query: ' ' }))).toMatchObject({
      status: 'error',
      fieldErrors: { query: 'กรุณาพิมพ์สิ่งที่ต้องการค้นหา' },
    });
  });

  it('explains API refusals and hides other failures', async () => {
    const refused = stubApi({
      search: vi.fn(() => Promise.reject(new ApiProblem(500, 'CONFIG_INVALID', undefined))),
    });
    expect(await searchBrand(refused, T, B, form({ query: 'x' }))).toMatchObject({
      status: 'error',
      message: expect.stringContaining('ยังตั้งค่าไม่ครบ') as string,
    });
    const broken = stubApi({ search: vi.fn(() => Promise.reject(new Error('socket hang up'))) });
    expect(await searchBrand(broken, T, B, form({ query: 'x' }))).toEqual({
      status: 'error',
      message: 'ไม่สามารถค้นหาได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง',
    });
  });

  it('rejects tampered ids', async () => {
    expect((await searchBrand(stubApi(), 'x', B, form({ query: 'x' }))).status).toBe('error');
  });
});

describe('approveProfile', () => {
  it('approves the version and refreshes the profile pages', async () => {
    const api = stubApi();
    const outcome = await approveProfile(api, T, B, 3);
    expect(api.approveProfile).toHaveBeenCalledWith(T, B, 3);
    expect(outcome.revalidate).toBe(`/t/${T}/brands/${B}/profiles`);
    expect(outcome.state.status).toBe('success');
  });

  it.each([[0], [-1], [1.5], ['abc']])('rejects version %j', async (version) => {
    const api = stubApi();
    expect((await approveProfile(api, T, B, version)).state.status).toBe('error');
    expect(api.approveProfile).not.toHaveBeenCalled();
  });
});

describe('requestProfileExtraction', () => {
  it('opens the job status page after starting it', async () => {
    const outcome = await requestProfileExtraction(stubApi(), T, B);
    expect(outcome.redirectTo).toBe(`/t/${T}/brands/${B}/profiles/extractions/${X}`);
  });

  it('stays on the page with the reason when the API refuses', async () => {
    const outcome = await requestProfileExtraction(
      stubApi({ requestProfileExtraction: vi.fn(forbidden) }),
      T,
      B,
    );
    expect(outcome.redirectTo).toBeUndefined();
    expect(outcome.state.status).toBe('error');
  });

  it('rejects tampered ids', async () => {
    expect((await requestProfileExtraction(stubApi(), T, 'x')).state.status).toBe('error');
  });
});

describe('decideApproval', () => {
  it.each([
    ['approve', 'อนุมัติแล้ว'],
    ['reject', 'ไม่อนุมัติแล้ว'],
  ])('records %s with the note', async (decision, message) => {
    const api = stubApi();
    const outcome = await decideApproval(api, T, A, form({ decision, note: ' ok ' }));
    expect(api.decideApproval).toHaveBeenCalledWith(T, A, decision, 'ok');
    expect(outcome).toEqual({
      state: { status: 'success', message },
      revalidate: `/t/${T}/approvals`,
    });
  });

  it('omits an empty note', async () => {
    const api = stubApi();
    await decideApproval(api, T, A, form({ decision: 'approve', note: '' }));
    expect(api.decideApproval).toHaveBeenCalledWith(T, A, 'approve', undefined);
  });

  it('requires a decision', async () => {
    const api = stubApi();
    const outcome = await decideApproval(api, T, A, form({ note: 'x' }));
    expect(outcome.state).toMatchObject({ fieldErrors: { decision: 'กรุณาเลือกอนุมัติหรือไม่อนุมัติ' } });
    expect(api.decideApproval).not.toHaveBeenCalled();
  });

  it('rejects a note over 2,000 characters', async () => {
    const outcome = await decideApproval(
      stubApi(),
      T,
      A,
      form({ decision: 'approve', note: 'x'.repeat(2001) }),
    );
    expect(outcome.state).toMatchObject({
      fieldErrors: { note: 'หมายเหตุยาวได้ไม่เกิน 2,000 ตัวอักษร' },
    });
  });

  it('rejects a tampered approval id', async () => {
    expect(
      (await decideApproval(stubApi(), T, 'x', form({ decision: 'approve' }))).state.status,
    ).toBe('error');
  });
});
