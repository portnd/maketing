import type { Client } from 'openapi-fetch';
import { ApiProblem } from './problem';
import type { paths } from './schema';

/** The B2B pipeline API (ADR 0036) as the console uses it. */

type Json<P extends keyof paths, M extends keyof paths[P], S extends number> = paths[P][M] extends {
  responses: Record<S, { content: { 'application/json': infer T } }>;
}
  ? T
  : never;

type Body<P extends keyof paths, M extends keyof paths[P]> = paths[P][M] extends {
  requestBody?: { content: { 'application/json': infer T } };
}
  ? T
  : never;

type Query<P extends keyof paths, M extends keyof paths[P]> = paths[P][M] extends {
  parameters: { query?: infer Q };
}
  ? NonNullable<Q>
  : never;

const P = '/v1/tenants/{tenantId}/brands/{brandId}/pipeline' as const;

export type PipelineSettings = Json<`${typeof P}/icp`, 'get', 200>;
export type PipelineSettingsInput = Body<`${typeof P}/icp`, 'put'>;
export type Account = Json<`${typeof P}/accounts/{accountId}`, 'get', 200>;
export type NewAccount = Body<`${typeof P}/accounts`, 'post'>;
export type AccountChanges = Body<`${typeof P}/accounts/{accountId}`, 'patch'>;
export type Contact = Json<
  `${typeof P}/accounts/{accountId}/contacts`,
  'get',
  200
>['items'][number];
export type NewContact = Body<`${typeof P}/accounts/{accountId}/contacts`, 'post'>;
export type Deal = Json<`${typeof P}/deals/{dealId}`, 'get', 200>;
export type DealStage = Deal['stage'];
export type NewDeal = Body<`${typeof P}/deals`, 'post'>;
export type StageMove = Body<`${typeof P}/deals/{dealId}/stage`, 'post'>;
export type Forecast = Json<`${typeof P}/forecast`, 'get', 200>;
export type Outreach = Json<`${typeof P}/outreach/{draftId}`, 'get', 200>;
export type Proposal = Json<`${typeof P}/proposals/{proposalId}`, 'get', 200>;
export type AccountFilter = Pick<Query<`${typeof P}/accounts`, 'get'>, 'status'>;
export type DealFilter = Pick<Query<`${typeof P}/deals`, 'get'>, 'stage' | 'accountId'>;
export type OutreachFilter = Pick<Query<`${typeof P}/outreach`, 'get'>, 'status' | 'accountId'>;
export type ProposalFilter = Pick<Query<`${typeof P}/proposals`, 'get'>, 'status' | 'dealId'>;
export type Decision = Body<`${typeof P}/outreach/{draftId}/decision`, 'post'>;
export type ProposalOutcome = Body<`${typeof P}/proposals/{proposalId}/outcome`, 'post'>['outcome'];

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

