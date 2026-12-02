import { describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../api/client';
import type { PipelineClient } from '../api/pipeline-client';
import { ApiProblem } from '../api/problem';
import {
  addContact,
  createAccount,
  createDeal,
  decideReview,
  markSent,
  moveDealStage,
  optOutContact,
  pipelinePath,
  recordProposalOutcome,
  reviewAccount,
  saveIcp,
  submitForApproval,
} from './pipeline-handlers';

const T = '01938f3e-0000-7000-8000-000000000001';
const B = '01938f3e-0000-7000-8000-000000000002';
const A = '01938f3e-0000-7000-8000-000000000003';
const C = '01938f3e-0000-7000-8000-000000000004';
const BASE = `/t/${T}/brands/${B}/pipeline`;

function stubApi(overrides: Partial<Record<keyof PipelineClient, unknown>> = {}) {
  const ok = () => Promise.resolve(undefined);
  const stubs: Record<string, unknown> = {};
  const pipeline = new Proxy(stubs, {
    get: (target, name: string) => {
      target[name] ??= overrides[name as keyof PipelineClient] ?? vi.fn(ok);
      return target[name];
    },
  }) as unknown as PipelineClient;
  return { api: { pipeline } as unknown as ApiClient, pipeline };
}

function form(fields: Record<string, string | readonly string[]>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) {
    if (typeof value === 'string') data.set(name, value);
    else for (const item of value) data.append(name, item);
  }
  return data;
}

const rejecting =
  (code: string, status = 409) =>
  () =>
    Promise.reject(new ApiProblem(status, code, 'req-1'));

describe('pipelinePath', () => {
  it('builds paths under the brand', () => {
    expect(pipelinePath(T, B)).toBe(BASE);
    expect(pipelinePath(T, B, '/icp')).toBe(`${BASE}/icp`);
  });
});

describe('saveIcp', () => {
  it('parses lines, checkboxes and probabilities', async () => {
    const { api, pipeline } = stubApi();
    const outcome = await saveIcp(
      api,
      T,
      B,
      form({
        industries: 'Technology\nBanking, Insurance\n\n',
        sizeBands: ['201_500', '1001_5000'],
        regions: 'Bangkok',
        roles: '',
        notes: '  มีโปรแกรม wellbeing ',
        probability_lead: '5',
        probability_contacted: '15',
        probability_proposal_sent: '40',
        probability_negotiating: '70',
      }),
    );
    expect(pipeline.saveSettings).toHaveBeenCalledWith(T, B, {
      industries: ['Technology', 'Banking', 'Insurance'],
      sizeBands: ['201_500', '1001_5000'],
      regions: ['Bangkok'],
      roles: [],
      notes: 'มีโปรแกรม wellbeing',
      stageProbabilities: { lead: 5, contacted: 15, proposal_sent: 40, negotiating: 70 },
    });
    expect(outcome).toEqual({
      state: { status: 'success', message: 'บันทึก ICP และโอกาสปิดการขายแล้ว' },
      revalidate: BASE,
    });
  });

  it('refuses probabilities that fall from one stage to the next', async () => {
    const { api, pipeline } = stubApi();
    const outcome = await saveIcp(
      api,
      T,
      B,
      form({
        probability_lead: '50',
        probability_contacted: '20',
        probability_proposal_sent: '60',
        probability_negotiating: '70',
      }),
    );
    expect(outcome.state).toMatchObject({
      status: 'error',
      fieldErrors: { stageProbabilities: 'โอกาสปิดการขายต้องไม่ลดลงเมื่อดีลขยับไปขั้นถัดไป' },
    });
    expect(pipeline.saveSettings).not.toHaveBeenCalled();
  });
});

