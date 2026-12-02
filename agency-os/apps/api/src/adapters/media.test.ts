import { AppError, err, ok, type TenantId, type UserId } from '@agency-os/kernel';
import {
  assessProposal,
  buildPerformanceView,
  UNCONFIGURED_GUARDRAILS,
  type BudgetProposal,
  type BudgetProposalId,
  type Guardrails,
  type MediaService,
  type PerformanceView,
} from '@agency-os/media';
import { describe, expect, it, vi } from 'vitest';
import {
  createMediaAdapter,
  createMediaBrandSource,
  createMediaPerformanceSource,
  toGuardrailsDto,
  toKillSwitchDto,
  toProposalDto,
} from './media.js';

const TENANT = '00000000-0000-7000-8000-00000000000a' as TenantId;
const PERSON = '00000000-0000-7000-8000-0000000000a1' as UserId;
const BRAND = '00000000-0000-7000-8000-0000000000b1';
const ID = '00000000-0000-7000-8000-0000000000d7' as BudgetProposalId;
const SCOPE = { tenantId: TENANT, userId: PERSON };
const NOW = new Date('2026-12-02T03:00:00Z');

function view(): PerformanceView {
  const built = buildPerformanceView({
    asOf: '2026-12-01',
    windowDays: 7,
    complete: true,
    rows: [
      {
        date: '2026-12-01',
        campaignId: '11',
        campaignName: 'Home sessions',
        currency: 'THB',
        spendMinor: 70_000,
        leads: 7,
        purchases: 0,
        purchaseValueMinor: 0,
      },
    ],
  });
  if (!built.ok) throw built.error;
  return built.value;
}

const GUARDRAILS: Guardrails = {
  ...UNCONFIGURED_GUARDRAILS,
  configured: true,
  spendCaps: [{ currency: 'THB', dailyCapMinor: 50_000, monthlyCapMinor: 1_500_000 }],
  allowedCampaignIds: ['11'],
  settingsUpdatedBy: PERSON,
  settingsUpdatedAt: NOW,
};

const INPUT = {
  changes: [
    { campaignId: '11', currentDailyBudgetMinor: 10_000, proposedDailyBudgetMinor: 12_000 },
  ],
  rationale: 'why',
};

