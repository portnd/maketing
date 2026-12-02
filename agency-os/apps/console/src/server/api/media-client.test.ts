import { describe, expect, it } from 'vitest';
import { createApiClient } from './client';
import { ApiProblem } from './problem';

const T = '01938f3e-0000-7000-8000-000000000001';
const B = '01938f3e-0000-7000-8000-000000000002';
const P = '01938f3e-0000-7000-8000-000000000003';
const M = `/v1/tenants/${T}/brands/${B}/media`;

interface Recorded {
  method: string;
  url: URL;
  body: unknown;
}

function fakeApi(respond: (request: Recorded) => Response = () => Response.json({ id: P })) {
  const calls: Recorded[] = [];
  const api = createApiClient({
    baseUrl: new URL('http://api.internal:8080/'),
    accessToken: 'token-123',
    fetch: async (request: Request) => {
      const text = await request.text();
      const recorded = {
        method: request.method,
        url: new URL(request.url),
        body: text === '' ? undefined : (JSON.parse(text) as unknown),
      };
      calls.push(recorded);
      return respond(recorded);
    },
  });
  return { api: api.media, calls };
}

type Media = ReturnType<typeof fakeApi>['api'];

const where = (call: Recorded | undefined) =>
  `${call?.method ?? ''} ${call?.url.pathname ?? ''}${call?.url.search ?? ''}`;

const SETTINGS = {
  maxChangeBp: 3_000,
  proposalValidityDays: 7,
  spendCaps: [{ currency: 'THB', dailyCapMinor: 500_000, monthlyCapMinor: 15_000_000 }],
  allowedCampaignIds: ['120000000001'],
};

describe('media client', () => {
  it.each<[string, (api: Media) => Promise<unknown>, string, unknown]>([
    ['getGuardrails', (api) => api.getGuardrails(T, B), `GET ${M}/guardrails`, undefined],
    [
      'updateGuardrails',
      (api) => api.updateGuardrails(T, B, SETTINGS),
      `PUT ${M}/guardrails`,
      SETTINGS,
    ],
    [
      'stop the kill switch',
      (api) => api.setKillSwitch(T, B, { state: 'stopped', reason: 'overspend' }),
      `PUT ${M}/kill-switch`,
      { state: 'stopped', reason: 'overspend' },
    ],
    [
      'performance over 28 days',
      (api) => api.performance(T, B, 28),
      `GET ${M}/performance?window=28`,
      undefined,
    ],
    ['getProposal', (api) => api.getProposal(T, B, P), `GET ${M}/proposals/${P}`, undefined],
    [
      'approve without a note',
      (api) => api.decideProposal(T, B, P, 'approve'),
      `POST ${M}/proposals/${P}/approve`,
      {},
    ],
    [
      'reject with a note',
      (api) => api.decideProposal(T, B, P, 'reject', 'CPL ยังสูง'),
      `POST ${M}/proposals/${P}/reject`,
      { note: 'CPL ยังสูง' },
    ],
    [
      'markApplied',
      (api) => api.markApplied(T, B, P, 'ปรับใน Ads Manager แล้ว'),
      `POST ${M}/proposals/${P}/mark-applied`,
      { note: 'ปรับใน Ads Manager แล้ว' },
    ],
  ])('%s calls the API with the body', async (_name, call, expected, body) => {
    const { api, calls } = fakeApi();
    expect(await call(api)).toEqual({ id: P });
    expect(where(calls[0])).toBe(expected);
    expect(calls[0]?.body).toEqual(body);
  });

  it('reads the first page of proposals with the kill switch', async () => {
    const killSwitch = { state: 'active' };
    const { api, calls } = fakeApi(() => Response.json({ items: [], killSwitch }));
    expect(await api.listProposals(T, B)).toEqual({ items: [], killSwitch });
    expect(where(calls[0])).toBe(`GET ${M}/proposals?limit=100`);
  });

  it('turns a refusal into an ApiProblem', async () => {
    const { api } = fakeApi(() =>
      Response.json(
        { code: 'CONFLICT', title: 'conflict', status: 409, requestId: 'req-1' },
        { status: 409, headers: { 'content-type': 'application/problem+json' } },
      ),
    );
    await expect(api.decideProposal(T, B, P, 'approve')).rejects.toBeInstanceOf(ApiProblem);
  });
});
