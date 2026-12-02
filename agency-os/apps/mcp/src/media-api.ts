import { PERFORMANCE_WINDOWS, type WindowDays } from '@agency-os/media/contract';
import { z } from 'zod';

/**
 * The Media Engine L1 part of the Agency OS API (ADR 0042), as the MCP server reads it: the
 * performance view, the guardrails and kill switch, and drafting and submitting budget proposals.
 * Approving, marking applied and the kill switch are not here: a person does them in the Ops
 * Console or the Client Portal. Who changed what is dropped while parsing; the chat never needs it.
 */

const uuid = z.uuid();
const int = z.int();
const nullableInt = int.nullable();

const killSwitchSchema = z
  .object({ state: z.string(), reason: z.string().optional(), changedAt: z.string().optional() })
  .strip();

export const guardrailsSchema = z
  .object({
    configured: z.boolean(),
    maxChangeBp: int,
    proposalValidityDays: int,
    spendCaps: z.array(
      z.object({ currency: z.string(), dailyCapMinor: int, monthlyCapMinor: int }).strip(),
    ),
    allowedCampaignIds: z.array(z.string()),
    killSwitch: killSwitchSchema,
  })
  .strip();

const periodSchema = z
  .object({
    spendMinor: int,
    leads: int,
    purchases: int,
    purchaseValueMinor: int,
    cplMinor: nullableInt,
    roasBp: nullableInt,
  })
  .strip();

const trendSchema = z
  .object({
    spendBp: nullableInt,
    leadsBp: nullableInt,
    purchasesBp: nullableInt,
    cplBp: nullableInt,
    roasBp: nullableInt,
  })
  .strip();

const campaignSchema = z
  .object({
    campaignId: z.string(),
    campaignName: z.string(),
    currency: z.string(),
    current: periodSchema,
    previous: periodSchema,
    trend: trendSchema,
    averageDailySpendMinor: int,
  })
  .strip();

const range = z.object({ from: z.string(), to: z.string() }).strip();

export const performanceSchema = z
  .object({
    windowDays: int,
    asOf: z.string(),
    current: range,
    previous: range,
    budgetMonth: z.object({ month: z.string(), remainingDays: int }).strip(),
    campaigns: z.array(campaignSchema.extend({ automationAllowed: z.boolean() })),
    currencies: z.array(
      z
        .object({
          currency: z.string(),
          current: periodSchema,
          previous: periodSchema,
          trend: trendSchema,
          monthToDateSpendMinor: int,
        })
        .strip(),
    ),
    complete: z.boolean(),
    guardrailsConfigured: z.boolean(),
    killSwitch: killSwitchSchema,
  })
  .strip();

const changeSchema = z
  .object({
    campaignId: z.string(),
    campaignName: z.string(),
    currency: z.string(),
    currentDailyBudgetMinor: int,
    proposedDailyBudgetMinor: int,
    deltaMinor: int,
    changeBp: int,
  })
  .strip();

const projectionSchema = z
  .object({
    currency: z.string(),
    projectedDailyMinor: int,
    dailyCapMinor: nullableInt,
    projectedMonthlyMinor: int,
    monthlyCapMinor: nullableInt,
  })
  .strip();

export const violationSchema = z
  .object({
    code: z.string(),
    campaignId: z.string().optional(),
    currency: z.string().optional(),
    limit: int.optional(),
    actual: int.optional(),
  })
  .strip();

export const previewSchema = z
  .object({
    windowDays: int,
    asOf: z.string(),
    allowed: z.boolean(),
    changes: z.array(changeSchema),
    projections: z.array(projectionSchema),
    violations: z.array(violationSchema),
    killSwitch: killSwitchSchema,
  })
  .strip();

export const proposalSchema = z
  .object({
    id: uuid,
    status: z.string(),
    windowDays: int,
    asOf: z.string(),
    changes: z.array(changeSchema),
    projections: z.array(projectionSchema),
    submission: z.object({ approvalId: uuid, expiresAt: z.string() }).strip().optional(),
    allowedActions: z.array(z.string()),
  })
  .strip();

