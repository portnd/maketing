import {
  createApprovalsService,
  createScopedApprovalsUnitOfWork,
  type ApprovalId,
} from '@agency-os/approvals';
import type { BrandBrainService } from '@agency-os/brand-brain';
import type { ScopedTransaction } from '@agency-os/db';
import { map, ok, type Clock, type IdGenerator } from '@agency-os/kernel';
import {
  PIPELINE_APPROVAL_KINDS,
  type Account,
  type AccountId,
  type ApprovalGateway,
  type BrandDirectory,
  type BrandId,
  type Contact,
  type ContactId,
  type Deal,
  type DealId,
  type OfferCatalog,
  type OutreachDraft,
  type OutreachDraftId,
  type PageOf,
  type PipelineScope,
  type PipelineService,
  type PipelineSettings,
  type Proposal,
  type ProposalId,
} from '@agency-os/pipeline';
import type {
  AccountDto,
  ContactDto,
  DealDto,
  IdPage,
  OutreachDto,
  PipelinePort,
  PipelineSettingsDto,
  ProposalDto,
  ReviewDto,
  TenantAccessScope,
} from '../ports.js';

/**
 * The B2B pipeline in the composition root (ADR 0036): the HTTP port over the pipeline
 * service, and the pipeline's ports onto other modules' public services (Brand Brain for the
 * brand and its offers, approvals inside the pipeline's own transaction).
 */

const optional = <K extends string, V>(key: K, value: V | null): Partial<Record<K, V>> =>
  value === null ? {} : ({ [key]: value } as Partial<Record<K, V>>);

const iso = (date: Date | null): string | null => (date === null ? null : date.toISOString());

export function toSettingsDto(
  settings: PipelineSettings & { readonly configured: boolean },
): PipelineSettingsDto {
  return {
    configured: settings.configured,
    icp: {
      industries: [...settings.icp.industries],
      sizeBands: [...settings.icp.sizeBands],
      regions: [...settings.icp.regions],
      roles: [...settings.icp.roles],
      ...optional('notes', settings.icp.notes),
    },
    stageProbabilities: settings.stageProbabilities,
  };
}

export function toAccountDto(account: Account): AccountDto {
  return {
    id: account.id,
    name: account.name,
    ...optional('website', account.website),
    ...optional('industry', account.industry),
    ...optional('sizeBand', account.sizeBand),
    ...optional('region', account.region),
    ...optional('fitScore', account.fitScore),
    ...optional('fitReason', account.fitReason),
    status: account.status,
    source: account.source,
    ...optional('sourceNote', account.sourceNote),
    createdAt: account.createdAt.toISOString(),
    updatedAt: account.updatedAt.toISOString(),
  };
}

export function toContactDto(contact: Contact): ContactDto {
  return {
    id: contact.id,
    accountId: contact.accountId,
    fullName: contact.fullName,
    ...optional('role', contact.role),
    ...optional('email', contact.email),
    ...optional('phone', contact.phone),
    source: contact.source,
    ...optional('sourceNote', contact.sourceNote),
    optedOut: contact.optedOut,
    ...optional('optedOutAt', iso(contact.optedOutAt)),
    createdAt: contact.createdAt.toISOString(),
  };
}

export function toDealDto(deal: Deal): DealDto {
  return {
    id: deal.id,
    accountId: deal.accountId,
    title: deal.title,
    ...optional('offerText', deal.offerText),
    ...optional('offerName', deal.offerName),
    valueMinor: deal.valueMinor,
    currency: deal.currency,
    stage: deal.stage,
    ...optional('expectedCloseDate', deal.expectedCloseDate),
    ...optional('lostReason', deal.lostReason),
    ...optional('lostNote', deal.lostNote),
    stageChangedAt: deal.stageChangedAt.toISOString(),
    createdAt: deal.createdAt.toISOString(),
    updatedAt: deal.updatedAt.toISOString(),
  };
}

function reviewDto(item: OutreachDraft | Proposal): ReviewDto {
  return {
    ...optional('approvalId', item.approvalId),
    ...optional('decidedBy', item.decidedBy),
    ...optional('decidedAt', iso(item.decidedAt)),
    ...optional('decisionNote', item.decisionNote),
    ...optional('sentBy', item.sentBy),
    ...optional('sentAt', iso(item.sentAt)),
    createdBy: item.createdBy,
    createdAt: item.createdAt.toISOString(),
    updatedAt: item.updatedAt.toISOString(),
  };
}

export function toOutreachDto(draft: OutreachDraft): OutreachDto {
  return {
    id: draft.id,
    accountId: draft.accountId,
    contactId: draft.contactId,
    ...optional('dealId', draft.dealId),
    channel: draft.channel,
    ...optional('subject', draft.subject),
    body: draft.body,
    status: draft.status,
    ...reviewDto(draft),
  };
}

