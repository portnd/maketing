import type { TenantId, UserId } from '@agency-os/kernel';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  allowedActions,
  asSeenAt,
  assessProposal,
  changeInputs,
  checkDeletable,
  createProposal,
  decideProposal,
  effectiveStatus,
  exceedsMaxChange,
  expireIfDue,
  guardrailRefusal,
  isDue,
  markApplied,
  MAX_CHANGES,
  MAX_SNAPSHOT_CAMPAIGNS,
  reviseDraft,
  submitProposal,
  validateProposalInput,
  type Assessment,
  type BudgetProposal,
  type ProposalInput,
} from './budget-proposal.js';
import { UNCONFIGURED_GUARDRAILS, type Guardrails } from './guardrails.js';
import type { BrandId, BudgetProposalId } from './ids.js';
import { buildPerformanceView, type CampaignDay, type PerformanceView } from './performance.js';

const ASOF = '2026-12-01';
const NOW = new Date('2026-12-02T03:00:00Z');
const PERSON = 'u-1' as UserId;
const APPROVER = 'u-2' as UserId;
const DAY_MS = 86_400_000;

function row(campaignId: string, spendMinor: number, currency = 'THB', leads = 7): CampaignDay {
  return {
    date: ASOF,
    campaignId,
    campaignName: `Campaign ${campaignId}`,
    currency,
    spendMinor,
    leads,
    purchases: 0,
    purchaseValueMinor: 0,
  };
}

function makeView(rows: readonly CampaignDay[], complete = true): PerformanceView {
  const built = buildPerformanceView({ asOf: ASOF, windowDays: 7, rows, complete });
  if (!built.ok) throw built.error;
  return built.value;
}

// 111: 10,000 a day; 222: 20,000 a day; 444 (not allowed): 1,000 a day; 333: USD 1,000 a day.
// THB spent so far in December (asOf 2026-12-01): 217,000. 30 days are left from 2026-12-02.
const VIEW = makeView([
  row('111', 70_000),
  row('222', 140_000),
  row('444', 7_000),
  row('333', 7_000, 'USD'),
]);

const GUARDRAILS: Guardrails = {
  ...UNCONFIGURED_GUARDRAILS,
  configured: true,
  maxChangeBp: 3_000,
  spendCaps: [
    { currency: 'THB', dailyCapMinor: 50_000, monthlyCapMinor: 1_500_000 },
    { currency: 'USD', dailyCapMinor: 5_000, monthlyCapMinor: 150_000 },
  ],
  allowedCampaignIds: ['111', '222', '333'],
  settingsUpdatedBy: PERSON,
  settingsUpdatedAt: NOW,
};

const STOPPED: Guardrails = {
  ...GUARDRAILS,
  killSwitch: { state: 'stopped', reason: 'overspend', changedBy: PERSON, changedAt: NOW },
};

const INPUT: ProposalInput = {
  changes: [
    { campaignId: '111', currentDailyBudgetMinor: 10_000, proposedDailyBudgetMinor: 12_000 },
  ],
  rationale: 'CPL ลดลง 20% ใน 7 วัน เพิ่มงบแคมเปญนี้',
};

const codes = (assessment: Assessment) => assessment.violations.map((violation) => violation.code);

describe('validateProposalInput', () => {
  it('trims ids and the rationale', () => {
    expect(
      validateProposalInput({
        changes: [{ campaignId: ' 111 ', currentDailyBudgetMinor: 1, proposedDailyBudgetMinor: 2 }],
        rationale: '  why  ',
      }),
    ).toEqual({
      ok: true,
      value: {
        changes: [{ campaignId: '111', currentDailyBudgetMinor: 1, proposedDailyBudgetMinor: 2 }],
        rationale: 'why',
      },
    });
  });

  const change = { campaignId: '1', currentDailyBudgetMinor: 100, proposedDailyBudgetMinor: 110 };
  it.each([
    [{ changes: [] }, 'changes'],
    [
      {
        changes: Array.from({ length: MAX_CHANGES + 1 }, (_, i) => ({
          ...change,
          campaignId: String(i),
        })),
      },
      'changes',
    ],
    [{ changes: [{ ...change, campaignId: 'abc' }] }, 'changes.0.campaignId'],
    [{ changes: [change, change] }, 'changes.1.campaignId'],
    [{ changes: [{ ...change, currentDailyBudgetMinor: 0 }] }, 'changes.0.currentDailyBudgetMinor'],
    [
      { changes: [{ ...change, proposedDailyBudgetMinor: 1.5 }] },
      'changes.0.proposedDailyBudgetMinor',
    ],
    [
      { changes: [{ ...change, proposedDailyBudgetMinor: 100 }] },
      'changes.0.proposedDailyBudgetMinor',
    ],
    [{ rationale: '   ' }, 'rationale'],
    [{ rationale: 'ก'.repeat(4_001) }, 'rationale'],
  ] as const)('refuses %j at %s', (patch, field) => {
    expect(validateProposalInput({ changes: [change], rationale: 'why', ...patch })).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', details: { field } },
    });
  });
});

