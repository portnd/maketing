import { describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../api/client';
import type { MediaClient } from '../api/media-client';
import { ApiProblem } from '../api/problem';
import {
  decideBudgetProposal,
  markProposalApplied,
  mediaPath,
  RESUMED_MESSAGE,
  setKillSwitch,
  STOPPED_MESSAGE,
  updateGuardrails,
} from './media-handlers';

const T = '01938f3e-0000-7000-8000-000000000001';
const B = '01938f3e-0000-7000-8000-000000000002';
const P = '01938f3e-0000-7000-8000-000000000003';
const BASE = `/t/${T}/brands/${B}/media`;

function stubApi(overrides: Partial<Record<keyof MediaClient, unknown>> = {}) {
  const ok = () => Promise.resolve(undefined);
  const stubs: Record<string, unknown> = {};
  const media = new Proxy(stubs, {
    get: (target, name: string) => {
      target[name] ??= overrides[name as keyof MediaClient] ?? vi.fn(ok);
      return target[name];
    },
  }) as unknown as MediaClient;
  return { api: { media } as unknown as ApiClient, media };
}

function form(fields: Record<string, string | readonly string[]>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) {
    if (typeof value === 'string') data.set(name, value);
    else for (const item of value) data.append(name, item);
  }
  return data;
}

describe('media handlers', () => {
  it('builds the page path', () => {
    expect(mediaPath(T, B)).toBe(BASE);
    expect(mediaPath(T, B, `/proposals/${P}`)).toBe(`${BASE}/proposals/${P}`);
  });

  it('saves the guardrails in minor units and basis points', async () => {
    const { api, media } = stubApi();
    const outcome = await updateGuardrails(
      api,
      T,
      B,
      form({
        maxChangePercent: '25',
        proposalValidityDays: '5',
        capCurrency: ['THB'],
        capDaily: ['3000'],
        capMonthly: ['90000'],
        campaignId: ['120000000001'],
      }),
    );
    expect(outcome).toEqual({
      state: { status: 'success', message: 'บันทึกขอบเขตการใช้งบแล้ว' },
      revalidate: BASE,
    });
    expect(media.updateGuardrails).toHaveBeenCalledWith(T, B, {
      maxChangeBp: 2_500,
      proposalValidityDays: 5,
      spendCaps: [{ currency: 'THB', dailyCapMinor: 300_000, monthlyCapMinor: 9_000_000 }],
      allowedCampaignIds: ['120000000001'],
    });
  });

  it('shows field errors without calling the API', async () => {
    const { api, media } = stubApi();
    const outcome = await updateGuardrails(api, T, B, form({ maxChangePercent: '0' }));
    expect(outcome.state).toMatchObject({
      status: 'error',
      fieldErrors: { maxChangeBp: expect.any(String) as string },
    });
    expect(media.updateGuardrails).not.toHaveBeenCalled();
  });

  it('records a stop and says plainly that Ads Manager still needs pausing', async () => {
    const { api, media } = stubApi();
    const outcome = await setKillSwitch(
      api,
      T,
      B,
      form({ state: 'stopped', reason: 'overspend', confirm: 'yes' }),
    );
    expect(outcome).toEqual({
      state: { status: 'success', message: STOPPED_MESSAGE },
      revalidate: BASE,
    });
    expect(STOPPED_MESSAGE).toContain('Ads Manager');
    expect(media.setKillSwitch).toHaveBeenCalledWith(T, B, {
      state: 'stopped',
      reason: 'overspend',
    });
  });

  it('resumes, refreshing the page the caller names', async () => {
    const { api } = stubApi();
    const outcome = await setKillSwitch(
      api,
      T,
      B,
      form({ state: 'active', reason: 'issue_resolved', confirm: 'yes' }),
      (tenantId, brandId) => `/portal/t/${tenantId}/brands/${brandId}`,
    );
    expect(outcome).toEqual({
      state: { status: 'success', message: RESUMED_MESSAGE },
      revalidate: `/portal/t/${T}/brands/${B}`,
    });
  });

  it('refuses an unconfirmed stop and shows the API refusal in Thai', async () => {
    const { api, media } = stubApi({
      setKillSwitch: vi.fn(() => Promise.reject(new ApiProblem(409, 'CONFLICT', 'req-1'))),
    });
    expect(
      (await setKillSwitch(api, T, B, form({ state: 'stopped', reason: 'overspend' }))).state,
    ).toMatchObject({ status: 'error', fieldErrors: { confirm: expect.any(String) as string } });
    expect(media.setKillSwitch).not.toHaveBeenCalled();
    expect(
      (await setKillSwitch(api, T, B, form({ state: 'stopped', reason: 'other', confirm: 'yes' })))
        .state,
    ).toMatchObject({ status: 'error' });
  });

  it('approves, and rejects with a reason', async () => {
    const { api, media } = stubApi();
    const approved = await decideBudgetProposal(api, T, B, P, form({ decision: 'approve' }));
    expect(approved).toEqual({
      state: {
        status: 'success',
        message: 'อนุมัติแล้ว ปรับงบใน Ads Manager แล้วกลับมาบันทึกว่าปรับแล้ว',
      },
      revalidate: `${BASE}/proposals/${P}`,
    });
    const rejected = await decideBudgetProposal(
      api,
      T,
      B,
      P,
      form({ decision: 'reject', note: 'รอดูอีกสัปดาห์' }),
    );
    expect(rejected.state).toEqual({ status: 'success', message: 'บันทึกว่าไม่อนุมัติแล้ว' });
    expect(media.decideProposal).toHaveBeenNthCalledWith(1, T, B, P, 'approve', undefined);
    expect(media.decideProposal).toHaveBeenNthCalledWith(2, T, B, P, 'reject', 'รอดูอีกสัปดาห์');
  });

  it('marks a proposal applied with the note', async () => {
    const { api, media } = stubApi();
    const outcome = await markProposalApplied(api, T, B, P, form({ note: 'ปรับ 2 แคมเปญแล้ว' }));
    expect(outcome).toEqual({
      state: { status: 'success', message: 'บันทึกว่าปรับงบใน Ads Manager แล้ว' },
      revalidate: `${BASE}/proposals/${P}`,
    });
    expect(media.markApplied).toHaveBeenCalledWith(T, B, P, 'ปรับ 2 แคมเปญแล้ว');
    expect((await markProposalApplied(api, T, B, P, form({}))).state).toMatchObject({
      status: 'error',
    });
  });

  it.each([
    ['updateGuardrails', (api: ApiClient) => updateGuardrails(api, 'x', B, form({}))],
    ['setKillSwitch', (api: ApiClient) => setKillSwitch(api, T, '../x', form({}))],
    ['decideBudgetProposal', (api: ApiClient) => decideBudgetProposal(api, T, B, '1', form({}))],
    ['markProposalApplied', (api: ApiClient) => markProposalApplied(api, T, B, 'p', form({}))],
  ])('refuses bad references before calling the API: %s', async (_name, call) => {
    const { api, media } = stubApi();
    expect((await call(api)).state).toMatchObject({ status: 'error' });
    expect(media.updateGuardrails).not.toHaveBeenCalled();
    expect(media.setKillSwitch).not.toHaveBeenCalled();
    expect(media.decideProposal).not.toHaveBeenCalled();
    expect(media.markApplied).not.toHaveBeenCalled();
  });
});
