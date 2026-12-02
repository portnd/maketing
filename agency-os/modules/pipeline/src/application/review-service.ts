import { AppError, err, ok, type Result } from '@agency-os/kernel';
import { ensureReachable } from '../domain/contact.js';
import { isOpenStage } from '../domain/deal.js';
import type { ContactId, DealId, OutreachDraftId, ProposalId } from '../domain/ids.js';
import {
  validateOutreachContent,
  type OutreachContentInput,
  type OutreachDraft,
} from '../domain/outreach.js';
import {
  ensureStillValid,
  recordOutcome,
  validateProposal,
  type Proposal,
  type ProposalInput,
  type ProposalOutcome,
} from '../domain/proposal.js';
import { markSent, recordDecision, submitForApproval, type Decision } from '../domain/review.js';
import type {
  BrandRef,
  OutreachFilter,
  Page,
  PageOf,
  PipelineTransaction,
  ProposalFilter,
} from './ports.js';
import {
  actorOf,
  audit,
  notFound,
  scopeOf,
  type Command,
  type PipelineServiceDependencies,
} from './records-service.js';

export interface DecisionInput {
  readonly decision: Decision;
  readonly note?: string | undefined;
}

export interface ReviewService {
  /** A draft for one contact; `CONFLICT` when the contact opted out. */
  draftOutreach(
    command: Command<{
      contactId: ContactId;
      dealId?: DealId | undefined;
      content: OutreachContentInput;
    }>,
  ): Promise<Result<OutreachDraft, AppError>>;
  getOutreach(ref: BrandRef, draftId: OutreachDraftId): Promise<Result<OutreachDraft, AppError>>;
  listOutreach(
    ref: BrandRef,
    filter: OutreachFilter,
    page: Page,
  ): Promise<Result<PageOf<OutreachDraft>, AppError>>;
  submitOutreach(
    command: Command<{ draftId: OutreachDraftId }>,
  ): Promise<Result<OutreachDraft, AppError>>;
  decideOutreach(
    command: Command<{ draftId: OutreachDraftId } & DecisionInput>,
  ): Promise<Result<OutreachDraft, AppError>>;
  markOutreachSent(
    command: Command<{ draftId: OutreachDraftId }>,
  ): Promise<Result<OutreachDraft, AppError>>;

  /** A proposal for an open deal, totals computed here. */
  draftProposal(
    command: Command<{ dealId: DealId; proposal: ProposalInput }>,
  ): Promise<Result<Proposal, AppError>>;
  getProposal(ref: BrandRef, proposalId: ProposalId): Promise<Result<Proposal, AppError>>;
  listProposals(
    ref: BrandRef,
    filter: ProposalFilter,
    page: Page,
  ): Promise<Result<PageOf<Proposal>, AppError>>;
  submitProposal(command: Command<{ proposalId: ProposalId }>): Promise<Result<Proposal, AppError>>;
  decideProposal(
    command: Command<{ proposalId: ProposalId } & DecisionInput>,
  ): Promise<Result<Proposal, AppError>>;
  markProposalSent(
    command: Command<{ proposalId: ProposalId }>,
  ): Promise<Result<Proposal, AppError>>;
  recordProposalOutcome(
    command: Command<{ proposalId: ProposalId; outcome: ProposalOutcome }>,
  ): Promise<Result<Proposal, AppError>>;
}

const DECIDED = { approve: 'approved', reject: 'rejected' } as const;