describe('assessProposal', () => {
  it('resolves the changes and projects each currency against its caps', () => {
    expect(assessProposal(INPUT, GUARDRAILS, VIEW)).toEqual({
      changes: [
        {
          campaignId: '111',
          campaignName: 'Campaign 111',
          currency: 'THB',
          currentDailyBudgetMinor: 10_000,
          proposedDailyBudgetMinor: 12_000,
          deltaMinor: 2_000,
          changeBp: 2_000,
        },
      ],
      projections: [
        {
          currency: 'THB',
          proposedDailyMinor: 12_000,
          // 222 and 444 at their 7-day average.
          otherCampaignsDailyMinor: 21_000,
          projectedDailyMinor: 33_000,
          dailyCapMinor: 50_000,
          monthToDateSpendMinor: 217_000,
          remainingDays: 30,
          projectedMonthlyMinor: 217_000 + 33_000 * 30,
          monthlyCapMinor: 1_500_000,
        },
      ],
      violations: [],
    });
  });

  it('refuses everything while the kill switch is stopped', () => {
    expect(codes(assessProposal(INPUT, STOPPED, VIEW))).toEqual(['kill_switch_stopped']);
  });

  it('refuses a brand nobody has set up', () => {
    expect(codes(assessProposal(INPUT, UNCONFIGURED_GUARDRAILS, VIEW))).toEqual([
      'guardrails_not_configured',
      'campaign_not_allowed',
      'no_spend_cap',
    ]);
  });

  it('refuses a view the analytics report could not complete', () => {
    expect(codes(assessProposal(INPUT, GUARDRAILS, makeView([row('111', 70_000)], false)))).toEqual(
      ['performance_incomplete'],
    );
  });

  it('refuses a view too large to store with the proposal', () => {
    const rows = Array.from({ length: MAX_SNAPSHOT_CAMPAIGNS + 1 }, (_, i) =>
      row(String(i + 1), 7),
    );
    expect(assessProposal(INPUT, GUARDRAILS, makeView(rows)).violations).toContainEqual({
      code: 'too_many_campaigns',
      limit: MAX_SNAPSHOT_CAMPAIGNS,
      actual: MAX_SNAPSHOT_CAMPAIGNS + 1,
    });
  });

  it('refuses a campaign outside the allow-list', () => {
    const input = {
      ...INPUT,
      changes: [{ ...INPUT.changes[0], campaignId: '444' }],
    } as ProposalInput;
    expect(assessProposal(input, GUARDRAILS, VIEW).violations).toEqual([
      { code: 'campaign_not_allowed', campaignId: '444' },
    ]);
  });

  it('refuses a campaign the view has no numbers for', () => {
    const guardrails = { ...GUARDRAILS, allowedCampaignIds: ['111', '999'] };
    const input = {
      ...INPUT,
      changes: [{ ...INPUT.changes[0], campaignId: '999' }],
    } as ProposalInput;
    const assessment = assessProposal(input, guardrails, VIEW);
    expect(assessment.violations).toEqual([{ code: 'campaign_not_in_view', campaignId: '999' }]);
    expect(assessment.changes).toEqual([]);
  });

  it('refuses a campaign that appears in two currencies', () => {
    const view = makeView([row('111', 70_000), row('111', 70_000, 'USD')]);
    expect(codes(assessProposal(INPUT, GUARDRAILS, view))).toEqual(['campaign_currency_ambiguous']);
  });

  it.each([
    [13_000, []],
    [13_001, ['max_change_exceeded']],
    [7_000, []],
    [6_999, ['max_change_exceeded']],
  ])('compares the change exactly: 10,000 → %d', (proposed, expected) => {
    const input: ProposalInput = {
      ...INPUT,
      changes: [
        { campaignId: '111', currentDailyBudgetMinor: 10_000, proposedDailyBudgetMinor: proposed },
      ],
    };
    expect(codes(assessProposal(input, GUARDRAILS, VIEW))).toEqual(expected);
  });

  it('reports the limit and the rounded change of a refused campaign', () => {
    const input: ProposalInput = {
      ...INPUT,
      changes: [
        { campaignId: '111', currentDailyBudgetMinor: 10_000, proposedDailyBudgetMinor: 15_000 },
      ],
    };
    expect(assessProposal(input, GUARDRAILS, VIEW).violations).toEqual([
      { code: 'max_change_exceeded', campaignId: '111', limit: 3_000, actual: 5_000 },
    ]);
  });

  it('refuses a currency without a cap', () => {
    const guardrails = {
      ...GUARDRAILS,
      spendCaps: GUARDRAILS.spendCaps.filter((c) => c.currency !== 'USD'),
    };
    const input: ProposalInput = {
      ...INPUT,
      changes: [
        { campaignId: '333', currentDailyBudgetMinor: 1_000, proposedDailyBudgetMinor: 1_100 },
      ],
    };
    const assessment = assessProposal(input, guardrails, VIEW);
    expect(assessment.violations).toEqual([{ code: 'no_spend_cap', currency: 'USD' }]);
    expect(assessment.projections[0]).toMatchObject({ dailyCapMinor: null, monthlyCapMinor: null });
  });

  it('refuses a projected day above the daily cap', () => {
    const guardrails = {
      ...GUARDRAILS,
      spendCaps: [{ currency: 'THB', dailyCapMinor: 32_999, monthlyCapMinor: 5_000_000 }],
    };
    expect(assessProposal(INPUT, guardrails, VIEW).violations).toEqual([
      { code: 'daily_cap_exceeded', currency: 'THB', limit: 32_999, actual: 33_000 },
    ]);
  });

  it('refuses a projected month above the monthly cap', () => {
    const guardrails = {
      ...GUARDRAILS,
      spendCaps: [{ currency: 'THB', dailyCapMinor: 50_000, monthlyCapMinor: 1_206_999 }],
    };
    expect(assessProposal(INPUT, guardrails, VIEW).violations).toEqual([
      { code: 'monthly_cap_exceeded', currency: 'THB', limit: 1_206_999, actual: 1_207_000 },
    ]);
  });

  it('lists every violation at once', () => {
    const input: ProposalInput = {
      ...INPUT,
      changes: [
        { campaignId: '444', currentDailyBudgetMinor: 1_000, proposedDailyBudgetMinor: 2_000 },
        { campaignId: '222', currentDailyBudgetMinor: 20_000, proposedDailyBudgetMinor: 26_000 },
      ],
    };
    expect(codes(assessProposal(input, STOPPED, VIEW))).toEqual([
      'kill_switch_stopped',
      'campaign_not_allowed',
      'max_change_exceeded',
    ]);
  });
});