describe('accounts and contacts', () => {
  it('creates an account with only the fields given', async () => {
    const { api, pipeline } = stubApi();
    const outcome = await createAccount(
      api,
      T,
      B,
      form({ name: ' Siam Tech ', website: '', sizeBand: '201_500', source: 'public_website' }),
    );
    expect(pipeline.createAccount).toHaveBeenCalledWith(T, B, {
      name: 'Siam Tech',
      source: 'public_website',
      sizeBand: '201_500',
    });
    expect(outcome).toMatchObject({ revalidate: `${BASE}/accounts` });
  });

  it('passes every optional account field when given', async () => {
    const { api, pipeline } = stubApi();
    await createAccount(
      api,
      T,
      B,
      form({
        name: 'A',
        website: 'https://a.example',
        industry: 'Tech',
        region: 'Bangkok',
        source: 'other',
        sourceNote: 'งาน HR Summit',
      }),
    );
    expect(pipeline.createAccount).toHaveBeenCalledWith(T, B, {
      name: 'A',
      source: 'other',
      website: 'https://a.example',
      industry: 'Tech',
      region: 'Bangkok',
      sourceNote: 'งาน HR Summit',
    });
  });

  it.each([
    [{ name: 'A', source: 'scraped' }, 'source'],
    [{ name: 'A', source: 'other' }, 'sourceNote'],
    [{ name: 'A', source: 'referral', website: 'http://a.example' }, 'website'],
  ])('refuses %o on its field', async (fields, field) => {
    const { api, pipeline } = stubApi();
    const outcome = await createAccount(api, T, B, form(fields));
    expect(outcome.state).toMatchObject({
      status: 'error',
      fieldErrors: { [field]: expect.any(String) as string },
    });
    expect(pipeline.createAccount).not.toHaveBeenCalled();
  });

  it('says a duplicate account already exists', async () => {
    const { api } = stubApi({ createAccount: rejecting('CONFLICT') });
    const outcome = await createAccount(api, T, B, form({ name: 'A', source: 'referral' }));
    expect(outcome.state).toEqual({ status: 'error', message: 'มีองค์กรชื่อนี้อยู่แล้ว' });
  });

  it('records status and fit together, or clears them together', async () => {
    const { api, pipeline } = stubApi();
    await reviewAccount(
      api,
      T,
      B,
      A,
      form({ status: 'engaged', fitScore: '80', fitReason: 'ใหญ่' }),
    );
    await reviewAccount(api, T, B, A, form({ status: 'prospect', fitScore: '', fitReason: '' }));
    expect(pipeline.updateAccount).toHaveBeenNthCalledWith(1, T, B, A, {
      status: 'engaged',
      fit: { score: 80, reason: 'ใหญ่' },
    });
    expect(pipeline.updateAccount).toHaveBeenNthCalledWith(2, T, B, A, {
      status: 'prospect',
      fit: { score: null, reason: null },
    });
    const half = await reviewAccount(
      api,
      T,
      B,
      A,
      form({ status: 'engaged', fitScore: '80', fitReason: '' }),
    );
    expect(half.state).toMatchObject({ fieldErrors: { fitReason: expect.any(String) as string } });
    const wrong = await reviewAccount(
      api,
      T,
      B,
      A,
      form({ status: 'engaged', fitScore: '101', fitReason: 'x' }),
    );
    expect(wrong.state).toMatchObject({
      fieldErrors: { fitScore: 'คะแนนความเหมาะสมเป็นจำนวนเต็ม 0–100' },
    });
  });

  it('adds a contact without blank fields and refuses a duplicate email clearly', async () => {
    const { api, pipeline } = stubApi();
    const outcome = await addContact(
      api,
      T,
      B,
      A,
      form({ fullName: 'คุณสมหญิง', role: 'HR', email: 'a@b.example', phone: '', source: 'event' }),
    );
    expect(pipeline.addContact).toHaveBeenCalledWith(T, B, A, {
      fullName: 'คุณสมหญิง',
      source: 'event',
      role: 'HR',
      email: 'a@b.example',
    });
    expect(outcome).toMatchObject({ revalidate: `${BASE}/accounts/${A}` });
    await addContact(
      api,
      T,
      B,
      A,
      form({ fullName: 'B', phone: '+66 2 123 4567', source: 'other', sourceNote: 'งาน' }),
    );
    expect(pipeline.addContact).toHaveBeenLastCalledWith(T, B, A, {
      fullName: 'B',
      source: 'other',
      phone: '+66 2 123 4567',
      sourceNote: 'งาน',
    });
    const { api: dup } = stubApi({ addContact: rejecting('CONFLICT') });
    expect(
      (await addContact(dup, T, B, A, form({ fullName: 'A', source: 'event' }))).state,
    ).toEqual({ status: 'error', message: 'มีผู้ติดต่ออีเมลนี้ในองค์กรนี้อยู่แล้ว' });
    const invalid = await addContact(
      api,
      T,
      B,
      A,
      form({ fullName: 'A', email: 'nope', source: 'event' }),
    );
    expect(invalid.state).toMatchObject({ fieldErrors: { email: 'อีเมลไม่ถูกรูปแบบ' } });
  });

  it('records an opt-out and refreshes the account', async () => {
    const { api, pipeline } = stubApi();
    const outcome = await optOutContact(api, T, B, A, C);
    expect(pipeline.optOutContact).toHaveBeenCalledWith(T, B, C);
    expect(outcome).toMatchObject({
      state: { status: 'success' },
      revalidate: `${BASE}/accounts/${A}`,
    });
  });
});