export function createReviewService(deps: PipelineServiceDependencies): ReviewService {
  /** The draft, locked for the rest of the transaction. */
  async function lockedOutreach(
    tx: PipelineTransaction,
    command: Command<{ draftId: OutreachDraftId }>,
  ): Promise<Result<OutreachDraft, AppError>> {
    const draft = await tx.store.findOutreach(command.brandId, command.draftId, 'update');
    return draft === undefined ? err(notFound('Outreach draft')) : ok(draft);
  }

  /** The draft's contact may still be contacted; its row is locked against a concurrent opt-out. */
  async function reachable(
    tx: PipelineTransaction,
    command: Command,
    contactId: ContactId,
  ): Promise<Result<void, AppError>> {
    const contact = await tx.store.findContact(command.brandId, contactId, 'share');
    /* v8 ignore next -- the composite foreign key keeps the contact of every draft. */
    if (contact === undefined) throw new Error(`Contact ${contactId} is missing`);
    return ensureReachable(contact);
  }

  async function lockedProposal(
    tx: PipelineTransaction,
    command: Command<{ proposalId: ProposalId }>,
  ): Promise<Result<Proposal, AppError>> {
    const proposal = await tx.store.findProposal(command.brandId, command.proposalId, 'update');
    return proposal === undefined ? err(notFound('Proposal')) : ok(proposal);
  }

  const target = {
    outreach: (id: string) => ({ type: 'pipeline_outreach_draft', id }),
    proposal: (id: string) => ({ type: 'pipeline_proposal', id }),
  };

  return {
    async draftOutreach(command) {
      const content = validateOutreachContent(command.content);
      if (!content.ok) return content;
      return deps.uow.run(scopeOf(command), async (tx) => {
        const contact = await tx.store.findContact(command.brandId, command.contactId, 'share');
        if (contact === undefined) return err(notFound('Contact'));
        const allowed = ensureReachable(contact);
        if (!allowed.ok) return allowed;
        if (command.dealId !== undefined) {
          const deal = await tx.store.findDeal(command.brandId, command.dealId);
          if (deal === undefined) return err(notFound('Deal'));
          if (deal.accountId !== contact.accountId) {
            return err(
              new AppError(
                'VALIDATION_FAILED',
                'Invalid outreach: the deal is with another account',
                {
                  details: { field: 'dealId' },
                },
              ),
            );
          }
        }
        const now = deps.clock.now();
        const draft: OutreachDraft = {
          ...content.value,
          id: deps.ids.next<'OutreachDraftId'>(),
          brandId: command.brandId,
          accountId: contact.accountId,
          contactId: contact.id,
          dealId: command.dealId ?? null,
          status: 'draft',
          approvalId: null,
          decidedBy: null,
          decidedAt: null,
          decisionNote: null,
          sentBy: null,
          sentAt: null,
          createdBy: actorOf(command),
          createdAt: now,
          updatedAt: now,
        };
        const inserted = await tx.store.insertOutreach(draft);
        if (!inserted.ok) return inserted;
        await audit(
          tx.effects,
          actorOf(command),
          now,
          'pipeline.outreach_drafted',
          target.outreach(draft.id),
          {
            contactId: draft.contactId,
            channel: draft.channel,
          },
        );
        return ok(draft);
      });
    },

    getOutreach: (ref, draftId) =>
      deps.uow.run({ tenantId: ref.tenantId }, async (tx) => {
        const draft = await tx.store.findOutreach(ref.brandId, draftId);
        return draft === undefined ? err(notFound('Outreach draft')) : ok(draft);
      }),

    async listOutreach(ref, filter, page) {
      if (!(await deps.brands.exists(ref))) return err(notFound('Brand'));
      return ok(
        await deps.uow.run({ tenantId: ref.tenantId }, (tx) =>
          tx.store.listOutreach(ref.brandId, filter, page),
        ),
      );
    },

    submitOutreach: (command) =>
      deps.uow.run(scopeOf(command), async (tx) => {
        const draft = await lockedOutreach(tx, command);
        if (!draft.ok) return draft;
        const now = deps.clock.now();
        const patch = submitForApproval(draft.value, now);
        if (!patch.ok) return patch;
        const allowed = await reachable(tx, command, draft.value.contactId);
        if (!allowed.ok) return allowed;
        const opened = await tx.approvals.open({
          kind: 'pipeline.outreach',
          subject: target.outreach(draft.value.id),
          requestedBy: actorOf(command),
          payload: {
            brandId: command.brandId,
            outreachDraftId: draft.value.id,
            accountId: draft.value.accountId,
            channel: draft.value.channel,
          },
        });
        if (!opened.ok) throw opened.error;
        const submitted = await saveOutreach(tx, {
          ...draft.value,
          ...patch.value,
          approvalId: opened.value.approvalId,
        });
        await audit(
          tx.effects,
          actorOf(command),
          now,
          'pipeline.outreach_submitted',
          target.outreach(submitted.id),
          {
            approvalId: opened.value.approvalId,
          },
        );
        return ok(submitted);
      }),

    decideOutreach: (command) =>
      deps.uow.run(scopeOf(command), async (tx) => {
        const draft = await lockedOutreach(tx, command);
        if (!draft.ok) return draft;
        const now = deps.clock.now();
        const patch = recordDecision(
          draft.value,
          { decision: command.decision, by: command.userId, note: command.note },
          now,
        );
        if (!patch.ok) return patch;
        if (command.decision === 'approve') {
          const allowed = await reachable(tx, command, draft.value.contactId);
          if (!allowed.ok) return allowed;
        }
        const decided = await tx.approvals.decide({
          approvalId: requiredApproval(draft.value),
          kind: 'pipeline.outreach',
          decision: command.decision,
          decidedBy: command.userId,
          note: command.note,
        });
        if (!decided.ok) return decided;
        const updated = await saveOutreach(tx, { ...draft.value, ...patch.value });
        await audit(
          tx.effects,
          actorOf(command),
          now,
          `pipeline.outreach_${DECIDED[command.decision]}`,
          target.outreach(updated.id),
          { approvalId: requiredApproval(updated) },
        );
        return ok(updated);
      }),

    markOutreachSent: (command) =>
      deps.uow.run(scopeOf(command), async (tx) => {
        const draft = await lockedOutreach(tx, command);
        if (!draft.ok) return draft;
        const now = deps.clock.now();
        const patch = markSent(draft.value, command.userId, now);
        if (!patch.ok) return patch;
        const allowed = await reachable(tx, command, draft.value.contactId);
        if (!allowed.ok) return allowed;
        const sent = await saveOutreach(tx, { ...draft.value, ...patch.value });
        await audit(
          tx.effects,
          actorOf(command),
          now,
          'pipeline.outreach_sent',
          target.outreach(sent.id),
          {
            channel: sent.channel,
          },
        );
        return ok(sent);
      }),

    async draftProposal(command) {
      const now = deps.clock.now();
      const valid = validateProposal(command.proposal, now);
      if (!valid.ok) return valid;
      return deps.uow.run(scopeOf(command), async (tx) => {
        const deal = await tx.store.findDeal(command.brandId, command.dealId, 'update');
        if (deal === undefined) return err(notFound('Deal'));
        if (!isOpenStage(deal.stage)) {
          return err(
            new AppError('CONFLICT', `The deal is ${deal.stage}; proposals are for open deals`, {
              details: { stage: deal.stage },
            }),
          );
        }
        const proposal: Proposal = {
          ...valid.value,
          id: deps.ids.next<'ProposalId'>(),
          brandId: command.brandId,
          dealId: deal.id,
          currency: deal.currency,
          status: 'draft',
          approvalId: null,
          decidedBy: null,
          decidedAt: null,
          decisionNote: null,
          sentBy: null,
          sentAt: null,
          outcomeAt: null,
          createdBy: actorOf(command),
          createdAt: now,
          updatedAt: now,
        };
        const inserted = await tx.store.insertProposal(proposal);
        if (!inserted.ok) return inserted;
        await audit(
          tx.effects,
          actorOf(command),
          now,
          'pipeline.proposal_drafted',
          target.proposal(proposal.id),
          {
            dealId: deal.id,
            currency: proposal.currency,
            totalMinor: proposal.totalMinor,
          },
        );
        return ok(proposal);
      });
    },

    getProposal: (ref, proposalId) =>
      deps.uow.run({ tenantId: ref.tenantId }, async (tx) => {
        const proposal = await tx.store.findProposal(ref.brandId, proposalId);
        return proposal === undefined ? err(notFound('Proposal')) : ok(proposal);
      }),

    async listProposals(ref, filter, page) {
      if (!(await deps.brands.exists(ref))) return err(notFound('Brand'));
      return ok(
        await deps.uow.run({ tenantId: ref.tenantId }, (tx) =>
          tx.store.listProposals(ref.brandId, filter, page),
        ),
      );
    },

    submitProposal: (command) =>
      deps.uow.run(scopeOf(command), async (tx) => {
        const proposal = await lockedProposal(tx, command);
        if (!proposal.ok) return proposal;
        const now = deps.clock.now();
        const patch = submitForApproval(proposal.value, now);
        if (!patch.ok) return patch;
        const valid = ensureStillValid(proposal.value, now);
        if (!valid.ok) return valid;
        const opened = await tx.approvals.open({
          kind: 'pipeline.proposal',
          subject: target.proposal(proposal.value.id),
          requestedBy: actorOf(command),
          payload: {
            brandId: command.brandId,
            proposalId: proposal.value.id,
            dealId: proposal.value.dealId,
            currency: proposal.value.currency,
            totalMinor: proposal.value.totalMinor,
            validUntil: proposal.value.validUntil,
          },
        });
        if (!opened.ok) throw opened.error;
        const submitted = await tx.store.updateProposal({
          ...proposal.value,
          ...patch.value,
          approvalId: opened.value.approvalId,
        });
        await audit(
          tx.effects,
          actorOf(command),
          now,
          'pipeline.proposal_submitted',
          target.proposal(submitted.id),
          {
            approvalId: opened.value.approvalId,
          },
        );
        return ok(submitted);
      }),

    decideProposal: (command) =>
      deps.uow.run(scopeOf(command), async (tx) => {
        const proposal = await lockedProposal(tx, command);
        if (!proposal.ok) return proposal;
        const now = deps.clock.now();
        const patch = recordDecision(
          proposal.value,
          { decision: command.decision, by: command.userId, note: command.note },
          now,
        );
        if (!patch.ok) return patch;
        if (command.decision === 'approve') {
          const valid = ensureStillValid(proposal.value, now);
          if (!valid.ok) return valid;
        }
        const decided = await tx.approvals.decide({
          approvalId: requiredApproval(proposal.value),
          kind: 'pipeline.proposal',
          decision: command.decision,
          decidedBy: command.userId,
          note: command.note,
        });
        if (!decided.ok) return decided;
        const updated = await tx.store.updateProposal({ ...proposal.value, ...patch.value });
        await audit(
          tx.effects,
          actorOf(command),
          now,
          `pipeline.proposal_${DECIDED[command.decision]}`,
          target.proposal(updated.id),
          { approvalId: requiredApproval(updated) },
        );
        return ok(updated);
      }),

    markProposalSent: (command) =>
      deps.uow.run(scopeOf(command), async (tx) => {
        const proposal = await lockedProposal(tx, command);
        if (!proposal.ok) return proposal;
        const now = deps.clock.now();
        const patch = markSent(proposal.value, command.userId, now);
        if (!patch.ok) return patch;
        const valid = ensureStillValid(proposal.value, now);
        if (!valid.ok) return valid;
        const sent = await tx.store.updateProposal({ ...proposal.value, ...patch.value });
        await audit(
          tx.effects,
          actorOf(command),
          now,
          'pipeline.proposal_sent',
          target.proposal(sent.id),
          {
            dealId: sent.dealId,
          },
        );
        return ok(sent);
      }),

    recordProposalOutcome: (command) =>
      deps.uow.run(scopeOf(command), async (tx) => {
        const proposal = await lockedProposal(tx, command);
        if (!proposal.ok) return proposal;
        const now = deps.clock.now();
        const outcome = recordOutcome(proposal.value, command.outcome, now);
        if (!outcome.ok) return outcome;
        const answered = await tx.store.updateProposal(outcome.value);
        await audit(
          tx.effects,
          actorOf(command),
          now,
          'pipeline.proposal_outcome_recorded',
          target.proposal(answered.id),
          { outcome: command.outcome, dealId: answered.dealId },
        );
        return ok(answered);
      }),
  };
}

/** Submitted items always carry their approval request (the table's CHECK guarantees it). */
function requiredApproval(item: {
  readonly id: string;
  readonly approvalId: string | null;
}): string {
  /* v8 ignore next 3 -- unreachable: pending_approval and later always have an approval id. */
  if (item.approvalId === null) {
    throw new Error(`Item ${item.id} has no approval request`);
  }
  return item.approvalId;
}

async function saveOutreach(tx: PipelineTransaction, draft: OutreachDraft): Promise<OutreachDraft> {
  const saved = await tx.store.updateOutreach(draft);
  // The database refuses a draft towards an opted-out contact; the checks above ran first, so
  // reaching this means a concurrent opt-out won: roll everything back.
  if (!saved.ok) throw saved.error;
  return saved.value;
}