describe('guardrail properties', () => {
  const campaignIds = ['111', '222', '333', '444', '555'];
  const view = makeView([
    row('111', 70_000),
    row('222', 140_000),
    row('333', 7_000, 'USD'),
    row('444', 7_000),
    row('555', 35_000, 'USD'),
  ]);
  const guardrailsArb = fc.record({
    stopped: fc.boolean(),
    maxChangeBp: fc.integer({ min: 1, max: 10_000 }),
    allowed: fc.subarray(campaignIds),
    thbCap: fc.option(fc.integer({ min: 1, max: 200_000 }), { nil: undefined }),
    usdCap: fc.option(fc.integer({ min: 1, max: 20_000 }), { nil: undefined }),
    monthlyFactor: fc.integer({ min: 1, max: 40 }),
  });
  const changesArb = fc.uniqueArray(
    fc.record({
      campaignId: fc.constantFrom(...campaignIds),
      currentDailyBudgetMinor: fc.integer({ min: 1, max: 100_000 }),
      proposedDailyBudgetMinor: fc.integer({ min: 1, max: 200_000 }),
    }),
    { minLength: 1, maxLength: 5, selector: (change) => change.campaignId },
  );

  function toGuardrails(g: {
    stopped: boolean;
    maxChangeBp: number;
    allowed: string[];
    thbCap: number | undefined;
    usdCap: number | undefined;
    monthlyFactor: number;
  }): Guardrails {
    return {
      ...GUARDRAILS,
      maxChangeBp: g.maxChangeBp,
      allowedCampaignIds: g.allowed,
      spendCaps: [
        ...(g.thbCap === undefined
          ? []
          : [
              {
                currency: 'THB',
                dailyCapMinor: g.thbCap,
                monthlyCapMinor: g.thbCap * g.monthlyFactor,
              },
            ]),
        ...(g.usdCap === undefined
          ? []
          : [
              {
                currency: 'USD',
                dailyCapMinor: g.usdCap,
                monthlyCapMinor: g.usdCap * g.monthlyFactor,
              },
            ]),
      ],
      killSwitch: g.stopped ? STOPPED.killSwitch : GUARDRAILS.killSwitch,
    };
  }

  it('accepts a proposal only when it keeps every guardrail (soundness)', () => {
    fc.assert(
      fc.property(guardrailsArb, changesArb, (g, changes) => {
        const guardrails = toGuardrails(g);
        const assessment = assessProposal({ changes, rationale: 'r' }, guardrails, view);
        if (assessment.violations.length > 0) return;
        expect(guardrails.killSwitch.state).toBe('active');
        for (const change of changes) {
          expect(guardrails.allowedCampaignIds).toContain(change.campaignId);
          const delta = Math.abs(change.proposedDailyBudgetMinor - change.currentDailyBudgetMinor);
          expect(delta * 10_000).toBeLessThanOrEqual(
            guardrails.maxChangeBp * change.currentDailyBudgetMinor,
          );
        }
        for (const projection of assessment.projections) {
          const cap = guardrails.spendCaps.find((entry) => entry.currency === projection.currency);
          expect(cap).toBeDefined();
          expect(projection.projectedDailyMinor).toBeLessThanOrEqual(cap?.dailyCapMinor ?? -1);
          expect(projection.projectedMonthlyMinor).toBeLessThanOrEqual(cap?.monthlyCapMinor ?? -1);
        }
      }),
    );
  });

  it('refuses every proposal while the kill switch is stopped', () => {
    fc.assert(
      fc.property(guardrailsArb, changesArb, (g, changes) => {
        const assessment = assessProposal(
          { changes, rationale: 'r' },
          { ...toGuardrails(g), killSwitch: STOPPED.killSwitch },
          view,
        );
        expect(guardrailRefusal(assessment)?.details).toMatchObject({
          reason: 'kill_switch_stopped',
        });
      }),
    );
  });

  it('refuses every change to a campaign outside the allow-list', () => {
    fc.assert(
      fc.property(guardrailsArb, changesArb, (g, changes) => {
        const guardrails = toGuardrails(g);
        const assessment = assessProposal({ changes, rationale: 'r' }, guardrails, view);
        for (const change of changes) {
          if (guardrails.allowedCampaignIds.includes(change.campaignId)) continue;
          expect(assessment.violations).toContainEqual({
            code: 'campaign_not_allowed',
            campaignId: change.campaignId,
          });
        }
      }),
    );
  });

  it('refuses every change larger than the maximum change', () => {
    fc.assert(
      fc.property(guardrailsArb, changesArb, (g, changes) => {
        const guardrails = toGuardrails(g);
        const assessment = assessProposal({ changes, rationale: 'r' }, guardrails, view);
        for (const change of changes) {
          const flagged = assessment.violations.some(
            (v) => v.code === 'max_change_exceeded' && v.campaignId === change.campaignId,
          );
          expect(flagged).toBe(exceedsMaxChange(change, guardrails.maxChangeBp));
        }
      }),
    );
  });

  it('refuses whenever a projection is above its cap', () => {
    fc.assert(
      fc.property(guardrailsArb, changesArb, (g, changes) => {
        const guardrails = toGuardrails(g);
        const assessment = assessProposal({ changes, rationale: 'r' }, guardrails, view);
        for (const projection of assessment.projections) {
          const daily = assessment.violations.some(
            (v) => v.code === 'daily_cap_exceeded' && v.currency === projection.currency,
          );
          expect(daily).toBe(
            projection.dailyCapMinor !== null &&
              projection.projectedDailyMinor > projection.dailyCapMinor,
          );
          // The projection's arithmetic is the documented one.
          expect(projection.projectedDailyMinor).toBe(
            projection.proposedDailyMinor + projection.otherCampaignsDailyMinor,
          );
          expect(projection.projectedMonthlyMinor).toBe(
            projection.monthToDateSpendMinor +
              projection.projectedDailyMinor * projection.remainingDays,
          );
        }
      }),
    );
  });

  it('keeps delta and change consistent with the budgets', () => {
    fc.assert(
      fc.property(changesArb, (changes) => {
        const assessment = assessProposal({ changes, rationale: 'r' }, GUARDRAILS, view);
        for (const change of assessment.changes) {
          expect(change.deltaMinor).toBe(
            change.proposedDailyBudgetMinor - change.currentDailyBudgetMinor,
          );
          expect(Math.sign(change.changeBp)).toBe(Math.sign(change.deltaMinor) || 0);
        }
      }),
    );
  });
});

