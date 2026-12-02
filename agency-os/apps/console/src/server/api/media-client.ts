import type { Client } from 'openapi-fetch';
import { ApiProblem } from './problem';
import type { paths } from './schema';

/** The Media Engine L1 API (ADR 0042) as the console uses it. Nothing here touches an ad platform. */

type Json<P extends keyof paths, M extends keyof paths[P], S extends number> = paths[P][M] extends {
  responses: Record<S, { content: { 'application/json': infer T } }>;
}
  ? T
  : never;

type Body<P extends keyof paths, M extends keyof paths[P]> = paths[P][M] extends {
  requestBody?: { content: { 'application/json': infer B } };
}
  ? B
  : never;

const M = '/v1/tenants/{tenantId}/brands/{brandId}/media' as const;

export type Guardrails = Json<`${typeof M}/guardrails`, 'get', 200>;
export type GuardrailSettings = Body<`${typeof M}/guardrails`, 'put'>;
export type KillSwitch = Guardrails['killSwitch'];
export type KillSwitchState = KillSwitch['state'];
export type KillSwitchChange = Body<`${typeof M}/kill-switch`, 'put'>;
export type KillSwitchReason = KillSwitchChange['reason'];
export type MediaPerformance = Json<`${typeof M}/performance`, 'get', 200>;
export type CampaignPerformance = MediaPerformance['campaigns'][number];
export type PeriodMetrics = CampaignPerformance['current'];
export type Trend = CampaignPerformance['trend'];
export type BudgetProposal = Json<`${typeof M}/proposals/{proposalId}/submit`, 'post', 200>;
export type BudgetProposalDetails = Json<`${typeof M}/proposals/{proposalId}`, 'get', 200>;
export type BudgetChange = BudgetProposal['changes'][number];
export type CurrencyProjection = BudgetProposal['projections'][number];
export type BudgetProposalStatus = BudgetProposal['status'];
export type BudgetProposalAction = BudgetProposal['allowedActions'][number];
export type ProposalDecision = 'approve' | 'reject';
/** The windows the performance view offers. */
export type WindowDays = 7 | 28;

export interface ProposalPage {
  readonly items: readonly BudgetProposal[];
  readonly killSwitch: KillSwitch;
}

/** Lists show the first page only; the API caps a page at 100 items. */
const PAGE_SIZE = 100;

interface Outcome<T> {
  readonly data?: T;
  readonly error?: unknown;
  readonly response: Response;
}

function unwrap<T>(outcome: Outcome<T>): T {
  if (outcome.response.ok && outcome.data !== undefined) return outcome.data;
  throw ApiProblem.from(outcome.response, outcome.error);
}

export interface MediaClient {
  readonly getGuardrails: (tenantId: string, brandId: string) => Promise<Guardrails>;
  readonly updateGuardrails: (
    tenantId: string,
    brandId: string,
    settings: GuardrailSettings,
  ) => Promise<Guardrails>;
  /** Records a stop or resume instruction; v1 does not pause anything in Ads Manager. */
  readonly setKillSwitch: (
    tenantId: string,
    brandId: string,
    change: KillSwitchChange,
  ) => Promise<Guardrails>;
  readonly performance: (
    tenantId: string,
    brandId: string,
    windowDays: WindowDays,
  ) => Promise<MediaPerformance>;
  readonly listProposals: (tenantId: string, brandId: string) => Promise<ProposalPage>;
  readonly getProposal: (
    tenantId: string,
    brandId: string,
    proposalId: string,
  ) => Promise<BudgetProposalDetails>;
  readonly decideProposal: (
    tenantId: string,
    brandId: string,
    proposalId: string,
    decision: ProposalDecision,
    note?: string,
  ) => Promise<BudgetProposal>;
  readonly markApplied: (
    tenantId: string,
    brandId: string,
    proposalId: string,
    note: string,
  ) => Promise<BudgetProposal>;
}

export function createMediaClient(client: Client<paths>): MediaClient {
  const brand = (tenantId: string, brandId: string) => ({ path: { tenantId, brandId } });
  const proposal = (tenantId: string, brandId: string, proposalId: string) => ({
    path: { tenantId, brandId, proposalId },
  });

  return {
    async getGuardrails(tenantId, brandId) {
      return unwrap(await client.GET(`${M}/guardrails`, { params: brand(tenantId, brandId) }));
    },
    async updateGuardrails(tenantId, brandId, settings) {
      return unwrap(
        await client.PUT(`${M}/guardrails`, { params: brand(tenantId, brandId), body: settings }),
      );
    },
    async setKillSwitch(tenantId, brandId, change) {
      return unwrap(
        await client.PUT(`${M}/kill-switch`, { params: brand(tenantId, brandId), body: change }),
      );
    },
    async performance(tenantId, brandId, windowDays) {
      return unwrap(
        await client.GET(`${M}/performance`, {
          params: { ...brand(tenantId, brandId), query: { window: windowDays } },
        }),
      );
    },
    async listProposals(tenantId, brandId) {
      const page = unwrap(
        await client.GET(`${M}/proposals`, {
          params: { ...brand(tenantId, brandId), query: { limit: PAGE_SIZE } },
        }),
      );
      return { items: page.items, killSwitch: page.killSwitch };
    },
    async getProposal(tenantId, brandId, proposalId) {
      return unwrap(
        await client.GET(`${M}/proposals/{proposalId}`, {
          params: proposal(tenantId, brandId, proposalId),
        }),
      );
    },
    async decideProposal(tenantId, brandId, proposalId, decision, note) {
      const options = {
        params: proposal(tenantId, brandId, proposalId),
        body: note === undefined ? {} : { note },
      };
      return unwrap(
        decision === 'approve'
          ? await client.POST(`${M}/proposals/{proposalId}/approve`, options)
          : await client.POST(`${M}/proposals/{proposalId}/reject`, options),
      );
    },
    async markApplied(tenantId, brandId, proposalId, note) {
      return unwrap(
        await client.POST(`${M}/proposals/{proposalId}/mark-applied`, {
          params: proposal(tenantId, brandId, proposalId),
          body: { note },
        }),
      );
    },
  };
}
