/** The HTTP port over the pipeline service: ids normalised, commands scoped, DTOs out. */
import { ok, type TenantId, type UserId } from '@agency-os/kernel';
import type {
  Account,
  BrandId,
  Contact,
  Deal,
  OutreachDraft,
  PipelineService,
  Proposal,
} from '@agency-os/pipeline';
import { describe, expect, it } from 'vitest';
import type { PipelinePort } from '../ports.js';
import { createPipelineAdapter } from './pipeline.js';

const T = new Date('2026-12-02T03:00:00.000Z');
const SCOPE = {
  tenantId: '00000000-0000-7000-8000-00000000000a' as TenantId,
  userId: '00000000-0000-7000-8000-0000000000a1' as UserId,
};
const BRAND = '00000000-0000-7000-8000-0000000000B1';
const ID = '00000000-0000-7000-8000-0000000000C1';
const brandId = BRAND.toLowerCase() as BrandId;
const id = ID.toLowerCase();

const account: Account = {
  id: id as never,
  brandId,
  name: 'A',
  website: null,
  industry: null,
  sizeBand: null,
  region: null,
  fitScore: null,
  fitReason: null,
  status: 'prospect',
  source: 'referral',
  sourceNote: null,
  createdAt: T,
  updatedAt: T,
};
const contact: Contact = {
  id: id as never,
  brandId,
  accountId: id as never,
  fullName: 'C',
  role: null,
  email: null,
  phone: null,
  source: 'referral',
  sourceNote: null,
  optedOut: false,
  optedOutAt: null,
  createdAt: T,
  updatedAt: T,
};
const deal: Deal = {
  id: id as never,
  brandId,
  accountId: id as never,
  title: 'D',
  offerText: null,
  offerName: null,
  valueMinor: 100,
  currency: 'THB',
  stage: 'lead',
  expectedCloseDate: null,
  lostReason: null,
  lostNote: null,
  stageChangedAt: T,
  createdAt: T,
  updatedAt: T,
};
const review = {
  approvalId: null,
  decidedBy: null,
  decidedAt: null,
  decisionNote: null,
  sentBy: null,
  sentAt: null,
  createdBy: { type: 'user' as const, id: SCOPE.userId },
  createdAt: T,
  updatedAt: T,
};
const draft: OutreachDraft = {
  id: id as never,
  brandId,
  accountId: id as never,
  contactId: id as never,
  dealId: null,
  channel: 'linkedin',
  subject: null,
  body: 'B',
  status: 'draft',
  ...review,
};
const proposal: Proposal = {
  id: id as never,
  brandId,
  dealId: id as never,
  title: 'P',
  currency: 'THB',
  lines: [],
  subtotalMinor: 0,
  discountMinor: 0,
  vatRateBp: 700,
  vatMinor: 0,
  totalMinor: 0,
  validUntil: '2026-12-31',
  bodyMarkdown: 'B',
  status: 'draft',
  outcomeAt: null,
  ...review,
};
const settings = {
  icp: { industries: ['Tech'], sizeBands: [], regions: [], roles: [], notes: null },
  stageProbabilities: { lead: 10, contacted: 20, proposal_sent: 50, negotiating: 70 },
};

/** What each service method answers, by the kind of record its name mentions. */
function answerFor(method: string): unknown {
  if (method === 'forecast') {
    return {
      asOf: '2026-12-02',
      currencies: [
        {
          currency: 'THB',
          months: [{ month: '2027-01', weightedMinor: 1, openMinor: 2, dealCount: 1 }],
          unscheduled: { weightedMinor: 0, openMinor: 0, dealCount: 0 },
          weightedTotalMinor: 1,
          openTotalMinor: 2,
          wonToDateMinor: 0,
          wonCount: 0,
        },
      ],
    };
  }
  if (method === 'getSettings') return { ...settings, configured: true };
  if (method === 'saveSettings') return settings;
  if (method === 'listContacts') return [contact];
  const record = method.includes('Account')
    ? account
    : method.includes('Contact')
      ? contact
      : method.includes('Deal')
        ? deal
        : method.includes('Outreach')
          ? draft
          : proposal;
  return method.startsWith('list') ? { items: [record], nextAfter: id } : record;
}

function recordingService(): { service: PipelineService; calls: [string, unknown[]][] } {
  const calls: [string, unknown[]][] = [];
  // Every method of the service, answered by name; the adapter's types are checked statically.
  const service = new Proxy(
    {},
    {
      get:
        (_target, name) =>
        (...args: unknown[]) => {
          calls.push([String(name), args]);
          return Promise.resolve(ok(answerFor(String(name))));
        },
    },
  ) as PipelineService;
  return { service, calls };
}

const ref = { tenantId: SCOPE.tenantId, brandId };
const command = { ...ref, userId: SCOPE.userId };