export function toProposalDto(proposal: Proposal): ProposalDto {
  return {
    id: proposal.id,
    dealId: proposal.dealId,
    title: proposal.title,
    currency: proposal.currency,
    lines: proposal.lines.map((line) => ({ ...line })),
    subtotalMinor: proposal.subtotalMinor,
    discountMinor: proposal.discountMinor,
    vatRateBp: proposal.vatRateBp,
    vatMinor: proposal.vatMinor,
    totalMinor: proposal.totalMinor,
    validUntil: proposal.validUntil,
    bodyMarkdown: proposal.bodyMarkdown,
    status: proposal.status,
    ...optional('outcomeAt', iso(proposal.outcomeAt)),
    ...reviewDto(proposal),
  };
}

function toIdPage<T, V>(page: PageOf<T>, view: (item: T) => V): IdPage<V> {
  return {
    items: page.items.map(view),
    ...(page.nextAfter !== undefined && { nextAfter: page.nextAfter }),
  };
}

/** Route params are validated UUIDs; the database compares them as uuid anyway. */
const lower = (value: string): string => value.toLowerCase();

/** Adapts the pipeline service to the HTTP layer's port. */
export function createPipelineAdapter(service: PipelineService): PipelinePort {
  const ref = (scope: TenantAccessScope, brandId: string) => ({
    tenantId: scope.tenantId,
    brandId: lower(brandId) as BrandId,
  });
  const command = (scope: TenantAccessScope, brandId: string) => ({
    ...ref(scope, brandId),
    userId: scope.userId,
  });

  return {
    getSettings: async (scope, brandId) =>
      map(await service.getSettings(ref(scope, brandId)), toSettingsDto),

    saveSettings: async (scope, brandId, settings) =>
      map(await service.saveSettings({ ...command(scope, brandId), settings }), (saved) =>
        toSettingsDto({ ...saved, configured: true }),
      ),

    listAccounts: async (scope, brandId, filter, page) =>
      map(await service.listAccounts(ref(scope, brandId), filter, page), (value) =>
        toIdPage(value, toAccountDto),
      ),

    createAccount: async (scope, brandId, account) =>
      map(await service.createAccount({ ...command(scope, brandId), account }), toAccountDto),

    getAccount: async (scope, brandId, accountId) =>
      map(
        await service.getAccount(ref(scope, brandId), lower(accountId) as AccountId),
        toAccountDto,
      ),

    updateAccount: async (scope, brandId, accountId, changes) =>
      map(
        await service.updateAccount({
          ...command(scope, brandId),
          accountId: lower(accountId) as AccountId,
          changes,
        }),
        toAccountDto,
      ),

    listContacts: async (scope, brandId, accountId) =>
      map(
        await service.listContacts(ref(scope, brandId), lower(accountId) as AccountId),
        (contacts) => contacts.map(toContactDto),
      ),

    addContact: async (scope, brandId, accountId, contact) =>
      map(
        await service.addContact({
          ...command(scope, brandId),
          accountId: lower(accountId) as AccountId,
          contact,
        }),
        toContactDto,
      ),

    optOutContact: async (scope, brandId, contactId) =>
      map(
        await service.optOutContact({
          ...command(scope, brandId),
          contactId: lower(contactId) as ContactId,
        }),
        toContactDto,
      ),

    listDeals: async (scope, brandId, filter, page) =>
      map(
        await service.listDeals(
          ref(scope, brandId),
          {
            stage: filter.stage,
            accountId:
              filter.accountId === undefined ? undefined : (lower(filter.accountId) as AccountId),
          },
          page,
        ),
        (value) => toIdPage(value, toDealDto),
      ),

    createDeal: async (scope, brandId, deal) =>
      map(
        await service.createDeal({
          ...command(scope, brandId),
          deal: { ...deal, accountId: lower(deal.accountId) as AccountId },
        }),
        toDealDto,
      ),

    getDeal: async (scope, brandId, dealId) =>
      map(await service.getDeal(ref(scope, brandId), lower(dealId) as DealId), toDealDto),

    updateDeal: async (scope, brandId, dealId, changes) =>
      map(
        await service.updateDeal({
          ...command(scope, brandId),
          dealId: lower(dealId) as DealId,
          changes,
        }),
        toDealDto,
      ),

    moveDealStage: async (scope, brandId, dealId, move) =>
      map(
        await service.moveDealStage({
          ...command(scope, brandId),
          dealId: lower(dealId) as DealId,
          move,
        }),
        toDealDto,
      ),

    forecast: async (scope, brandId) =>
      map(await service.forecast(ref(scope, brandId)), (forecast) => ({
        asOf: forecast.asOf,
        currencies: forecast.currencies.map((currency) => ({
          ...currency,
          months: currency.months.map((month) => ({ ...month })),
        })),
      })),

    listOutreach: async (scope, brandId, filter, page) =>
      map(
        await service.listOutreach(
          ref(scope, brandId),
          {
            status: filter.status,
            accountId:
              filter.accountId === undefined ? undefined : (lower(filter.accountId) as AccountId),
          },
          page,
        ),
        (value) => toIdPage(value, toOutreachDto),
      ),

    draftOutreach: async (scope, brandId, draft) =>
      map(
        await service.draftOutreach({
          ...command(scope, brandId),
          contactId: lower(draft.contactId) as ContactId,
          dealId: draft.dealId === undefined ? undefined : (lower(draft.dealId) as DealId),
          content: { channel: draft.channel, subject: draft.subject, body: draft.body },
        }),
        toOutreachDto,
      ),

    getOutreach: async (scope, brandId, draftId) =>
      map(
        await service.getOutreach(ref(scope, brandId), lower(draftId) as OutreachDraftId),
        toOutreachDto,
      ),

    submitOutreach: async (scope, brandId, draftId) =>
      map(
        await service.submitOutreach({
          ...command(scope, brandId),
          draftId: lower(draftId) as OutreachDraftId,
        }),
        toOutreachDto,
      ),

    decideOutreach: async (scope, brandId, draftId, decision) =>
      map(
        await service.decideOutreach({
          ...command(scope, brandId),
          draftId: lower(draftId) as OutreachDraftId,
          decision: decision.decision,
          note: decision.note,
        }),
        toOutreachDto,
      ),

    markOutreachSent: async (scope, brandId, draftId) =>
      map(
        await service.markOutreachSent({
          ...command(scope, brandId),
          draftId: lower(draftId) as OutreachDraftId,
        }),
        toOutreachDto,
      ),

    listProposals: async (scope, brandId, filter, page) =>
      map(
        await service.listProposals(
          ref(scope, brandId),
          {
            status: filter.status,
            dealId: filter.dealId === undefined ? undefined : (lower(filter.dealId) as DealId),
          },
          page,
        ),
        (value) => toIdPage(value, toProposalDto),
      ),

    draftProposal: async (scope, brandId, { dealId, ...proposal }) =>
      map(
        await service.draftProposal({
          ...command(scope, brandId),
          dealId: lower(dealId) as DealId,
          proposal,
        }),
        toProposalDto,
      ),

    getProposal: async (scope, brandId, proposalId) =>
      map(
        await service.getProposal(ref(scope, brandId), lower(proposalId) as ProposalId),
        toProposalDto,
      ),

    submitProposal: async (scope, brandId, proposalId) =>
      map(
        await service.submitProposal({
          ...command(scope, brandId),
          proposalId: lower(proposalId) as ProposalId,
        }),
        toProposalDto,
      ),

    decideProposal: async (scope, brandId, proposalId, decision) =>
      map(
        await service.decideProposal({
          ...command(scope, brandId),
          proposalId: lower(proposalId) as ProposalId,
          decision: decision.decision,
          note: decision.note,
        }),
        toProposalDto,
      ),

    markProposalSent: async (scope, brandId, proposalId) =>
      map(
        await service.markProposalSent({
          ...command(scope, brandId),
          proposalId: lower(proposalId) as ProposalId,
        }),
        toProposalDto,
      ),

    recordProposalOutcome: async (scope, brandId, proposalId, outcome) =>
      map(
        await service.recordProposalOutcome({
          ...command(scope, brandId),
          proposalId: lower(proposalId) as ProposalId,
          outcome,
        }),
        toProposalDto,
      ),
  };
}

