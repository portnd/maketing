import { describe, expect, it } from 'vitest';
import { createApiClient } from './client';
import { ApiProblem } from './problem';

const T = '01938f3e-0000-7000-8000-000000000001';
const B = '01938f3e-0000-7000-8000-000000000002';
const X = '01938f3e-0000-7000-8000-000000000003';
const P = `/v1/tenants/${T}/brands/${B}/pipeline`;

interface Recorded {
  method: string;
  url: URL;
  body: unknown;
}

function fakeApi(respond: (request: Recorded) => Response = () => Response.json({ items: [] })) {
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
  return { api: api.pipeline, calls };
}

type Pipeline = ReturnType<typeof fakeApi>['api'];

const where = (call: Recorded | undefined) =>
  `${call?.method ?? ''} ${call?.url.pathname ?? ''}${call?.url.search ?? ''}`;

describe('pipeline client', () => {
  it.each<[string, (api: Pipeline) => Promise<unknown>, string]>([
    ['listAccounts', (api) => api.listAccounts(T, B), `GET ${P}/accounts?limit=100`],
    [
      'listAccounts by status',
      (api) => api.listAccounts(T, B, { status: 'engaged' }),
      `GET ${P}/accounts?limit=100&status=engaged`,
    ],
    ['listContacts', (api) => api.listContacts(T, B, X), `GET ${P}/accounts/${X}/contacts`],
    [
      'listDeals by account',
      (api) => api.listDeals(T, B, { accountId: X }),
      `GET ${P}/deals?limit=100&accountId=${X}`,
    ],
    ['listDeals', (api) => api.listDeals(T, B), `GET ${P}/deals?limit=100`],
    [
      'listOutreach pending',
      (api) => api.listOutreach(T, B, { status: 'pending_approval' }),
      `GET ${P}/outreach?limit=100&status=pending_approval`,
    ],
    ['listOutreach', (api) => api.listOutreach(T, B), `GET ${P}/outreach?limit=100`],
    [
      'listProposals for a deal',
      (api) => api.listProposals(T, B, { dealId: X }),
      `GET ${P}/proposals?limit=100&dealId=${X}`,
    ],
    ['listProposals', (api) => api.listProposals(T, B), `GET ${P}/proposals?limit=100`],
  ])('%s reads the first page', async (_name, call, expected) => {
    const { api, calls } = fakeApi();
    expect(await call(api)).toEqual([]);
    expect(where(calls[0])).toBe(expected);
  });

  it.each<[string, (api: Pipeline) => Promise<unknown>, string, unknown]>([
    ['getSettings', (api) => api.getSettings(T, B), `GET ${P}/icp`, undefined],
    [
      'saveSettings',
      (api) =>
        api.saveSettings(T, B, { industries: ['Tech'], sizeBands: [], regions: [], roles: [] }),
      `PUT ${P}/icp`,
      { industries: ['Tech'], sizeBands: [], regions: [], roles: [] },
    ],
    [
      'createAccount',
      (api) => api.createAccount(T, B, { name: 'A', source: 'referral' }),
      `POST ${P}/accounts`,
      { name: 'A', source: 'referral' },
    ],
    ['getAccount', (api) => api.getAccount(T, B, X), `GET ${P}/accounts/${X}`, undefined],
    [
      'updateAccount',
      (api) => api.updateAccount(T, B, X, { status: 'engaged' }),
      `PATCH ${P}/accounts/${X}`,
      { status: 'engaged' },
    ],
    [
      'addContact',
      (api) => api.addContact(T, B, X, { fullName: 'C', source: 'event' }),
      `POST ${P}/accounts/${X}/contacts`,
      { fullName: 'C', source: 'event' },
    ],
    [
      'optOutContact',
      (api) => api.optOutContact(T, B, X),
      `POST ${P}/contacts/${X}/opt-out`,
      undefined,
    ],
    [
      'createDeal',
      (api) => api.createDeal(T, B, { accountId: X, title: 'D', valueMinor: 100 }),
      `POST ${P}/deals`,
      { accountId: X, title: 'D', valueMinor: 100 },
    ],
    ['getDeal', (api) => api.getDeal(T, B, X), `GET ${P}/deals/${X}`, undefined],
    [
      'moveDealStage',
      (api) => api.moveDealStage(T, B, X, { stage: 'contacted' }),
      `POST ${P}/deals/${X}/stage`,
      { stage: 'contacted' },
    ],
    ['forecast', (api) => api.forecast(T, B), `GET ${P}/forecast`, undefined],
    ['getOutreach', (api) => api.getOutreach(T, B, X), `GET ${P}/outreach/${X}`, undefined],
    [
      'submitOutreach',
      (api) => api.submitOutreach(T, B, X),
      `POST ${P}/outreach/${X}/submission`,
      undefined,
    ],
    [
      'decideOutreach',
      (api) => api.decideOutreach(T, B, X, { decision: 'approve' }),
      `POST ${P}/outreach/${X}/decision`,
      { decision: 'approve' },
    ],
    [
      'markOutreachSent',
      (api) => api.markOutreachSent(T, B, X),
      `POST ${P}/outreach/${X}/sent`,
      undefined,
    ],
    ['getProposal', (api) => api.getProposal(T, B, X), `GET ${P}/proposals/${X}`, undefined],
    [
      'submitProposal',
      (api) => api.submitProposal(T, B, X),
      `POST ${P}/proposals/${X}/submission`,
      undefined,
    ],
    [
      'decideProposal',
      (api) => api.decideProposal(T, B, X, { decision: 'reject', note: 'n' }),
      `POST ${P}/proposals/${X}/decision`,
      { decision: 'reject', note: 'n' },
    ],
    [
      'markProposalSent',
      (api) => api.markProposalSent(T, B, X),
      `POST ${P}/proposals/${X}/sent`,
      undefined,
    ],
    [
      'recordProposalOutcome',
      (api) => api.recordProposalOutcome(T, B, X, 'accepted'),
      `POST ${P}/proposals/${X}/outcome`,
      { outcome: 'accepted' },
    ],
  ])('%s calls its route', async (_name, call, expected, body) => {
    const { api, calls } = fakeApi(() => Response.json({ id: X }));
    expect(await call(api)).toEqual({ id: X });
    expect(where(calls[0])).toBe(expected);
    expect(calls[0]?.body).toEqual(body);
  });

  it('turns a refusal into an ApiProblem', async () => {
    const { api } = fakeApi(() =>
      Response.json({ status: 409, code: 'CONFLICT', requestId: 'req-1' }, { status: 409 }),
    );
    await expect(api.optOutContact(T, B, X)).rejects.toEqual(
      new ApiProblem(409, 'CONFLICT', 'req-1'),
    );
  });
});