describe('createPipelineAdapter', () => {
  it('scopes every call to the tenant and brand, with lower-cased ids, and maps DTOs', async () => {
    const { service, calls } = recordingService();
    const port: PipelinePort = createPipelineAdapter(service);
    const page = { limit: 10 };
    const results = [
      await port.getSettings(SCOPE, BRAND),
      await port.saveSettings(SCOPE, BRAND, {
        industries: [],
        sizeBands: [],
        regions: [],
        roles: [],
      }),
      await port.listAccounts(SCOPE, BRAND, {}, page),
      await port.createAccount(SCOPE, BRAND, { name: 'A', source: 'referral' }),
      await port.getAccount(SCOPE, BRAND, ID),
      await port.updateAccount(SCOPE, BRAND, ID, { status: 'engaged' }),
      await port.listContacts(SCOPE, BRAND, ID),
      await port.addContact(SCOPE, BRAND, ID, { fullName: 'C', source: 'referral' }),
      await port.optOutContact(SCOPE, BRAND, ID),
      await port.listDeals(SCOPE, BRAND, { stage: 'lead', accountId: ID }, page),
      await port.listDeals(SCOPE, BRAND, {}, page),
      await port.createDeal(SCOPE, BRAND, { accountId: ID, title: 'D', valueMinor: 1 }),
      await port.getDeal(SCOPE, BRAND, ID),
      await port.updateDeal(SCOPE, BRAND, ID, { valueMinor: 2 }),
      await port.moveDealStage(SCOPE, BRAND, ID, { stage: 'contacted' }),
      await port.forecast(SCOPE, BRAND),
      await port.listOutreach(SCOPE, BRAND, { accountId: ID }, page),
      await port.listOutreach(SCOPE, BRAND, {}, page),
      await port.draftOutreach(SCOPE, BRAND, {
        contactId: ID,
        dealId: ID,
        channel: 'linkedin',
        body: 'B',
      }),
      await port.draftOutreach(SCOPE, BRAND, { contactId: ID, channel: 'linkedin', body: 'B' }),
      await port.getOutreach(SCOPE, BRAND, ID),
      await port.submitOutreach(SCOPE, BRAND, ID),
      await port.decideOutreach(SCOPE, BRAND, ID, { decision: 'approve' }),
      await port.markOutreachSent(SCOPE, BRAND, ID),
      await port.listProposals(SCOPE, BRAND, { dealId: ID }, page),
      await port.listProposals(SCOPE, BRAND, {}, page),
      await port.draftProposal(SCOPE, BRAND, {
        dealId: ID,
        title: 'P',
        lines: [{ description: 'x', quantity: 1, unitPriceMinor: 1 }],
        validUntil: '2026-12-31',
        bodyMarkdown: 'B',
      }),
      await port.getProposal(SCOPE, BRAND, ID),
      await port.submitProposal(SCOPE, BRAND, ID),
      await port.decideProposal(SCOPE, BRAND, ID, { decision: 'reject', note: 'n' }),
      await port.markProposalSent(SCOPE, BRAND, ID),
      await port.recordProposalOutcome(SCOPE, BRAND, ID, 'declined'),
    ];
    expect(results.every((result) => result.ok)).toBe(true);
    expect(results[0]).toMatchObject({
      value: { configured: true, icp: { industries: ['Tech'] } },
    });
    expect(results[1]).toMatchObject({ value: { configured: true } });
    expect(results[2]).toMatchObject({ value: { items: [{ id, name: 'A' }], nextAfter: id } });
    expect(results[15]).toMatchObject({
      value: { currencies: [{ months: [{ month: '2027-01' }] }] },
    });

    expect(calls.map(([method]) => method)).toHaveLength(results.length);
    expect(calls).toContainEqual(['getSettings', [ref]]);
    expect(calls).toContainEqual(['getAccount', [ref, id]]);
    expect(calls).toContainEqual(['listDeals', [ref, { stage: 'lead', accountId: id }, page]]);
    expect(calls).toContainEqual([
      'listDeals',
      [ref, { stage: undefined, accountId: undefined }, page],
    ]);
    expect(calls).toContainEqual([
      'createDeal',
      [{ ...command, deal: { accountId: id, title: 'D', valueMinor: 1 } }],
    ]);
    expect(calls).toContainEqual([
      'draftOutreach',
      [
        {
          ...command,
          contactId: id,
          dealId: id,
          content: { channel: 'linkedin', subject: undefined, body: 'B' },
        },
      ],
    ]);
    expect(calls).toContainEqual([
      'decideProposal',
      [{ ...command, proposalId: id, decision: 'reject', note: 'n' }],
    ]);
    expect(calls).toContainEqual([
      'draftProposal',
      [
        {
          ...command,
          dealId: id,
          proposal: {
            title: 'P',
            lines: [{ description: 'x', quantity: 1, unitPriceMinor: 1 }],
            validUntil: '2026-12-31',
            bodyMarkdown: 'B',
          },
        },
      ],
    ]);
    expect(calls).toContainEqual([
      'recordProposalOutcome',
      [{ ...command, proposalId: id, outcome: 'declined' }],
    ]);
  });
});