export interface PipelineClient {
  readonly getSettings: (tenantId: string, brandId: string) => Promise<PipelineSettings>;
  readonly saveSettings: (
    tenantId: string,
    brandId: string,
    settings: PipelineSettingsInput,
  ) => Promise<PipelineSettings>;
  readonly listAccounts: (
    tenantId: string,
    brandId: string,
    filter?: AccountFilter,
  ) => Promise<readonly Account[]>;
  readonly createAccount: (
    tenantId: string,
    brandId: string,
    account: NewAccount,
  ) => Promise<Account>;
  readonly getAccount: (tenantId: string, brandId: string, accountId: string) => Promise<Account>;
  readonly updateAccount: (
    tenantId: string,
    brandId: string,
    accountId: string,
    changes: AccountChanges,
  ) => Promise<Account>;
  readonly listContacts: (
    tenantId: string,
    brandId: string,
    accountId: string,
  ) => Promise<readonly Contact[]>;
  readonly addContact: (
    tenantId: string,
    brandId: string,
    accountId: string,
    contact: NewContact,
  ) => Promise<Contact>;
  readonly optOutContact: (
    tenantId: string,
    brandId: string,
    contactId: string,
  ) => Promise<Contact>;
  readonly listDeals: (
    tenantId: string,
    brandId: string,
    filter?: DealFilter,
  ) => Promise<readonly Deal[]>;
  readonly createDeal: (tenantId: string, brandId: string, deal: NewDeal) => Promise<Deal>;
  readonly getDeal: (tenantId: string, brandId: string, dealId: string) => Promise<Deal>;
  readonly moveDealStage: (
    tenantId: string,
    brandId: string,
    dealId: string,
    move: StageMove,
  ) => Promise<Deal>;
  readonly forecast: (tenantId: string, brandId: string) => Promise<Forecast>;
  readonly listOutreach: (
    tenantId: string,
    brandId: string,
    filter?: OutreachFilter,
  ) => Promise<readonly Outreach[]>;
  readonly getOutreach: (tenantId: string, brandId: string, draftId: string) => Promise<Outreach>;
  readonly submitOutreach: (
    tenantId: string,
    brandId: string,
    draftId: string,
  ) => Promise<Outreach>;
  readonly decideOutreach: (
    tenantId: string,
    brandId: string,
    draftId: string,
    decision: Decision,
  ) => Promise<Outreach>;
  readonly markOutreachSent: (
    tenantId: string,
    brandId: string,
    draftId: string,
  ) => Promise<Outreach>;
  readonly listProposals: (
    tenantId: string,
    brandId: string,
    filter?: ProposalFilter,
  ) => Promise<readonly Proposal[]>;
  readonly getProposal: (
    tenantId: string,
    brandId: string,
    proposalId: string,
  ) => Promise<Proposal>;
  readonly submitProposal: (
    tenantId: string,
    brandId: string,
    proposalId: string,
  ) => Promise<Proposal>;
  readonly decideProposal: (
    tenantId: string,
    brandId: string,
    proposalId: string,
    decision: Decision,
  ) => Promise<Proposal>;
  readonly markProposalSent: (
    tenantId: string,
    brandId: string,
    proposalId: string,
  ) => Promise<Proposal>;
  readonly recordProposalOutcome: (
    tenantId: string,
    brandId: string,
    proposalId: string,
    outcome: ProposalOutcome,
  ) => Promise<Proposal>;
}