export type MediaPerformance = z.output<typeof performanceSchema>;
export type MediaGuardrails = z.output<typeof guardrailsSchema>;
export type ProposalCheck = z.output<typeof previewSchema>;
export type BudgetProposal = z.output<typeof proposalSchema>;

export interface BudgetProposalDraft {
  readonly windowDays: WindowDays;
  readonly changes: readonly {
    readonly campaignId: string;
    readonly currentDailyBudgetMinor: number;
    readonly proposedDailyBudgetMinor: number;
  }[];
  readonly rationale: string;
}

export type MediaSend = <S extends z.ZodType>(
  token: string,
  request: {
    readonly method: 'GET' | 'POST';
    readonly path: string;
    readonly query?: Record<string, string>;
    readonly body?: unknown;
  },
  schema: S,
) => Promise<z.output<S>>;

export interface MediaApi {
  mediaPerformance(
    token: string,
    tenantId: string,
    brandId: string,
    windowDays: WindowDays,
  ): Promise<MediaPerformance>;
  mediaGuardrails(token: string, tenantId: string, brandId: string): Promise<MediaGuardrails>;
  /** Checks a proposal against the guardrails and the kill switch without saving anything. */
  previewBudgetProposal(
    token: string,
    tenantId: string,
    brandId: string,
    draft: BudgetProposalDraft,
  ): Promise<ProposalCheck>;
  draftBudgetProposal(
    token: string,
    tenantId: string,
    brandId: string,
    draft: BudgetProposalDraft,
  ): Promise<BudgetProposal>;
  submitBudgetProposal(
    token: string,
    tenantId: string,
    brandId: string,
    proposalId: string,
  ): Promise<BudgetProposal>;
}

const windowSchema = z.union([
  z.literal(PERFORMANCE_WINDOWS[0]),
  z.literal(PERFORMANCE_WINDOWS[1]),
]);

/** The proposal as the API takes it: only the three fields of each change. */
function proposalBody(draft: BudgetProposalDraft) {
  return {
    windowDays: windowSchema.parse(draft.windowDays),
    changes: draft.changes.map((change) => ({
      campaignId: change.campaignId,
      currentDailyBudgetMinor: change.currentDailyBudgetMinor,
      proposedDailyBudgetMinor: change.proposedDailyBudgetMinor,
    })),
    rationale: draft.rationale,
  };
}

export function createMediaApi(send: MediaSend): MediaApi {
  const id = (value: string) => encodeURIComponent(uuid.parse(value));
  const base = (tenantId: string, brandId: string) =>
    `/v1/tenants/${id(tenantId)}/brands/${id(brandId)}/media`;

  return {
    mediaPerformance: (token, tenantId, brandId, windowDays) =>
      send(
        token,
        {
          method: 'GET',
          path: `${base(tenantId, brandId)}/performance`,
          query: { window: String(windowSchema.parse(windowDays)) },
        },
        performanceSchema,
      ),

    mediaGuardrails: (token, tenantId, brandId) =>
      send(
        token,
        { method: 'GET', path: `${base(tenantId, brandId)}/guardrails` },
        guardrailsSchema,
      ),

    previewBudgetProposal: (token, tenantId, brandId, draft) =>
      send(
        token,
        {
          method: 'POST',
          path: `${base(tenantId, brandId)}/proposals/preview`,
          body: proposalBody(draft),
        },
        previewSchema,
      ),

    draftBudgetProposal: (token, tenantId, brandId, draft) =>
      send(
        token,
        { method: 'POST', path: `${base(tenantId, brandId)}/proposals`, body: proposalBody(draft) },
        proposalSchema,
      ),

    submitBudgetProposal: (token, tenantId, brandId, proposalId) =>
      send(
        token,
        {
          method: 'POST',
          path: `${base(tenantId, brandId)}/proposals/${id(proposalId)}/submit`,
        },
        proposalSchema,
      ),
  };
}
