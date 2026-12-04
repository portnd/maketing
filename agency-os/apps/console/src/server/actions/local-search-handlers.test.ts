import { describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../api/client';
import type { LocalSearchClient } from '../api/local-search-client';
import { ApiProblem } from '../api/problem';
import {
  createRequest,
  decideItem,
  draftReply,
  generateAreaPages,
  importReviews,
  itemStep,
  localPath,
  recordFactCheck,
  recordLocation,
  recordRating,
  resolveEscalation,
  resolveFactCheck,
  updateLocation,
  updateReply,
  updateRequest,
} from './local-search-handlers';

const T = '01938f3e-0000-7000-8000-000000000001';
const B = '01938f3e-0000-7000-8000-000000000002';
const X = '01938f3e-0000-7000-8000-000000000003';
const L = '01938f3e-0000-7000-8000-000000000004';
const PATH = `/t/${T}/brands/${B}/local`;

function stubApi(overrides: Partial<Record<keyof LocalSearchClient, unknown>> = {}) {
  const ok = () => Promise.resolve(undefined);
  const stubs: Record<string, unknown> = {};
  const localSearch = new Proxy(stubs, {
    get: (target, name: string) => {
      target[name] ??= overrides[name as keyof LocalSearchClient] ?? vi.fn(ok);
      return target[name];
    },
  }) as unknown as LocalSearchClient;
  return { api: { localSearch } as unknown as ApiClient, localSearch };
}

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

const problem = (status: number, code: string) =>
  ApiProblem.from(new Response(null, { status }), { code, title: 't', status, requestId: 'req-1' });

const LISTING = { name: 'โซลาร์ลำปาง', placeId: 'ChIJ_fictional_123' };

describe('local search handlers', () => {
  it('builds the tab path', () => {
    expect(localPath(T, B)).toBe(PATH);
  });

  it('records and updates a listing', async () => {
    const { api, localSearch } = stubApi();
    expect(await recordLocation(api, T, B, form(LISTING))).toEqual({
      state: { status: 'success', message: 'บันทึกโปรไฟล์ "โซลาร์ลำปาง" แล้ว' },
      revalidate: PATH,
    });
    expect(localSearch.recordLocation).toHaveBeenCalledWith(T, B, {
      ...LISTING,
      categories: [],
      hours: [],
      verified: false,
      managerAccess: false,
    });
    expect(
      (await updateLocation(api, T, B, L, form({ ...LISTING, verified: 'on' }))).state.status,
    ).toBe('success');
    expect(localSearch.updateLocation).toHaveBeenCalledWith(
      T,
      B,
      L,
      expect.objectContaining({ verified: true }),
    );
  });

  it('records a rating on the chosen listing', async () => {
    const { api, localSearch } = stubApi();
    const outcome = await recordRating(
      api,
      T,
      B,
      form({ locationId: L, capturedOn: '2026-12-01', rating: '4.5', reviewCount: '10' }),
    );
    expect(outcome.state).toEqual({ status: 'success', message: 'บันทึกคะแนนรีวิวแล้ว' });
    expect(localSearch.recordRating).toHaveBeenCalledWith(T, B, L, {
      capturedOn: '2026-12-01',
      rating: 4.5,
      reviewCount: 10,
    });
  });

  it('says what an import brought in', async () => {
    const { api } = stubApi({
      importReviews: vi.fn(() =>
        Promise.resolve({ received: 5, imported: 4, duplicates: 1, escalated: 2, reviews: [] }),
      ),
    });
    const outcome = await importReviews(api, T, B, form({ locationId: L, csv: 'rating,date' }));
    expect(outcome.state).toEqual({
      status: 'success',
      message: 'นำเข้า 4 จาก 5 รีวิว (ซ้ำ 1) · รีวิว 1–3 ดาวส่งต่อทีมทันที 2 รายการ',
    });
  });

  it('shows the API refusal of an import in Thai', async () => {
    const { api } = stubApi({
      importReviews: vi.fn(() => Promise.reject(problem(400, 'VALIDATION_FAILED'))),
    });
    const outcome = await importReviews(api, T, B, form({ locationId: L, csv: 'x' }));
    expect(outcome.state.status).toBe('error');
  });

  it('resolves an escalation, drafts and rewrites a reply', async () => {
    const { api, localSearch } = stubApi();
    await resolveEscalation(api, T, B, X, form({ note: 'โทรคุยแล้ว' }));
    expect(localSearch.resolveEscalation).toHaveBeenCalledWith(T, B, X, 'โทรคุยแล้ว');
    await draftReply(api, T, B, X, form({ body: 'ขออภัยค่ะ ติดต่อเราทางไลน์ของร้านได้เลย' }));
    expect(localSearch.draftReply).toHaveBeenCalledWith(
      T,
      B,
      X,
      'ขออภัยค่ะ ติดต่อเราทางไลน์ของร้านได้เลย',
    );
    await updateReply(api, T, B, X, form({ body: 'ขอบคุณค่ะ' }));
    expect(localSearch.updateReply).toHaveBeenCalledWith(T, B, X, 'ขอบคุณค่ะ');
  });

  it.each([
    ['submitReply', 'ส่งคำตอบขออนุมัติแล้ว'],
    ['markReplyPosted', 'บันทึกว่าโพสต์คำตอบบน Google แล้ว'],
    ['submitRequest', 'ส่งคำขอรีวิวขออนุมัติแล้ว'],
    ['markRequestSent', 'บันทึกว่าส่งคำขอรีวิวแล้ว'],
  ] as const)('runs the one-button step %s', async (step, message) => {
    const { api, localSearch } = stubApi();
    expect(await itemStep(api, step, T, B, X)).toEqual({
      state: { status: 'success', message },
      revalidate: PATH,
    });
    expect(localSearch[step]).toHaveBeenCalledWith(T, B, X);
  });

  it('decides replies and requests through their own routes', async () => {
    const { api, localSearch } = stubApi();
    const approved = await decideItem(api, 'reply', T, B, X, form({ decision: 'approve' }));
    expect(approved.state).toMatchObject({
      status: 'success',
      message: expect.stringContaining('โพสต์') as string,
    });
    expect(localSearch.decideReply).toHaveBeenCalledWith(T, B, X, 'approve', undefined);
    const sent = await decideItem(api, 'request', T, B, X, form({ decision: 'approve' }));
    expect(sent.state).toMatchObject({ message: expect.stringContaining('ส่งข้อความ') as string });
    const rejected = await decideItem(
      api,
      'request',
      T,
      B,
      X,
      form({ decision: 'reject', note: 'ลูกค้าขอไม่รับข้อความ' }),
    );
    expect(rejected.state).toEqual({ status: 'success', message: 'บันทึกว่าไม่อนุมัติแล้ว' });
    expect(localSearch.decideRequest).toHaveBeenLastCalledWith(
      T,
      B,
      X,
      'reject',
      'ลูกค้าขอไม่รับข้อความ',
    );
  });

  it('creates and edits a review request', async () => {
    const { api, localSearch } = stubApi();
    await createRequest(
      api,
      T,
      B,
      form({ contactKind: 'external', contactRef: 'JOB-1', channel: 'line' }),
    );
    expect(localSearch.createRequest).toHaveBeenCalledWith(T, B, {
      contact: { kind: 'external', ref: 'JOB-1' },
      channel: 'line',
    });
    await updateRequest(api, T, B, X, form({ channel: 'sms', message: 'ขอบคุณค่ะ' }));
    expect(localSearch.updateRequest).toHaveBeenCalledWith(T, B, X, {
      channel: 'sms',
      message: 'ขอบคุณค่ะ',
    });
  });

  it('reports area pages sent and skipped', async () => {
    const { api } = stubApi({
      generateAreaPages: vi.fn(() =>
        Promise.resolve({
          created: [{ id: X }],
          skipped: [{ area: 'ลำพูน', reason: 'no_keyword' }],
        }),
      ),
    });
    expect((await generateAreaPages(api, T, B)).state).toEqual({
      status: 'success',
      message: 'ส่งไอเดียหน้าพื้นที่เข้าคอนเทนต์ 1 หน้า · ข้าม 1 พื้นที่',
    });
  });

  it('keeps the refusal when area pages cannot be planned', async () => {
    const { api } = stubApi({
      generateAreaPages: vi.fn(() => Promise.reject(problem(409, 'CONFLICT'))),
    });
    expect((await generateAreaPages(api, T, B)).state.status).toBe('error');
  });

  it('records and resolves a GEO fact check', async () => {
    const { api, localSearch } = stubApi();
    const base = {
      assistant: 'gemini',
      observedOn: '2026-12-01',
      question: 'ร้านเปิดกี่โมง',
      answerExcerpt: 'เปิด 7 โมง',
      topic: 'hours',
      profileFact: 'เปิด 8 โมง',
    };
    expect(
      (await recordFactCheck(api, T, B, form({ ...base, verdict: 'accurate' }))).state,
    ).toEqual({ status: 'success', message: 'บันทึกว่าคำตอบถูกต้องแล้ว' });
    expect(
      (
        await recordFactCheck(
          api,
          T,
          B,
          form({ ...base, verdict: 'outdated', proposedFix: 'แก้เว็บ', fixTarget: 'website' }),
        )
      ).state,
    ).toEqual({ status: 'success', message: 'บันทึกคำตอบที่ต้องแก้แล้ว' });
    await resolveFactCheck(api, T, B, X, form({ note: 'แก้เว็บแล้ว' }));
    expect(localSearch.resolveFactCheck).toHaveBeenCalledWith(T, B, X, 'แก้เว็บแล้ว');
  });

  it.each([
    ['recordLocation', (api: ApiClient) => recordLocation(api, T, B, form({}))],
    ['updateLocation', (api: ApiClient) => updateLocation(api, T, B, L, form({}))],
    ['recordRating', (api: ApiClient) => recordRating(api, T, B, form({}))],
    ['importReviews', (api: ApiClient) => importReviews(api, T, B, form({}))],
    [
      'resolveEscalation',
      (api: ApiClient) => resolveEscalation(api, T, B, X, form({ note: 'ก'.repeat(1_001) })),
    ],
    ['draftReply', (api: ApiClient) => draftReply(api, T, B, X, form({}))],
    ['updateReply', (api: ApiClient) => updateReply(api, T, B, X, form({}))],
    [
      'decideItem',
      (api: ApiClient) => decideItem(api, 'reply', T, B, X, form({ decision: 'reject' })),
    ],
    ['createRequest', (api: ApiClient) => createRequest(api, T, B, form({}))],
    ['updateRequest', (api: ApiClient) => updateRequest(api, T, B, X, form({}))],
    ['recordFactCheck', (api: ApiClient) => recordFactCheck(api, T, B, form({}))],
    [
      'resolveFactCheck',
      (api: ApiClient) => resolveFactCheck(api, T, B, X, form({ note: 'ก'.repeat(1_001) })),
    ],
  ])('%s refuses an invalid form before calling the API', async (_name, call) => {
    const { api } = stubApi();
    const outcome = await call(api);
    expect(outcome.state.status).toBe('error');
    expect(outcome.revalidate).toBe(PATH);
  });

  it('refuses a malformed id before calling the API', async () => {
    const { api, localSearch } = stubApi();
    const outcome = await itemStep(api, 'submitReply', T, B, '../x');
    expect(outcome).toEqual({
      state: { status: 'error', message: 'รหัสอ้างอิงไม่ถูกต้อง กรุณารีเฟรชหน้าแล้วลองใหม่' },
    });
    expect(localSearch.submitReply).not.toHaveBeenCalled();
  });
});
