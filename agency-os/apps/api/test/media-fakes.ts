import { ok, type AppError } from '@agency-os/kernel';
import type {
  BudgetProposalDto,
  CampaignPerformanceDto,
  GuardrailsDto,
  MediaPort,
  PerformanceViewDto,
} from '../src/ports.js';

export const MEDIA_BRAND = '00000000-0000-7000-8000-0000000000b1';
export const BUDGET_PROPOSAL_1 = '00000000-0000-7000-8000-0000000000d7';
const OWNER = '00000000-0000-7000-8000-0000000000a1';
const MEDIA_APPROVAL = '00000000-0000-7000-8000-0000000000e7';

const metrics = {
  spendMinor: 70_000,
  leads: 7,
  purchases: 1,
  purchaseValueMinor: 350_000,
  cplMinor: 10_000,
  roasBp: 50_000,
};

export const campaignDto = (): CampaignPerformanceDto => ({
  campaignId: '11',
  campaignName: 'Home sessions',
  currency: 'THB',
  current: metrics,
  previous: {
    ...metrics,
    spendMinor: 80_000,
    leads: 4,
    cplMinor: 20_000,
    roasBp: 0,
    purchases: 0,
    purchaseValueMinor: 0,
  },
  trend: { spendBp: -1_250, leadsBp: 7_500, purchasesBp: null, cplBp: -5_000, roasBp: null },
  averageDailySpendMinor: 10_000,
});

export const performanceViewDto = (): PerformanceViewDto => ({
  windowDays: 7,
  asOf: '2026-11-30',
  current: { from: '2026-11-24', to: '2026-11-30' },
  previous: { from: '2026-11-17', to: '2026-11-23' },
  budgetMonth: { month: '2026-12', remainingDays: 31 },
  campaigns: [campaignDto()],
  currencies: [
    {
      currency: 'THB',
      current: metrics,
      previous: metrics,
      trend: { spendBp: 0, leadsBp: 0, purchasesBp: 0, cplBp: 0, roasBp: 0 },
      monthToDateSpendMinor: 0,
    },
  ],
  complete: true,
});

export const guardrailsDto = (overrides: Partial<GuardrailsDto> = {}): GuardrailsDto => ({
  configured: true,
  maxChangeBp: 3_000,
  proposalValidityDays: 7,
  spendCaps: [{ currency: 'THB', dailyCapMinor: 50_000, monthlyCapMinor: 1_500_000 }],
  allowedCampaignIds: ['11'],
  killSwitch: { state: 'active' },
  settingsUpdatedBy: OWNER,
  settingsUpdatedAt: '2026-12-01T03:00:00.000Z',
  ...overrides,
});

const projection = {
  currency: 'THB',
  proposedDailyMinor: 12_000,
  otherCampaignsDailyMinor: 20_000,
  projectedDailyMinor: 32_000,
  dailyCapMinor: 50_000,
  monthToDateSpendMinor: 0,
  remainingDays: 31,
  projectedMonthlyMinor: 992_000,
  monthlyCapMinor: 1_500_000,
};

export const budgetProposalDto = (
  overrides: Partial<BudgetProposalDto> = {},
): BudgetProposalDto => ({
  id: BUDGET_PROPOSAL_1,
  brandId: MEDIA_BRAND,
  status: 'pending_approval',
  windowDays: 7,
  asOf: '2026-11-30',
  changes: [
    {
      campaignId: '11',
      campaignName: 'Home sessions',
      currency: 'THB',
      currentDailyBudgetMinor: 10_000,
      proposedDailyBudgetMinor: 12_000,
      deltaMinor: 2_000,
      changeBp: 2_000,
      cited: campaignDto(),
    },
  ],
  projections: [projection],
  rationale: 'CPL ลดลงครึ่งหนึ่ง',
  submission: {
    approvalId: MEDIA_APPROVAL,
    submittedAt: '2026-12-01T03:00:00.000Z',
    submittedBy: { type: 'user', id: OWNER },
    expiresAt: '2026-12-08T03:00:00.000Z',
  },
  allowedActions: ['approve', 'reject'],
  createdBy: { type: 'user', id: OWNER },
  createdAt: '2026-12-01T02:00:00.000Z',
  updatedAt: '2026-12-01T03:00:00.000Z',
  ...overrides,
});

interface MediaCall {
  method: keyof MediaPort;
  args: unknown[];
}

/** A scripted media port that records its calls; `next` fails the next call once. */
export function fakeMedia(): MediaPort & {
  calls: MediaCall[];
  next: { ok: false; error: AppError } | undefined;
} {
  const port = {
    calls: [] as MediaCall[],
    next: undefined as { ok: false; error: AppError } | undefined,
  };
  const answer = <T>(method: keyof MediaPort, args: unknown[], value: T) => {
    port.calls.push({ method, args });
    const failure = port.next;
    port.next = undefined;
    return Promise.resolve(failure ?? ok(value));
  };
  const methods: MediaPort = {
    getGuardrails: (...args) => answer('getGuardrails', args, guardrailsDto()),
    updateGuardrails: (...args) => answer('updateGuardrails', args, guardrailsDto()),
    setKillSwitch: (...args) =>
      answer(
        'setKillSwitch',
        args,
        guardrailsDto({
          killSwitch: {
            state: 'stopped',
            reason: 'overspend',
            changedBy: OWNER,
            changedAt: '2026-12-01T03:00:00.000Z',
          },
        }),
      ),
    performance: (...args) =>
      answer('performance', args, {
        ...performanceViewDto(),
        campaigns: [{ ...campaignDto(), automationAllowed: true }],
        guardrailsConfigured: true,
        killSwitch: { state: 'active' as const },
      }),
    previewProposal: (...args) =>
      answer('previewProposal', args, {
        windowDays: 7,
        asOf: '2026-11-30',
        allowed: false,
        changes: budgetProposalDto().changes,
        projections: [projection],
        violations: [
          { code: 'max_change_exceeded' as const, campaignId: '11', limit: 3_000, actual: 5_000 },
        ],
        killSwitch: { state: 'active' as const },
      }),
    listProposals: (...args) =>
      answer('listProposals', args, {
        items: [budgetProposalDto()],
        nextBefore: BUDGET_PROPOSAL_1,
        killSwitch: { state: 'active' as const },
      }),
    draftProposal: (...args) =>
      answer(
        'draftProposal',
        args,
        budgetProposalDto({ status: 'draft', allowedActions: ['edit', 'delete', 'submit'] }),
      ),
    getProposal: (...args) =>
      answer('getProposal', args, {
        ...budgetProposalDto(),
        snapshot: performanceViewDto(),
        killSwitch: { state: 'active' as const },
      }),
    updateProposal: (...args) =>
      answer('updateProposal', args, budgetProposalDto({ status: 'draft' })),
    deleteProposal: (...args) => answer('deleteProposal', args, null),
    submitProposal: (...args) => answer('submitProposal', args, budgetProposalDto()),
    decideProposal: (...args) =>
      answer('decideProposal', args, budgetProposalDto({ status: 'approved' })),
    markApplied: (...args) =>
      answer('markApplied', args, budgetProposalDto({ status: 'applied_manually' })),
  };
  return Object.assign(port, methods);
}
