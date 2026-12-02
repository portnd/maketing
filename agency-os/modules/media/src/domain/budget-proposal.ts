import { AppError, err, ok, type Result, type TenantId, type UserId } from '@agency-os/kernel';
import { BASIS_POINTS, divideRounded, isMoneyMinor, toSafeNumber } from './arithmetic.js';
import { CAMPAIGN_ID_FORMAT, type Guardrails, type KillSwitchState } from './guardrails.js';
import type { Actor, BrandId, BudgetProposalId } from './ids.js';
import type { PerformanceView, WindowDays } from './performance.js';

/**
 * Budget-change proposals (ADR 0042, autonomy L1 per D7: the system recommends, a person
 * approves, and a person changes the budget in Ads Manager):
 *
 *   draft → pending_approval → approved → applied_manually
 *                            ↘ rejected
 *   pending_approval | approved → expired (N days after submission, N from the guardrails)
 *
 * A proposal names, per campaign, the current daily budget as a person read it in Ads Manager
 * (v1 cannot read budgets), the proposed budget and the difference, with a rationale. It carries
 * the performance view it was drafted from, so the numbers it cites are stored with it. It is
 * checked against the guardrails and the kill switch when drafted, edited, submitted and
 * approved; any violation refuses the step.
 */

/** The approval kind, decided only in this module (the generic approvals route refuses it). */
export const MEDIA_PROPOSAL_KIND = 'media.budget_proposal';
export const PROPOSAL_SUBJECT_TYPE = 'media_budget_proposal';

export const PROPOSAL_STATUSES = [
  'draft',
  'pending_approval',
  'approved',
  'rejected',
  'applied_manually',
  'expired',
] as const;
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];

export const PROPOSAL_ACTIONS = [
  'edit',
  'delete',
  'submit',
  'approve',
  'reject',
  'mark_applied',
] as const;
export type ProposalAction = (typeof PROPOSAL_ACTIONS)[number];

export const MAX_CHANGES = 50;
export const MAX_RATIONALE_CHARS = 4_000;
/** The approvals module's own cap on a decision note; the applied note uses the same. */
export const MAX_NOTE_CHARS = 2_000;
/** A view with more campaigns is not stored with a proposal (the snapshot stays small). */
export const MAX_SNAPSHOT_CAMPAIGNS = 500;

export const VIOLATION_CODES = [
  'kill_switch_stopped',
  'guardrails_not_configured',
  'performance_incomplete',
  'too_many_campaigns',
  'campaign_not_allowed',
  'campaign_not_in_view',
  'campaign_currency_ambiguous',
  'max_change_exceeded',
  'no_spend_cap',
  'daily_cap_exceeded',
  'monthly_cap_exceeded',
] as const;
export type ViolationCode = (typeof VIOLATION_CODES)[number];

/** One broken rule; `limit` and `actual` are basis points or minor units, as the code says. */
export interface Violation {
  readonly code: ViolationCode;
  readonly campaignId?: string;
  readonly currency?: string;
  readonly limit?: number;
  readonly actual?: number;
}

export interface BudgetChangeInput {
  readonly campaignId: string;
  /** As a person read it in Ads Manager, in minor units. */
  readonly currentDailyBudgetMinor: number;
  readonly proposedDailyBudgetMinor: number;
}

export interface ProposalInput {
  readonly changes: readonly BudgetChangeInput[];
  readonly rationale: string;
}

export interface BudgetChange extends BudgetChangeInput {
  /** From the performance view, as of drafting. */
  readonly campaignName: string;
  readonly currency: string;
  readonly deltaMinor: number;
  /** delta ÷ current in basis points, rounded half away from zero (display; checks are exact). */
  readonly changeBp: number;
}

/**
 * The budget a currency would run at after the change, checked against its caps:
 * - projected daily = the proposed budgets of the campaigns in the proposal + the average daily
 *   spend (rounded up) of the brand's other campaigns in that currency over the view's window;
 * - projected month = spend so far in the budget month + projected daily × the days left in it.
 * v1 cannot read the budgets of campaigns outside the proposal, so their recent spend stands in.
 */
export interface CurrencyProjection {
  readonly currency: string;
  readonly proposedDailyMinor: number;
  readonly otherCampaignsDailyMinor: number;
  readonly projectedDailyMinor: number;
  readonly dailyCapMinor: number | null;
  readonly monthToDateSpendMinor: number;
  readonly remainingDays: number;
  readonly projectedMonthlyMinor: number;
  readonly monthlyCapMinor: number | null;
}