/** Whether the tenant has the brand, through Brand Brain's public service. */
export function createBrandDirectory(
  brandBrain: Pick<BrandBrainService, 'getBrand'>,
): BrandDirectory {
  return {
    async exists(ref) {
      const brand = await brandBrain.getBrand({
        tenantId: ref.tenantId,
        brandId: ref.brandId,
      });
      return brand.ok;
    },
  };
}

/** Offer names of the approved Brand Profile; null when no profile is approved. */
export function createOfferCatalog(
  brandBrain: Pick<BrandBrainService, 'getApprovedProfile'>,
): OfferCatalog {
  return {
    async offerNames(ref) {
      const approved = await brandBrain.getApprovedProfile({
        tenantId: ref.tenantId,
        brandId: ref.brandId,
      });
      return approved.ok ? approved.value.profile.offers.map((offer) => offer.name) : null;
    },
  };
}

/**
 * The approvals module bound to the pipeline's transaction: the request and the draft or
 * proposal it is about commit together. Pipeline kinds are decided only here (the generic
 * decision route refuses them), so `pipeline.approve` is the permission that decides them.
 */
export function createPipelineApprovals(deps: {
  readonly ids: IdGenerator;
  readonly clock: Clock;
}): (trx: ScopedTransaction, scope: PipelineScope) => ApprovalGateway {
  return (trx, scope) => {
    const approvals = createApprovalsService({
      uow: createScopedApprovalsUnitOfWork(trx, scope, deps.ids),
      ids: deps.ids,
      clock: deps.clock,
      moduleDecidedKinds: PIPELINE_APPROVAL_KINDS,
    });
    return {
      async open(request) {
        const opened = await approvals.request({ tenantId: scope.tenantId, ...request });
        return map(opened, (approval) => ({ approvalId: approval.id }));
      },
      async decide(decision) {
        const decided = await approvals.decide({
          tenantId: scope.tenantId,
          approvalId: decision.approvalId as ApprovalId,
          decision: decision.decision,
          decidedBy: decision.decidedBy,
          kind: decision.kind,
          ...(decision.note !== undefined && { note: decision.note }),
        });
        return decided.ok ? ok(undefined) : decided;
      },
    };
  };
}