function proposal(overrides: Partial<BudgetProposal> = {}): BudgetProposal {
  const snapshot = view();
  const assessment = assessProposal(INPUT, GUARDRAILS, snapshot);
  return {
    id: ID,
    tenantId: TENANT,
    brandId: BRAND as BudgetProposal['brandId'],
    status: 'draft',
    windowDays: 7,
    snapshot,
    changes: assessment.changes,
    projections: assessment.projections,
    rationale: 'why',
    submission: null,
    decision: null,
    application: null,
    expiredAt: null,
    createdBy: { type: 'user', id: PERSON },
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

describe('createMediaBrandSource', () => {
  it('answers whether the brand exists, and passes any other failure on', async () => {
    const getBrand = vi
      .fn()
      .mockResolvedValueOnce(ok({ id: BRAND }))
      .mockResolvedValueOnce(err(new AppError('NOT_FOUND', 'x')))
      .mockResolvedValueOnce(err(new AppError('INTERNAL', 'db down')));
    const source = createMediaBrandSource({ getBrand });
    const ref = { tenantId: TENANT, brandId: BRAND as BudgetProposal['brandId'] };
    expect(await source.brandExists(ref)).toBe(true);
    expect(await source.brandExists(ref)).toBe(false);
    await expect(source.brandExists(ref)).rejects.toThrow('db down');
  });
});

describe('createMediaPerformanceSource', () => {
  const day = {
    date: '2026-12-01',
    adAccount: 'act_1',
    campaignId: '11',
    campaignName: 'Home sessions',
    impressions: 100,
    clicks: 5,
    spendMinor: 1_000,
    currency: 'THB',
    leads: 1,
    purchases: 0,
    purchaseValueMinor: 0,
  };
  const ref = { tenantId: TENANT, brandId: BRAND as BudgetProposal['brandId'] };

  it('maps report rows to campaign days and flags a full report as incomplete', async () => {
    const metaAdsDaily = vi.fn().mockResolvedValue(ok([day]));
    const source = createMediaPerformanceSource({ metaAdsDaily });
    expect(await source.campaignDays(ref, { from: '2026-11-18', to: '2026-12-01' })).toEqual({
      rows: [
        {
          date: '2026-12-01',
          campaignId: '11',
          campaignName: 'Home sessions',
          currency: 'THB',
          spendMinor: 1_000,
          leads: 1,
          purchases: 0,
          purchaseValueMinor: 0,
        },
      ],
      complete: true,
    });
    expect(metaAdsDaily).toHaveBeenCalledWith({
      tenantId: TENANT,
      brandId: BRAND,
      from: '2026-11-18',
      to: '2026-12-01',
    });
    metaAdsDaily.mockResolvedValue(ok(Array.from({ length: 5_000 }, () => day)));
    expect((await source.campaignDays(ref, { from: 'a', to: 'b' })).complete).toBe(false);
  });

  it('throws when the report refuses the range (a bug: the service builds it)', async () => {
    const source = createMediaPerformanceSource({
      metaAdsDaily: () => Promise.resolve(err(new AppError('VALIDATION_FAILED', 'range'))),
    });
    await expect(source.campaignDays(ref, { from: 'a', to: 'b' })).rejects.toThrow('range');
  });
});

describe('DTOs', () => {
  it('leaves out what was never set and writes instants as ISO strings', () => {
    expect(toKillSwitchDto(UNCONFIGURED_GUARDRAILS.killSwitch)).toEqual({ state: 'active' });
    expect(
      toKillSwitchDto({ state: 'stopped', reason: 'overspend', changedBy: PERSON, changedAt: NOW }),
    ).toEqual({
      state: 'stopped',
      reason: 'overspend',
      changedBy: PERSON,
      changedAt: '2026-12-02T03:00:00.000Z',
    });
    expect(toGuardrailsDto(UNCONFIGURED_GUARDRAILS)).toEqual({
      configured: false,
      maxChangeBp: 3_000,
      proposalValidityDays: 7,
      spendCaps: [],
      allowedCampaignIds: [],
      killSwitch: { state: 'active' },
    });
    expect(toGuardrailsDto(GUARDRAILS)).toMatchObject({
      settingsUpdatedBy: PERSON,
      settingsUpdatedAt: '2026-12-02T03:00:00.000Z',
    });
  });

  it('cites each change’s numbers from the snapshot and lists what may happen next', () => {
    const dto = toProposalDto(proposal(), NOW, GUARDRAILS.killSwitch);
    expect(dto).toMatchObject({
      status: 'draft',
      asOf: '2026-12-01',
      changes: [{ campaignId: '11', cited: { campaignId: '11', current: { cplMinor: 10_000 } } }],
      allowedActions: ['edit', 'delete', 'submit'],
      createdAt: '2026-12-02T03:00:00.000Z',
    });
    expect(dto).not.toHaveProperty('submission');
    const missing = toProposalDto(
      proposal({ snapshot: { ...view(), campaigns: [] } }),
      NOW,
      GUARDRAILS.killSwitch,
    );
    expect(missing.changes[0]?.cited).toBeNull();
  });

  it('writes the submission, decision, application and expiry', () => {
    const dto = toProposalDto(
      proposal({
        status: 'expired',
        submission: {
          approvalId: 'a-1',
          at: NOW,
          by: { type: 'user', id: PERSON },
          expiresAt: NOW,
        },
        decision: { outcome: 'approved', by: PERSON, at: NOW, note: null },
        application: { by: PERSON, at: NOW, note: 'done' },
        expiredAt: NOW,
      }),
      NOW,
      GUARDRAILS.killSwitch,
    );
    expect(dto).toMatchObject({
      submission: { approvalId: 'a-1', expiresAt: '2026-12-02T03:00:00.000Z' },
      decision: { outcome: 'approved', by: PERSON },
      application: { note: 'done' },
      expiredAt: '2026-12-02T03:00:00.000Z',
      allowedActions: [],
    });
    expect(dto.decision).not.toHaveProperty('note');
    expect(
      toProposalDto(
        proposal({ decision: { outcome: 'rejected', by: PERSON, at: NOW, note: 'no' } }),
        NOW,
        GUARDRAILS.killSwitch,
      ).decision?.note,
    ).toBe('no');
  });
});

describe('createMediaAdapter', () => {
  const details = { proposal: proposal(), killSwitch: GUARDRAILS.killSwitch, now: NOW };
  function service() {
    return {
      getGuardrails: vi.fn().mockResolvedValue(ok(GUARDRAILS)),
      updateGuardrails: vi.fn().mockResolvedValue(ok(GUARDRAILS)),
      setKillSwitch: vi.fn().mockResolvedValue(ok(GUARDRAILS)),
      performance: vi.fn().mockResolvedValue(ok({ view: view(), guardrails: GUARDRAILS })),
      previewProposal: vi.fn().mockResolvedValue(
        ok({
          view: view(),
          guardrails: GUARDRAILS,
          assessment: assessProposal(INPUT, GUARDRAILS, view()),
        }),
      ),
      draftProposal: vi.fn().mockResolvedValue(ok(details)),
      updateProposal: vi.fn().mockResolvedValue(ok(details)),
      deleteProposal: vi.fn().mockResolvedValue(ok(undefined)),
      getProposal: vi.fn().mockResolvedValue(ok(details)),
      listProposals: vi
        .fn()
        .mockResolvedValue(
          ok({ items: [proposal()], nextBefore: ID, killSwitch: GUARDRAILS.killSwitch, now: NOW }),
        ),
      submitProposal: vi.fn().mockResolvedValue(ok(details)),
      approveProposal: vi.fn().mockResolvedValue(ok(details)),
      rejectProposal: vi.fn().mockResolvedValue(ok(details)),
      markApplied: vi.fn().mockResolvedValue(ok(details)),
    } satisfies MediaService;
  }

  it('acts as the signed-in user on the brand', async () => {
    const svc = service();
    const adapter = createMediaAdapter(svc);
    const brand = { tenantId: TENANT, brandId: BRAND };
    const settings = {
      maxChangeBp: 1,
      proposalValidityDays: 1,
      spendCaps: [],
      allowedCampaignIds: [],
    };

    expect((await adapter.getGuardrails(SCOPE, BRAND)).ok).toBe(true);
    await adapter.updateGuardrails(SCOPE, BRAND, settings);
    expect(svc.updateGuardrails).toHaveBeenCalledWith({ ...brand, settings, userId: PERSON });
    await adapter.setKillSwitch(SCOPE, BRAND, { state: 'stopped', reason: 'overspend' });
    expect(svc.setKillSwitch).toHaveBeenCalledWith({
      ...brand,
      state: 'stopped',
      reason: 'overspend',
      userId: PERSON,
    });

    const report = await adapter.performance(SCOPE, BRAND, 28);
    expect(svc.performance).toHaveBeenCalledWith({ ...brand, windowDays: 28 });
    expect(report.ok && report.value).toMatchObject({
      guardrailsConfigured: true,
      campaigns: [{ campaignId: '11', automationAllowed: true }],
      killSwitch: { state: 'active' },
    });

    const preview = await adapter.previewProposal(SCOPE, BRAND, { windowDays: 7, ...INPUT });
    expect(svc.previewProposal).toHaveBeenCalledWith({ ...brand, windowDays: 7, input: INPUT });
    expect(preview.ok && preview.value).toMatchObject({ allowed: true, violations: [] });

    const drafted = await adapter.draftProposal(SCOPE, BRAND, { windowDays: 7, ...INPUT });
    expect(svc.draftProposal).toHaveBeenCalledWith({
      ...brand,
      windowDays: 7,
      input: INPUT,
      actor: { type: 'user', id: PERSON },
    });
    expect(drafted.ok && drafted.value.allowedActions).toEqual(['edit', 'delete', 'submit']);

    await adapter.updateProposal(SCOPE, BRAND, ID, { windowDays: 28, ...INPUT });
    expect(svc.updateProposal).toHaveBeenCalledWith(
      expect.objectContaining({ proposalId: ID, windowDays: 28 }),
    );
    expect(await adapter.deleteProposal(SCOPE, BRAND, ID)).toEqual(ok(null));
    const found = await adapter.getProposal(SCOPE, BRAND, ID);
    expect(found.ok && found.value).toMatchObject({ snapshot: { asOf: '2026-12-01' } });
    const page = await adapter.listProposals(SCOPE, BRAND, { limit: 10, before: ID });
    expect(page.ok && page.value).toMatchObject({
      nextBefore: ID,
      killSwitch: { state: 'active' },
    });

    await adapter.submitProposal(SCOPE, BRAND, ID);
    expect(svc.submitProposal).toHaveBeenCalledWith({
      ...brand,
      proposalId: ID,
      actor: { type: 'user', id: PERSON },
    });
    await adapter.decideProposal(SCOPE, BRAND, ID, { decision: 'approve', note: 'ok' });
    expect(svc.approveProposal).toHaveBeenCalledWith({
      ...brand,
      proposalId: ID,
      userId: PERSON,
      note: 'ok',
    });
    await adapter.decideProposal(SCOPE, BRAND, ID, { decision: 'reject' });
    expect(svc.rejectProposal).toHaveBeenCalled();
    await adapter.markApplied(SCOPE, BRAND, ID, 'done');
    expect(svc.markApplied).toHaveBeenCalledWith({
      ...brand,
      proposalId: ID,
      userId: PERSON,
      note: 'done',
    });
  });

  it('passes refusals through unchanged', async () => {
    const svc = service();
    const refusal = err(new AppError('CONFLICT', 'stopped'));
    svc.deleteProposal.mockResolvedValue(refusal);
    svc.listProposals.mockResolvedValue(refusal);
    svc.submitProposal.mockResolvedValue(refusal);
    const adapter = createMediaAdapter(svc);
    expect(await adapter.deleteProposal(SCOPE, BRAND, ID)).toBe(refusal);
    expect(await adapter.listProposals(SCOPE, BRAND, { limit: 1 })).toBe(refusal);
    expect(await adapter.submitProposal(SCOPE, BRAND, ID)).toBe(refusal);
  });
});