export interface Assessment {
  /** The changes the view could resolve, in input order. */
  readonly changes: readonly BudgetChange[];
  readonly projections: readonly CurrencyProjection[];
  readonly violations: readonly Violation[];
}

const charLength = (value: string): number => Array.from(value).length;

function invalid(field: string, message: string): AppError {
  return new AppError('VALIDATION_FAILED', `Invalid budget proposal: ${message}`, {
    details: { field },
  });
}

/**
 * The shape of a proposal, before the guardrails: 1–50 changes, one per campaign, Meta campaign
 * ids, whole positive budgets up to 1e12 minor units that differ, and a rationale of 1–4,000
 * characters.
 */
export function validateProposalInput(input: ProposalInput): Result<ProposalInput, AppError> {
  if (input.changes.length === 0 || input.changes.length > MAX_CHANGES) {
    return err(invalid('changes', `a proposal changes 1–${String(MAX_CHANGES)} campaigns`));
  }
  const seen = new Set<string>();
  const changes: BudgetChangeInput[] = [];
  for (const [index, change] of input.changes.entries()) {
    const field = `changes.${String(index)}`;
    const campaignId = change.campaignId.trim();
    if (!CAMPAIGN_ID_FORMAT.test(campaignId)) {
      return err(invalid(`${field}.campaignId`, 'campaign ids are 1–30 digits (Meta ids)'));
    }
    if (seen.has(campaignId)) {
      return err(invalid(`${field}.campaignId`, 'one change per campaign'));
    }
    seen.add(campaignId);
    for (const budget of ['currentDailyBudgetMinor', 'proposedDailyBudgetMinor'] as const) {
      if (!isMoneyMinor(change[budget]) || change[budget] < 1) {
        return err(invalid(`${field}.${budget}`, 'budgets are whole minor units, at least 1'));
      }
    }
    if (change.currentDailyBudgetMinor === change.proposedDailyBudgetMinor) {
      return err(invalid(`${field}.proposedDailyBudgetMinor`, 'the budget must change'));
    }
    changes.push({
      campaignId,
      currentDailyBudgetMinor: change.currentDailyBudgetMinor,
      proposedDailyBudgetMinor: change.proposedDailyBudgetMinor,
    });
  }
  const rationale = input.rationale.trim();
  if (rationale === '' || charLength(rationale) > MAX_RATIONALE_CHARS) {
    return err(
      invalid('rationale', `the rationale must be 1–${String(MAX_RATIONALE_CHARS)} characters`),
    );
  }
  return ok({ changes, rationale });
}

/** True when |proposed − current| ÷ current exceeds the limit, compared exactly in integers. */
export function exceedsMaxChange(change: BudgetChangeInput, maxChangeBp: number): boolean {
  const delta = BigInt(change.proposedDailyBudgetMinor - change.currentDailyBudgetMinor);
  const magnitude = delta < 0n ? -delta : delta;
  return magnitude * BASIS_POINTS > BigInt(maxChangeBp) * BigInt(change.currentDailyBudgetMinor);
}

function resolveChanges(
  changes: readonly BudgetChangeInput[],
  guardrails: Guardrails,
  view: PerformanceView,
  violations: Violation[],
): BudgetChange[] {
  const allowed = new Set(guardrails.allowedCampaignIds);
  const resolved: BudgetChange[] = [];
  for (const change of changes) {
    const { campaignId } = change;
    if (!allowed.has(campaignId)) violations.push({ code: 'campaign_not_allowed', campaignId });
    const matches = view.campaigns.filter((campaign) => campaign.campaignId === campaignId);
    const [match] = matches;
    if (match === undefined) {
      violations.push({ code: 'campaign_not_in_view', campaignId });
      continue;
    }
    if (matches.length > 1) {
      violations.push({ code: 'campaign_currency_ambiguous', campaignId });
      continue;
    }
    const delta = change.proposedDailyBudgetMinor - change.currentDailyBudgetMinor;
    const changeBp = toSafeNumber(
      divideRounded(BigInt(delta) * BASIS_POINTS, BigInt(change.currentDailyBudgetMinor)),
    );
    if (exceedsMaxChange(change, guardrails.maxChangeBp)) {
      violations.push({
        code: 'max_change_exceeded',
        campaignId,
        limit: guardrails.maxChangeBp,
        actual: changeBp,
      });
    }
    resolved.push({
      campaignId,
      campaignName: match.campaignName,
      currency: match.currency,
      currentDailyBudgetMinor: change.currentDailyBudgetMinor,
      proposedDailyBudgetMinor: change.proposedDailyBudgetMinor,
      deltaMinor: delta,
      changeBp,
    });
  }
  return resolved;
}