describe('deals', () => {
  it('opens a deal with the value in satang', async () => {
    const { api, pipeline } = stubApi();
    await createDeal(
      api,
      T,
      B,
      A,
      form({
        title: 'Workshop',
        value: '45,000.50',
        offerText: 'Sound bath',
        expectedCloseDate: '2027-01-31',
      }),
    );
    expect(pipeline.createDeal).toHaveBeenCalledWith(T, B, {
      accountId: A,
      title: 'Workshop',
      valueMinor: 4_500_050,
      offerText: 'Sound bath',
      expectedCloseDate: '2027-01-31',
    });
    await createDeal(api, T, B, A, form({ title: 'Small', value: '100' }));
    expect(pipeline.createDeal).toHaveBeenLastCalledWith(T, B, {
      accountId: A,
      title: 'Small',
      valueMinor: 10_000,
    });
    const bad = await createDeal(api, T, B, A, form({ title: 'x', value: '1.234' }));
    expect(bad.state).toMatchObject({ fieldErrors: { value: expect.any(String) as string } });
  });

  it('moves a stage, needs a reason to lose and explains a refused move', async () => {
    const { api, pipeline } = stubApi();
    await moveDealStage(
      api,
      T,
      B,
      A,
      form({ stage: 'contacted', lostReason: 'timing', lostNote: 'x' }),
    );
    expect(pipeline.moveDealStage).toHaveBeenCalledWith(T, B, A, { stage: 'contacted' });
    await moveDealStage(
      api,
      T,
      B,
      A,
      form({ stage: 'lost', lostReason: 'timing', lostNote: 'ปีหน้า' }),
    );
    expect(pipeline.moveDealStage).toHaveBeenLastCalledWith(T, B, A, {
      stage: 'lost',
      lostReason: 'timing',
      lostNote: 'ปีหน้า',
    });
    const noReason = await moveDealStage(api, T, B, A, form({ stage: 'lost', lostReason: '' }));
    expect(noReason.state).toMatchObject({ fieldErrors: { lostReason: 'ดีลที่ไม่สำเร็จต้องระบุเหตุผล' } });
    const { api: refusing } = stubApi({ moveDealStage: rejecting('CONFLICT') });
    const refused = await moveDealStage(refusing, T, B, A, form({ stage: 'won' }));
    expect(refused.state).toMatchObject({
      status: 'error',
      message: expect.stringContaining('ส่งข้อเสนอก่อน') as string,
    });
  });
});