describe('lifecycle', () => {
  const context = {
    id: 'p-1' as BudgetProposalId,
    tenantId: 't-1' as TenantId,
    brandId: 'b-1' as BrandId,
    snapshot: VIEW,
    createdBy: { type: 'user' as const, id: PERSON },
    now: NOW,
  };
  const ok = assessProposal(INPUT, GUARDRAILS, VIEW);
  const refused = assessProposal(INPUT, STOPPED, VIEW);

  function draft(): BudgetProposal {
    const created = createProposal(INPUT, ok, context);
    if (!created.ok) throw created.error;
    return created.value;
  }

  function submitted(): BudgetProposal {
    const moved = submitProposal(
      draft(),
      { approvalId: 'a-1', by: context.createdBy, assessment: ok, validityDays: 7 },
      NOW,
    );
    if (!moved.ok) throw moved.error;
    return moved.value;
  }

  function approved(): BudgetProposal {
    const moved = decideProposal(
      submitted(),
      { decision: 'approve', by: APPROVER, assessment: ok },
      NOW,
    );
    if (!moved.ok) throw moved.error;
    return moved.value;
  }

  it('creates a draft with the resolved changes, projections and snapshot', () => {
    expect(draft()).toMatchObject({
      status: 'draft',
      windowDays: 7,
      snapshot: VIEW,
      changes: ok.changes,
      projections: ok.projections,
      submission: null,
      decision: null,
      application: null,
      expiredAt: null,
    });
    expect(changeInputs(draft())).toEqual(INPUT.changes);
  });

  it('refuses to create, revise, submit or approve against violations', () => {
    expect(createProposal(INPUT, refused, context)).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT', details: { reason: 'kill_switch_stopped' } },
    });
    expect(reviseDraft(draft(), INPUT, refused, VIEW, NOW).ok).toBe(false);
    expect(
      submitProposal(
        draft(),
        { approvalId: 'a', by: context.createdBy, assessment: refused, validityDays: 7 },
        NOW,
      ),
    ).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    expect(
      decideProposal(submitted(), { decision: 'approve', by: APPROVER, assessment: refused }, NOW),
    ).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT', details: { reason: 'kill_switch_stopped' } },
    });
    const other = assessProposal(INPUT, { ...GUARDRAILS, allowedCampaignIds: [] }, VIEW);
    expect(guardrailRefusal(other)?.details).toEqual({
      reason: 'guardrail_violation',
      violations: ['campaign_not_allowed'],
    });
  });

  it('revises a draft only', () => {
    const later = new Date(NOW.getTime() + 60_000);
    const revised = reviseDraft(draft(), { ...INPUT, rationale: 'ใหม่' }, ok, VIEW, later);
    expect(revised).toMatchObject({ ok: true, value: { rationale: 'ใหม่', updatedAt: later } });
    expect(reviseDraft(submitted(), INPUT, ok, VIEW, NOW)).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT', details: { status: 'pending_approval' } },
    });
  });

  it('deletes drafts only', () => {
    expect(checkDeletable(draft()).ok).toBe(true);
    expect(checkDeletable(submitted()).ok).toBe(false);
  });

  it('submits with a deadline `validityDays` ahead', () => {
    expect(submitted()).toMatchObject({
      status: 'pending_approval',
      submission: {
        approvalId: 'a-1',
        at: NOW,
        by: context.createdBy,
        expiresAt: new Date(NOW.getTime() + 7 * DAY_MS),
      },
    });
    expect(
      submitProposal(
        submitted(),
        { approvalId: 'a', by: context.createdBy, assessment: ok, validityDays: 7 },
        NOW,
      ),
    ).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
  });

  it('approves with a fresh assessment and a trimmed note', () => {
    const moved = decideProposal(
      submitted(),
      { decision: 'approve', by: APPROVER, note: '  ok  ', assessment: ok },
      NOW,
    );
    expect(moved).toMatchObject({
      ok: true,
      value: {
        status: 'approved',
        decision: { outcome: 'approved', by: APPROVER, at: NOW, note: 'ok' },
      },
    });
    expect(() => decideProposal(submitted(), { decision: 'approve', by: APPROVER }, NOW)).toThrow();
  });

  it('rejects even while the kill switch is stopped, with or without a note', () => {
    expect(decideProposal(submitted(), { decision: 'reject', by: APPROVER }, NOW)).toMatchObject({
      ok: true,
      value: { status: 'rejected', decision: { outcome: 'rejected', note: null } },
    });
    expect(
      decideProposal(
        submitted(),
        { decision: 'reject', by: APPROVER, note: 'x'.repeat(2_001) },
        NOW,
      ),
    ).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', details: { field: 'note' } },
    });
    expect(decideProposal(draft(), { decision: 'reject', by: APPROVER }, NOW).ok).toBe(false);
  });

  it('marks an approved proposal applied, with a note', () => {
    expect(
      markApplied(approved(), { by: PERSON, note: ' ปรับใน Ads Manager แล้ว ' }, NOW),
    ).toMatchObject({
      ok: true,
      value: {
        status: 'applied_manually',
        application: { by: PERSON, at: NOW, note: 'ปรับใน Ads Manager แล้ว' },
      },
    });
    expect(markApplied(approved(), { by: PERSON, note: '  ' }, NOW)).toMatchObject({
      ok: false,
      error: { details: { field: 'note' } },
    });
    expect(markApplied(submitted(), { by: PERSON, note: 'x' }, NOW).ok).toBe(false);
  });

  it('expires pending and approved proposals at their deadline, not before', () => {
    const deadline = new Date(NOW.getTime() + 7 * DAY_MS);
    const before = new Date(deadline.getTime() - 1);
    for (const proposal of [submitted(), approved()]) {
      expect(isDue(proposal, before)).toBe(false);
      expect(expireIfDue(proposal, before)).toBeUndefined();
      expect(isDue(proposal, deadline)).toBe(true);
      expect(expireIfDue(proposal, deadline)).toMatchObject({
        status: 'expired',
        expiredAt: deadline,
      });
      expect(effectiveStatus(proposal, deadline)).toBe('expired');
      const seen = asSeenAt(proposal, new Date(deadline.getTime() + DAY_MS));
      expect(seen).toMatchObject({
        status: 'expired',
        expiredAt: deadline,
        updatedAt: proposal.updatedAt,
      });
    }
    expect(isDue(draft(), deadline)).toBe(false);
    expect(asSeenAt(draft(), deadline)).toEqual(draft());
  });

  it('says what may happen next, nothing forward while stopped', () => {
    const later = new Date(NOW.getTime() + 30 * DAY_MS);
    expect(allowedActions(draft(), NOW, 'active')).toEqual(['edit', 'delete', 'submit']);
    expect(allowedActions(draft(), NOW, 'stopped')).toEqual(['edit', 'delete']);
    expect(allowedActions(submitted(), NOW, 'active')).toEqual(['approve', 'reject']);
    expect(allowedActions(submitted(), NOW, 'stopped')).toEqual(['reject']);
    expect(allowedActions(approved(), NOW, 'active')).toEqual(['mark_applied']);
    expect(allowedActions(approved(), later, 'active')).toEqual([]);
    const rejected = decideProposal(submitted(), { decision: 'reject', by: APPROVER }, NOW);
    if (!rejected.ok) throw rejected.error;
    expect(allowedActions(rejected.value, NOW, 'active')).toEqual([]);
  });
});