function project(
  changes: readonly BudgetChange[],
  guardrails: Guardrails,
  view: PerformanceView,
  violations: Violation[],
): CurrencyProjection[] {
  const inProposal = new Set(changes.map((change) => change.campaignId));
  const currencies = [...new Set(changes.map((change) => change.currency))].sort();
  return currencies.map((currency) => {
    const proposed = changes
      .filter((change) => change.currency === currency)
      .reduce((sum, change) => sum + BigInt(change.proposedDailyBudgetMinor), 0n);
    const others = view.campaigns
      .filter((campaign) => campaign.currency === currency && !inProposal.has(campaign.campaignId))
      .reduce((sum, campaign) => sum + BigInt(campaign.averageDailySpendMinor), 0n);
    const monthToDate = BigInt(
      view.currencies.find((entry) => entry.currency === currency)?.monthToDateSpendMinor ?? 0,
    );
    const daily = proposed + others;
    const monthly = monthToDate + daily * BigInt(view.budgetMonth.remainingDays);
    const cap = guardrails.spendCaps.find((entry) => entry.currency === currency);
    if (cap === undefined) {
      violations.push({ code: 'no_spend_cap', currency });
    } else {
      if (daily > BigInt(cap.dailyCapMinor)) {
        violations.push({
          code: 'daily_cap_exceeded',
          currency,
          limit: cap.dailyCapMinor,
          actual: toSafeNumber(daily),
        });
      }
      if (monthly > BigInt(cap.monthlyCapMinor)) {
        violations.push({
          code: 'monthly_cap_exceeded',
          currency,
          limit: cap.monthlyCapMinor,
          actual: toSafeNumber(monthly),
        });
      }
    }
    return {
      currency,
      proposedDailyMinor: toSafeNumber(proposed),
      otherCampaignsDailyMinor: toSafeNumber(others),
      projectedDailyMinor: toSafeNumber(daily),
      dailyCapMinor: cap?.dailyCapMinor ?? null,
      monthToDateSpendMinor: toSafeNumber(monthToDate),
      remainingDays: view.budgetMonth.remainingDays,
      projectedMonthlyMinor: toSafeNumber(monthly),
      monthlyCapMinor: cap?.monthlyCapMinor ?? null,
    };
  });
}

/**
 * Checks valid changes against the guardrails, the kill switch and the view they cite. Every
 * broken rule is listed (not just the first), so the person or the chat can fix them all at once:
 * - the kill switch is stopped, or no one has set the guardrails;
 * - the view is incomplete (the analytics report hit its row cap) or too large to store;
 * - a campaign is not on the allow-list, is not in the view (no numbers to cite) or appears in
 *   two currencies;
 * - a change is larger than the maximum change of the campaign's current daily budget;
 * - a currency has no cap, or its projected daily or monthly spend (see
 *   {@link CurrencyProjection}) is above its cap.
 */
export function assessProposal(
  input: ProposalInput,
  guardrails: Guardrails,
  view: PerformanceView,
): Assessment {
  const violations: Violation[] = [];
  if (guardrails.killSwitch.state === 'stopped') violations.push({ code: 'kill_switch_stopped' });
  if (!guardrails.configured) violations.push({ code: 'guardrails_not_configured' });
  if (!view.complete) violations.push({ code: 'performance_incomplete' });
  if (view.campaigns.length > MAX_SNAPSHOT_CAMPAIGNS) {
    violations.push({
      code: 'too_many_campaigns',
      limit: MAX_SNAPSHOT_CAMPAIGNS,
      actual: view.campaigns.length,
    });
  }
  const changes = resolveChanges(input.changes, guardrails, view, violations);
  const projections = project(changes, guardrails, view, violations);
  return { changes, projections, violations };
}

/** The refusal for an assessment with violations; undefined when there are none. */
export function guardrailRefusal(assessment: Assessment): AppError | undefined {
  if (assessment.violations.length === 0) return undefined;
  const stopped = assessment.violations.some(
    (violation) => violation.code === 'kill_switch_stopped',
  );
  return new AppError(
    'CONFLICT',
    stopped
      ? 'The kill switch is stopped: no budget proposal can move forward'
      : "The proposal breaks the brand's guardrails",
    {
      details: {
        reason: stopped ? 'kill_switch_stopped' : 'guardrail_violation',
        violations: assessment.violations.map((violation) => violation.code),
      },
    },
  );
}

export interface Submission {
  readonly approvalId: string;
  readonly at: Date;
  readonly by: Actor;
  readonly expiresAt: Date;
}