describe('approval steps', () => {
  it.each(['outreach', 'proposals'] as const)(
    'submits, decides and marks %s sent',
    async (kind) => {
      const { api, pipeline } = stubApi();
      const submitted = await submitForApproval(api, kind, T, B, C);
      const decided = await decideReview(
        api,
        kind,
        T,
        B,
        C,
        form({ decision: 'approve', note: ' ok ' }),
      );
      const rejected = await decideReview(
        api,
        kind,
        T,
        B,
        C,
        form({ decision: 'reject', note: '' }),
      );
      const sent = await markSent(api, kind, T, B, C);
      const methods =
        kind === 'outreach'
          ? (['submitOutreach', 'decideOutreach', 'markOutreachSent'] as const)
          : (['submitProposal', 'decideProposal', 'markProposalSent'] as const);
      expect(pipeline[methods[0]]).toHaveBeenCalledWith(T, B, C);
      expect(pipeline[methods[1]]).toHaveBeenNthCalledWith(1, T, B, C, {
        decision: 'approve',
        note: 'ok',
      });
      expect(pipeline[methods[1]]).toHaveBeenNthCalledWith(2, T, B, C, { decision: 'reject' });
      expect(pipeline[methods[2]]).toHaveBeenCalledWith(T, B, C);
      for (const outcome of [submitted, decided, rejected, sent]) {
        expect(outcome).toMatchObject({
          state: { status: 'success' },
          revalidate: `${BASE}/${kind}/${C}`,
        });
      }
      expect(rejected.state).toEqual({ status: 'success', message: 'ไม่อนุมัติแล้ว' });
    },
  );

  it('explains a conflict in the words of the step', async () => {
    const { api } = stubApi({ decideOutreach: rejecting('CONFLICT') });
    const outcome = await decideReview(api, 'outreach', T, B, C, form({ decision: 'approve' }));
    expect(outcome.state).toMatchObject({
      message: expect.stringContaining('ขอเลิกรับการติดต่อ') as string,
    });
    const { api: proposals } = stubApi({ markProposalSent: rejecting('CONFLICT') });
    const late = await markSent(proposals, 'proposals', T, B, C);
    expect(late.state).toMatchObject({ message: expect.stringContaining('หมดอายุ') as string });
  });

  it('shows other refusals and an unreachable API in Thai', async () => {
    const { api } = stubApi({ submitOutreach: rejecting('FORBIDDEN', 403) });
    expect((await submitForApproval(api, 'outreach', T, B, C)).state).toEqual({
      status: 'error',
      message: 'คุณไม่มีสิทธิ์ทำรายการนี้ (รหัสอ้างอิง req-1)',
    });
    const { api: down } = stubApi({
      submitOutreach: () => Promise.reject(new Error('ECONNREFUSED')),
    });
    expect((await submitForApproval(down, 'outreach', T, B, C)).state).toEqual({
      status: 'error',
      message: 'ไม่สามารถติดต่อระบบได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง',
    });
  });

  it('refuses an invalid decision', async () => {
    const { api, pipeline } = stubApi();
    const outcome = await decideReview(api, 'proposals', T, B, C, form({ decision: 'maybe' }));
    expect(outcome.state.status).toBe('error');
    expect(pipeline.decideProposal).not.toHaveBeenCalled();
  });

  it('records the client’s answer to a proposal', async () => {
    const { api, pipeline } = stubApi();
    const accepted = await recordProposalOutcome(api, T, B, C, form({ outcome: 'accepted' }));
    const declined = await recordProposalOutcome(api, T, B, C, form({ outcome: 'declined' }));
    expect(pipeline.recordProposalOutcome).toHaveBeenCalledWith(T, B, C, 'accepted');
    expect(accepted.state).toEqual({ status: 'success', message: 'บันทึกว่าลูกค้าตอบรับแล้ว' });
    expect(declined.state).toEqual({ status: 'success', message: 'บันทึกว่าลูกค้าปฏิเสธแล้ว' });
    const invalid = await recordProposalOutcome(api, T, B, C, form({ outcome: 'ghosted' }));
    expect(invalid.state.status).toBe('error');
  });
});

describe('tampered references', () => {
  const calls: [string, (api: ApiClient) => Promise<{ state: { status: string } }>][] = [
    ['saveIcp', (api) => saveIcp(api, 'x', B, form({}))],
    ['createAccount', (api) => createAccount(api, T, 'x', form({}))],
    ['reviewAccount', (api) => reviewAccount(api, T, B, 'x', form({}))],
    ['addContact', (api) => addContact(api, T, B, 'x', form({}))],
    ['optOutContact', (api) => optOutContact(api, T, B, A, 'x')],
    ['createDeal', (api) => createDeal(api, T, B, 42, form({}))],
    ['moveDealStage', (api) => moveDealStage(api, T, B, undefined, form({}))],
    ['submitForApproval', (api) => submitForApproval(api, 'outreach', T, B, 'x')],
    ['decideReview', (api) => decideReview(api, 'outreach', T, B, 'x', form({}))],
    ['markSent', (api) => markSent(api, 'proposals', T, B, 'x')],
    ['recordProposalOutcome', (api) => recordProposalOutcome(api, T, B, 'x', form({}))],
  ];

  it.each(calls)('%s refuses a malformed id without calling the API', async (_name, call) => {
    const { api, pipeline } = stubApi();
    const outcome = await call(api);
    expect(outcome.state).toEqual({
      status: 'error',
      message: 'รหัสอ้างอิงไม่ถูกต้อง กรุณารีเฟรชหน้าแล้วลองใหม่',
    });
    expect(Object.keys(pipeline)).toEqual([]);
  });
});