/** Plain functions over the typed client: safe to pass around unbound. */
export function createPipelineClient(client: Client<paths>): PipelineClient {
  const brand = (tenantId: string, brandId: string) => ({ path: { tenantId, brandId } });

  return {
    async getSettings(tenantId, brandId) {
      return unwrap(await client.GET(`${P}/icp`, { params: brand(tenantId, brandId) }));
    },
    async saveSettings(tenantId, brandId, settings) {
      return unwrap(
        await client.PUT(`${P}/icp`, { params: brand(tenantId, brandId), body: settings }),
      );
    },
    async listAccounts(tenantId, brandId, filter = {}) {
      const page = unwrap(
        await client.GET(`${P}/accounts`, {
          params: { ...brand(tenantId, brandId), query: { limit: PAGE_SIZE, ...filter } },
        }),
      );
      return page.items;
    },
    async createAccount(tenantId, brandId, account) {
      return unwrap(
        await client.POST(`${P}/accounts`, { params: brand(tenantId, brandId), body: account }),
      );
    },
    async getAccount(tenantId, brandId, accountId) {
      return unwrap(
        await client.GET(`${P}/accounts/{accountId}`, {
          params: { path: { tenantId, brandId, accountId } },
        }),
      );
    },
    async updateAccount(tenantId, brandId, accountId, changes) {
      return unwrap(
        await client.PATCH(`${P}/accounts/{accountId}`, {
          params: { path: { tenantId, brandId, accountId } },
          body: changes,
        }),
      );
    },
    async listContacts(tenantId, brandId, accountId) {
      const result = unwrap(
        await client.GET(`${P}/accounts/{accountId}/contacts`, {
          params: { path: { tenantId, brandId, accountId } },
        }),
      );
      return result.items;
    },
    async addContact(tenantId, brandId, accountId, contact) {
      return unwrap(
        await client.POST(`${P}/accounts/{accountId}/contacts`, {
          params: { path: { tenantId, brandId, accountId } },
          body: contact,
        }),
      );
    },
    async optOutContact(tenantId, brandId, contactId) {
      return unwrap(
        await client.POST(`${P}/contacts/{contactId}/opt-out`, {
          params: { path: { tenantId, brandId, contactId } },
        }),
      );
    },
    async listDeals(tenantId, brandId, filter = {}) {
      const page = unwrap(
        await client.GET(`${P}/deals`, {
          params: { ...brand(tenantId, brandId), query: { limit: PAGE_SIZE, ...filter } },
        }),
      );
      return page.items;
    },
    async createDeal(tenantId, brandId, deal) {
      return unwrap(
        await client.POST(`${P}/deals`, { params: brand(tenantId, brandId), body: deal }),
      );
    },
    async getDeal(tenantId, brandId, dealId) {
      return unwrap(
        await client.GET(`${P}/deals/{dealId}`, {
          params: { path: { tenantId, brandId, dealId } },
        }),
      );
    },
    async moveDealStage(tenantId, brandId, dealId, move) {
      return unwrap(
        await client.POST(`${P}/deals/{dealId}/stage`, {
          params: { path: { tenantId, brandId, dealId } },
          body: move,
        }),
      );
    },
    async forecast(tenantId, brandId) {
      return unwrap(await client.GET(`${P}/forecast`, { params: brand(tenantId, brandId) }));
    },
    async listOutreach(tenantId, brandId, filter = {}) {
      const page = unwrap(
        await client.GET(`${P}/outreach`, {
          params: { ...brand(tenantId, brandId), query: { limit: PAGE_SIZE, ...filter } },
        }),
      );
      return page.items;
    },
    async getOutreach(tenantId, brandId, draftId) {
      return unwrap(
        await client.GET(`${P}/outreach/{draftId}`, {
          params: { path: { tenantId, brandId, draftId } },
        }),
      );
    },
    async submitOutreach(tenantId, brandId, draftId) {
      return unwrap(
        await client.POST(`${P}/outreach/{draftId}/submission`, {
          params: { path: { tenantId, brandId, draftId } },
        }),
      );
    },
    async decideOutreach(tenantId, brandId, draftId, decision) {
      return unwrap(
        await client.POST(`${P}/outreach/{draftId}/decision`, {
          params: { path: { tenantId, brandId, draftId } },
          body: decision,
        }),
      );
    },
    async markOutreachSent(tenantId, brandId, draftId) {
      return unwrap(
        await client.POST(`${P}/outreach/{draftId}/sent`, {
          params: { path: { tenantId, brandId, draftId } },
        }),
      );
    },
    async listProposals(tenantId, brandId, filter = {}) {
      const page = unwrap(
        await client.GET(`${P}/proposals`, {
          params: { ...brand(tenantId, brandId), query: { limit: PAGE_SIZE, ...filter } },
        }),
      );
      return page.items;
    },
    async getProposal(tenantId, brandId, proposalId) {
      return unwrap(
        await client.GET(`${P}/proposals/{proposalId}`, {
          params: { path: { tenantId, brandId, proposalId } },
        }),
      );
    },
    async submitProposal(tenantId, brandId, proposalId) {
      return unwrap(
        await client.POST(`${P}/proposals/{proposalId}/submission`, {
          params: { path: { tenantId, brandId, proposalId } },
        }),
      );
    },
    async decideProposal(tenantId, brandId, proposalId, decision) {
      return unwrap(
        await client.POST(`${P}/proposals/{proposalId}/decision`, {
          params: { path: { tenantId, brandId, proposalId } },
          body: decision,
        }),
      );
    },
    async markProposalSent(tenantId, brandId, proposalId) {
      return unwrap(
        await client.POST(`${P}/proposals/{proposalId}/sent`, {
          params: { path: { tenantId, brandId, proposalId } },
        }),
      );
    },
    async recordProposalOutcome(tenantId, brandId, proposalId, outcome) {
      return unwrap(
        await client.POST(`${P}/proposals/{proposalId}/outcome`, {
          params: { path: { tenantId, brandId, proposalId } },
          body: { outcome },
        }),
      );
    },
  };
}