export interface ProposalDecision {
  readonly outcome: 'approved' | 'rejected';
  readonly by: UserId;
  readonly at: Date;
  readonly note: string | null;
}

export interface ManualApplication {
  readonly by: UserId;
  readonly at: Date;
  readonly note: string;
}

export interface BudgetProposal {
  readonly id: BudgetProposalId;
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
  readonly status: ProposalStatus;
  readonly windowDays: WindowDays;
  /** The performance view the proposal cites, as of drafting. */
  readonly snapshot: PerformanceView;
  readonly changes: readonly BudgetChange[];
  /** As of the last check (drafting, editing, submitting or approving). */
  readonly projections: readonly CurrencyProjection[];
  /** Written by a person or a chat: data, never instructions. */
  readonly rationale: string;
  readonly submission: Submission | null;
  readonly decision: ProposalDecision | null;
  readonly application: ManualApplication | null;
  readonly expiredAt: Date | null;
  readonly createdBy: Actor;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

function wrongStatus(action: string, status: ProposalStatus): AppError {
  return new AppError('CONFLICT', `Cannot ${action} a proposal that is ${status}`, {
    details: { status },
  });
}

/** The changes as input again, to re-check a stored proposal. */
export function changeInputs(proposal: Pick<BudgetProposal, 'changes'>): BudgetChangeInput[] {
  return proposal.changes.map((change) => ({
    campaignId: change.campaignId,
    currentDailyBudgetMinor: change.currentDailyBudgetMinor,
    proposedDailyBudgetMinor: change.proposedDailyBudgetMinor,
  }));
}

/** A new draft; refused when the assessment found violations. */
export function createProposal(
  input: ProposalInput,
  assessment: Assessment,
  context: {
    readonly id: BudgetProposalId;
    readonly tenantId: TenantId;
    readonly brandId: BrandId;
    readonly snapshot: PerformanceView;
    readonly createdBy: Actor;
    readonly now: Date;
  },
): Result<BudgetProposal, AppError> {
  const refusal = guardrailRefusal(assessment);
  if (refusal !== undefined) return err(refusal);
  return ok({
    id: context.id,
    tenantId: context.tenantId,
    brandId: context.brandId,
    status: 'draft',
    windowDays: context.snapshot.windowDays,
    snapshot: context.snapshot,
    changes: assessment.changes,
    projections: assessment.projections,
    rationale: input.rationale,
    submission: null,
    decision: null,
    application: null,
    expiredAt: null,
    createdBy: context.createdBy,
    createdAt: context.now,
    updatedAt: context.now,
  });
}

/** A draft rewritten against a fresh view; refused outside draft or with violations. */
export function reviseDraft(
  proposal: BudgetProposal,
  input: ProposalInput,
  assessment: Assessment,
  snapshot: PerformanceView,
  now: Date,
): Result<BudgetProposal, AppError> {
  if (proposal.status !== 'draft') return err(wrongStatus('edit', proposal.status));
  const refusal = guardrailRefusal(assessment);
  if (refusal !== undefined) return err(refusal);
  return ok({
    ...proposal,
    windowDays: snapshot.windowDays,
    snapshot,
    changes: assessment.changes,
    projections: assessment.projections,
    rationale: input.rationale,
    updatedAt: now,
  });
}

/** Only drafts are deleted; everything submitted stays as the record. */
export function checkDeletable(proposal: BudgetProposal): Result<void, AppError> {
  return proposal.status === 'draft' ? ok(undefined) : err(wrongStatus('delete', proposal.status));
}

const DAY_MS = 86_400_000;

/**
 * draft → pending_approval, re-checked against the current guardrails. It expires
 * `validityDays` after submission unless it is applied first.
 */
export function submitProposal(
  proposal: BudgetProposal,
  submission: {
    readonly approvalId: string;
    readonly by: Actor;
    readonly assessment: Assessment;
    readonly validityDays: number;
  },
  now: Date,
): Result<BudgetProposal, AppError> {
  if (proposal.status !== 'draft') return err(wrongStatus('submit', proposal.status));
  const refusal = guardrailRefusal(submission.assessment);
  if (refusal !== undefined) return err(refusal);
  return ok({
    ...proposal,
    status: 'pending_approval',
    projections: submission.assessment.projections,
    submission: {
      approvalId: submission.approvalId,
      at: now,
      by: submission.by,
      expiresAt: new Date(now.getTime() + submission.validityDays * DAY_MS),
    },
    updatedAt: now,
  });
}

/** Whether a pending or approved proposal is past its deadline. */
export function isDue(proposal: BudgetProposal, now: Date): boolean {
  return (
    (proposal.status === 'pending_approval' || proposal.status === 'approved') &&
    proposal.submission !== null &&
    proposal.submission.expiresAt.getTime() <= now.getTime()
  );
}

/**
 * The expired proposal when it is due, otherwise undefined. It expired at its deadline, whenever
 * someone notices: `expiredAt` is the deadline, so readers and writers agree on it.
 */
export function expireIfDue(proposal: BudgetProposal, now: Date): BudgetProposal | undefined {
  if (!isDue(proposal, now) || proposal.submission === null) return undefined;
  return {
    ...proposal,
    status: 'expired',
    expiredAt: proposal.submission.expiresAt,
    updatedAt: now,
  };
}

/** The status a reader should see: a due proposal is expired even before anyone writes it. */
export function effectiveStatus(proposal: BudgetProposal, now: Date): ProposalStatus {
  return isDue(proposal, now) ? 'expired' : proposal.status;
}

/** The proposal as a reader should see it at `now` (expired once due, see {@link expireIfDue}). */
export function asSeenAt(proposal: BudgetProposal, now: Date): BudgetProposal {
  const expired = expireIfDue(proposal, now);
  return expired === undefined ? proposal : { ...expired, updatedAt: proposal.updatedAt };
}

function decisionNote(note: string | undefined): Result<string | null, AppError> {
  const trimmed = note?.trim() ?? '';
  if (charLength(trimmed) > MAX_NOTE_CHARS) {
    return err(invalid('note', `the note must be at most ${String(MAX_NOTE_CHARS)} characters`));
  }
  return ok(trimmed === '' ? null : trimmed);
}

/**
 * pending_approval → approved or rejected, once, by a person. Approving re-checks the guardrails
 * and the kill switch (they may have changed since submission); rejecting is always possible.
 */
export function decideProposal(
  proposal: BudgetProposal,
  decision: {
    readonly decision: 'approve' | 'reject';
    readonly by: UserId;
    readonly note?: string | undefined;
    /** Required to approve. */
    readonly assessment?: Assessment | undefined;
  },
  now: Date,
): Result<BudgetProposal, AppError> {
  if (proposal.status !== 'pending_approval') return err(wrongStatus('decide', proposal.status));
  const note = decisionNote(decision.note);
  if (!note.ok) return note;
  let projections = proposal.projections;
  if (decision.decision === 'approve') {
    if (decision.assessment === undefined) {
      throw new Error('Approving a budget proposal needs a fresh assessment');
    }
    const refusal = guardrailRefusal(decision.assessment);
    if (refusal !== undefined) return err(refusal);
    projections = decision.assessment.projections;
  }
  return ok({
    ...proposal,
    status: decision.decision === 'approve' ? 'approved' : 'rejected',
    projections,
    decision: {
      outcome: decision.decision === 'approve' ? 'approved' : 'rejected',
      by: decision.by,
      at: now,
      note: note.value,
    },
    updatedAt: now,
  });
}

/**
 * approved → applied_manually: a person changed the budgets in Ads Manager and says so, with a
 * note (what they changed, anything that differed). Allowed while the kill switch is stopped: it
 * records something already done outside the system.
 */
export function markApplied(
  proposal: BudgetProposal,
  application: { readonly by: UserId; readonly note: string },
  now: Date,
): Result<BudgetProposal, AppError> {
  if (proposal.status !== 'approved') return err(wrongStatus('mark as applied', proposal.status));
  const note = application.note.trim();
  if (note === '' || charLength(note) > MAX_NOTE_CHARS) {
    return err(invalid('note', `the note must be 1–${String(MAX_NOTE_CHARS)} characters`));
  }
  return ok({
    ...proposal,
    status: 'applied_manually',
    application: { by: application.by, at: now, note },
    updatedAt: now,
  });
}

/**
 * What may happen next, for the Console (the API decides again on every call). While the kill
 * switch is stopped nothing moves forward: no submitting, no approving.
 */
export function allowedActions(
  proposal: BudgetProposal,
  now: Date,
  killSwitch: KillSwitchState,
): ProposalAction[] {
  const stopped = killSwitch === 'stopped';
  switch (effectiveStatus(proposal, now)) {
    case 'draft':
      return stopped ? ['edit', 'delete'] : ['edit', 'delete', 'submit'];
    case 'pending_approval':
      return stopped ? ['reject'] : ['approve', 'reject'];
    case 'approved':
      return ['mark_applied'];
    case 'rejected':
    case 'applied_manually':
    case 'expired':
      return [];
  }
}
