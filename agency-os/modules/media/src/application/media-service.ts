import {
  AppError,
  err,
  expectOk,
  ok,
  type Clock,
  type IdGenerator,
  type JsonObject,
  type Result,
  type UserId,
} from '@agency-os/kernel';
import {
  asSeenAt,
  assessProposal,
  changeInputs,
  checkDeletable,
  createProposal,
  decideProposal,
  expireIfDue,
  markApplied,
  reviseDraft,
  submitProposal,
  validateProposalInput,
  type Assessment,
  type BudgetProposal,
  type ProposalInput,
} from '../domain/budget-proposal.js';
import {
  applySettings,
  changedSettings,
  changeKillSwitch,
  UNCONFIGURED_GUARDRAILS,
  validateGuardrailSettings,
  type GuardrailSettingsInput,
  type Guardrails,
  type KillSwitch,
  type KillSwitchState,
} from '../domain/guardrails.js';
import type { Actor, BudgetProposalId } from '../domain/ids.js';
import { addDays, bangkokDate } from '../domain/local-date.js';
import {
  buildPerformanceView,
  viewRange,
  type PerformanceView,
  type WindowDays,
} from '../domain/performance.js';
import type {
  BrandRef,
  BrandSource,
  MediaTransaction,
  MediaUnitOfWork,
  PerformanceSource,
  ProposalListQuery,
  ProposalRef,
} from './ports.js';

export const MAX_LIST_LIMIT = 100;

export interface MediaServiceDependencies {
  readonly uow: MediaUnitOfWork;
  readonly brands: BrandSource;
  readonly performance: PerformanceSource;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

export interface PerformanceReport {
  readonly view: PerformanceView;
  readonly guardrails: Guardrails;
}

export interface ProposalPreview {
  readonly view: PerformanceView;
  readonly assessment: Assessment;
  readonly guardrails: Guardrails;
}

/** A proposal with what decides its next steps: the brand's kill switch and the time read. */
export interface ProposalDetails {
  readonly proposal: BudgetProposal;
  readonly killSwitch: KillSwitch;
  readonly now: Date;
}

export interface ProposalPage {
  readonly items: readonly BudgetProposal[];
  /** Present when another page may follow: pass it back as `before`. */
  readonly nextBefore?: BudgetProposalId;
  readonly killSwitch: KillSwitch;
  readonly now: Date;
}

type Drafting = BrandRef & {
  readonly windowDays: WindowDays;
  readonly input: ProposalInput;
  readonly actor: Actor;
};
type Deciding = ProposalRef & { readonly userId: UserId; readonly note?: string | undefined };

export interface MediaService {
  getGuardrails(ref: BrandRef): Promise<Result<Guardrails, AppError>>;
  updateGuardrails(
    command: BrandRef & { readonly settings: GuardrailSettingsInput; readonly userId: UserId },
  ): Promise<Result<Guardrails, AppError>>;
  /** Stops or resumes; recorded only (v1 does not write to an ad platform). */
  setKillSwitch(
    command: BrandRef & {
      readonly state: KillSwitchState;
      readonly reason: string;
      readonly userId: UserId;
    },
  ): Promise<Result<Guardrails, AppError>>;
  performance(
    query: BrandRef & { readonly windowDays: WindowDays },
  ): Promise<Result<PerformanceReport, AppError>>;
  /** Checks a proposal without saving it: the changes resolved, projections and violations. */
  previewProposal(command: Omit<Drafting, 'actor'>): Promise<Result<ProposalPreview, AppError>>;
  draftProposal(command: Drafting): Promise<Result<ProposalDetails, AppError>>;
  updateProposal(
    command: Drafting & { readonly proposalId: BudgetProposalId },
  ): Promise<Result<ProposalDetails, AppError>>;
  deleteProposal(command: ProposalRef & { readonly actor: Actor }): Promise<Result<void, AppError>>;
  getProposal(ref: ProposalRef): Promise<Result<ProposalDetails, AppError>>;
  listProposals(
    query: BrandRef & Omit<ProposalListQuery, 'now'>,
  ): Promise<Result<ProposalPage, AppError>>;
  submitProposal(
    command: ProposalRef & { readonly actor: Actor },
  ): Promise<Result<ProposalDetails, AppError>>;
  approveProposal(command: Deciding): Promise<Result<ProposalDetails, AppError>>;
  rejectProposal(command: Deciding): Promise<Result<ProposalDetails, AppError>>;
  markApplied(
    command: ProposalRef & { readonly userId: UserId; readonly note: string },
  ): Promise<Result<ProposalDetails, AppError>>;
}

const notFound = (what: string) => new AppError('NOT_FOUND', `${what} not found`);
const proposalTarget = (proposal: BudgetProposal) => ({
  type: 'media_budget_proposal',
  id: proposal.id,
});
const brandTarget = (ref: BrandRef) => ({ type: 'brand', id: ref.brandId });

/** Audit and outbox metadata name the proposal, never its rationale or notes (free text). */
const proposalIds = (proposal: BudgetProposal): JsonObject => ({
  proposalId: proposal.id,
  brandId: proposal.brandId,
});

/** What the audit keeps of a proposal's money: per campaign, the budgets (no names, no text). */
function changeSummary(proposal: BudgetProposal): JsonObject {
  return {
    windowDays: proposal.windowDays,
    asOf: proposal.snapshot.asOf,
    changes: proposal.changes.map((change) => ({
      campaignId: change.campaignId,
      currency: change.currency,
      currentDailyBudgetMinor: change.currentDailyBudgetMinor,
      proposedDailyBudgetMinor: change.proposedDailyBudgetMinor,
    })),
  };
}

const SYSTEM: Actor = { type: 'system', id: 'media' };

function invalidLimit(): AppError {
  return new AppError('VALIDATION_FAILED', 'Invalid page size', { details: { field: 'limit' } });
}

export function createMediaService(deps: MediaServiceDependencies): MediaService {
  const scopeOf = (ref: BrandRef, userId?: UserId) => ({
    tenantId: ref.tenantId,
    ...(userId !== undefined && { userId }),
  });

  async function brandMissing(ref: BrandRef): Promise<boolean> {
    return !(await deps.brands.brandExists(ref));
  }

  /** The view for the window ending yesterday (Bangkok): today's numbers are still arriving. */
  async function buildView(
    ref: BrandRef,
    windowDays: WindowDays,
  ): Promise<Result<PerformanceView, AppError>> {
    const asOf = addDays(bangkokDate(deps.clock.now()), -1);
    const source = await deps.performance.campaignDays(ref, viewRange(asOf, windowDays));
    return buildPerformanceView({
      asOf,
      windowDays,
      rows: source.rows,
      complete: source.complete,
    });
  }

  /** Persists a due proposal as expired (with its approval), audited, in the caller's transaction. */
  async function persistExpiry(
    tx: MediaTransaction,
    expired: BudgetProposal,
    now: Date,
  ): Promise<AppError> {
    await tx.proposals.update(expired);
    if (expired.submission !== null) {
      expectOk(await tx.approvals.expire(expired.submission.approvalId));
    }
    expectOk(
      await tx.effects.audit({
        occurredAt: now,
        actor: SYSTEM,
        action: 'media.proposal_expired',
        target: proposalTarget(expired),
        metadata: proposalIds(expired),
      }),
    );
    expectOk(
      await tx.effects.publish({
        aggregateType: 'media_budget_proposal',
        aggregateId: expired.id,
        eventType: 'media.proposal_expired',
        payload: proposalIds(expired),
        occurredAt: now,
      }),
    );
    return new AppError('CONFLICT', 'The proposal has expired', {
      details: { reason: 'proposal_expired', status: 'expired' },
    });
  }

  /**
   * Loads a proposal for a decision or a manual application, locked. A due proposal is expired
   * here (the transaction still commits) and the step refused.
   */
  async function openForStep(
    tx: MediaTransaction,
    ref: ProposalRef,
  ): Promise<Result<{ proposal: BudgetProposal; now: Date }, AppError>> {
    const proposal = await tx.proposals.findForUpdate(ref.brandId, ref.proposalId);
    if (!proposal) return err(notFound('Budget proposal'));
    const now = deps.clock.now();
    const expired = expireIfDue(proposal, now);
    if (expired !== undefined) return err(await persistExpiry(tx, expired, now));
    return ok({ proposal, now });
  }

  async function recordMove(
    tx: MediaTransaction,
    moved: BudgetProposal,
    action: string,
    actor: Actor,
    now: Date,
    metadata: JsonObject = {},
  ): Promise<BudgetProposal> {
    const stored = await tx.proposals.update(moved);
    const approvalId = moved.submission?.approvalId;
    expectOk(
      await tx.effects.audit({
        occurredAt: now,
        actor,
        action,
        target: proposalTarget(moved),
        metadata: {
          ...proposalIds(moved),
          status: moved.status,
          ...(approvalId !== undefined && { approvalId }),
          ...metadata,
        },
      }),
    );
    expectOk(
      await tx.effects.publish({
        aggregateType: 'media_budget_proposal',
        aggregateId: moved.id,
        eventType: action,
        payload: { ...proposalIds(moved), ...(approvalId !== undefined && { approvalId }) },
        occurredAt: now,
      }),
    );
    return stored;
  }

  function decide(command: Deciding, decision: 'approve' | 'reject') {
    const actor: Actor = { type: 'user', id: command.userId };
    return deps.uow.run(
      scopeOf(command, command.userId),
      async (tx): Promise<Result<ProposalDetails, AppError>> => {
        // Guardrails before the proposal, in every step: one lock order, no deadlock.
        const guardrails =
          (await tx.guardrails.findForShare(command.brandId)) ?? UNCONFIGURED_GUARDRAILS;
        const opened = await openForStep(tx, command);
        if (!opened.ok) return opened;
        const { proposal, now } = opened.value;
        const assessment =
          decision === 'approve'
            ? assessProposal(
                { changes: changeInputs(proposal), rationale: proposal.rationale },
                guardrails,
                proposal.snapshot,
              )
            : undefined;
        const moved = decideProposal(
          proposal,
          { decision, by: command.userId, note: command.note, assessment },
          now,
        );
        if (!moved.ok) return moved;
        /* v8 ignore next 3 -- pending_approval always has a submission (domain rule and CHECK). */
        if (proposal.submission === null) {
          throw new Error(`Budget proposal ${proposal.id} is pending without an approval`);
        }
        const decided = await tx.approvals.decide({
          approvalId: proposal.submission.approvalId,
          decision,
          by: command.userId,
          note: moved.value.decision?.note ?? undefined,
        });
        if (!decided.ok) return decided;
        const stored = await recordMove(
          tx,
          moved.value,
          decision === 'approve' ? 'media.proposal_approved' : 'media.proposal_rejected',
          actor,
          now,
          decision === 'approve' ? changeSummary(moved.value) : {},
        );
        return ok({ proposal: stored, killSwitch: guardrails.killSwitch, now });
      },
    );
  }

  return {
    async getGuardrails(ref) {
      if (await brandMissing(ref)) return err(notFound('Brand'));
      const stored = await deps.uow.run(scopeOf(ref), (tx) => tx.guardrails.find(ref.brandId));
      return ok(stored ?? UNCONFIGURED_GUARDRAILS);
    },

    async updateGuardrails(command) {
      const settings = validateGuardrailSettings(command.settings);
      if (!settings.ok) return settings;
      if (await brandMissing(command)) return err(notFound('Brand'));
      return deps.uow.run(scopeOf(command, command.userId), async (tx) => {
        const current = await tx.guardrails.lockForChange(command.brandId);
        const changed = changedSettings(current, settings.value);
        if (changed.length === 0 && current.configured) return ok(current);
        const now = deps.clock.now();
        const saved = await tx.guardrails.save(
          command.brandId,
          applySettings(current, settings.value, command.userId, now),
        );
        expectOk(
          await tx.effects.audit({
            occurredAt: now,
            actor: { type: 'user', id: command.userId },
            action: 'media.guardrails_updated',
            target: brandTarget(command),
            metadata: {
              brandId: command.brandId,
              fields: changed,
              maxChangeBp: saved.maxChangeBp,
              proposalValidityDays: saved.proposalValidityDays,
              spendCaps: saved.spendCaps.map((cap) => ({ ...cap })),
              allowedCampaignIds: [...saved.allowedCampaignIds],
            },
          }),
        );
        expectOk(
          await tx.effects.publish({
            aggregateType: 'media_guardrails',
            aggregateId: command.brandId,
            eventType: 'media.guardrails_updated',
            payload: { brandId: command.brandId },
            occurredAt: now,
          }),
        );
        return ok(saved);
      });
    },

    async setKillSwitch(command) {
      if (await brandMissing(command)) return err(notFound('Brand'));
      return deps.uow.run(
        scopeOf(command, command.userId),
        async (tx): Promise<Result<Guardrails, AppError>> => {
          const current = await tx.guardrails.lockForChange(command.brandId);
          const now = deps.clock.now();
          const flipped = changeKillSwitch(
            current.killSwitch,
            { state: command.state, reason: command.reason, by: command.userId },
            now,
          );
          if (!flipped.ok) return flipped;
          const saved = await tx.guardrails.save(command.brandId, {
            ...current,
            killSwitch: flipped.value,
          });
          const action =
            command.state === 'stopped' ? 'media.kill_switch_stopped' : 'media.kill_switch_resumed';
          expectOk(
            await tx.effects.audit({
              occurredAt: now,
              actor: { type: 'user', id: command.userId },
              action,
              target: brandTarget(command),
              metadata: { brandId: command.brandId, reason: flipped.value.reason },
            }),
          );
          expectOk(
            await tx.effects.publish({
              aggregateType: 'media_guardrails',
              aggregateId: command.brandId,
              eventType: action,
              payload: { brandId: command.brandId },
              occurredAt: now,
            }),
          );
          return ok(saved);
        },
      );
    },

    async performance(query) {
      if (await brandMissing(query)) return err(notFound('Brand'));
      const [view, stored] = await Promise.all([
        buildView(query, query.windowDays),
        deps.uow.run(scopeOf(query), (tx) => tx.guardrails.find(query.brandId)),
      ]);
      if (!view.ok) return view;
      return ok({ view: view.value, guardrails: stored ?? UNCONFIGURED_GUARDRAILS });
    },

    async previewProposal(command) {
      const input = validateProposalInput(command.input);
      if (!input.ok) return input;
      if (await brandMissing(command)) return err(notFound('Brand'));
      const [view, stored] = await Promise.all([
        buildView(command, command.windowDays),
        deps.uow.run(scopeOf(command), (tx) => tx.guardrails.find(command.brandId)),
      ]);
      if (!view.ok) return view;
      const guardrails = stored ?? UNCONFIGURED_GUARDRAILS;
      return ok({
        view: view.value,
        guardrails,
        assessment: assessProposal(input.value, guardrails, view.value),
      });
    },

    async draftProposal(command) {
      const input = validateProposalInput(command.input);
      if (!input.ok) return input;
      if (await brandMissing(command)) return err(notFound('Brand'));
      // The view is read before the transaction: it is a report query, not part of the write.
      const view = await buildView(command, command.windowDays);
      if (!view.ok) return view;
      return deps.uow.run(
        scopeOf(command),
        async (tx): Promise<Result<ProposalDetails, AppError>> => {
          const guardrails =
            (await tx.guardrails.findForShare(command.brandId)) ?? UNCONFIGURED_GUARDRAILS;
          const now = deps.clock.now();
          const created = createProposal(
            input.value,
            assessProposal(input.value, guardrails, view.value),
            {
              id: deps.ids.next<'BudgetProposalId'>(),
              tenantId: command.tenantId,
              brandId: command.brandId,
              snapshot: view.value,
              createdBy: command.actor,
              now,
            },
          );
          if (!created.ok) return created;
          await tx.proposals.insert(created.value);
          expectOk(
            await tx.effects.audit({
              occurredAt: now,
              actor: command.actor,
              action: 'media.proposal_drafted',
              target: proposalTarget(created.value),
              metadata: { ...proposalIds(created.value), ...changeSummary(created.value) },
            }),
          );
          return ok({ proposal: created.value, killSwitch: guardrails.killSwitch, now });
        },
      );
    },

    async updateProposal(command) {
      const input = validateProposalInput(command.input);
      if (!input.ok) return input;
      const view = await buildView(command, command.windowDays);
      if (!view.ok) return view;
      return deps.uow.run(
        scopeOf(command),
        async (tx): Promise<Result<ProposalDetails, AppError>> => {
          const guardrails =
            (await tx.guardrails.findForShare(command.brandId)) ?? UNCONFIGURED_GUARDRAILS;
          const proposal = await tx.proposals.findForUpdate(command.brandId, command.proposalId);
          if (!proposal) return err(notFound('Budget proposal'));
          const now = deps.clock.now();
          const revised = reviseDraft(
            proposal,
            input.value,
            assessProposal(input.value, guardrails, view.value),
            view.value,
            now,
          );
          if (!revised.ok) return revised;
          const stored = await tx.proposals.update(revised.value);
          expectOk(
            await tx.effects.audit({
              occurredAt: now,
              actor: command.actor,
              action: 'media.proposal_updated',
              target: proposalTarget(stored),
              metadata: { ...proposalIds(stored), ...changeSummary(stored) },
            }),
          );
          return ok({ proposal: stored, killSwitch: guardrails.killSwitch, now });
        },
      );
    },

    deleteProposal: (command) =>
      deps.uow.run(scopeOf(command), async (tx): Promise<Result<void, AppError>> => {
        const proposal = await tx.proposals.findForUpdate(command.brandId, command.proposalId);
        if (!proposal) return err(notFound('Budget proposal'));
        const deletable = checkDeletable(proposal);
        if (!deletable.ok) return deletable;
        await tx.proposals.delete(command.brandId, command.proposalId);
        expectOk(
          await tx.effects.audit({
            occurredAt: deps.clock.now(),
            actor: command.actor,
            action: 'media.proposal_deleted',
            target: proposalTarget(proposal),
            metadata: proposalIds(proposal),
          }),
        );
        return ok(undefined);
      }),

    getProposal: (ref) =>
      deps.uow.run(scopeOf(ref), async (tx): Promise<Result<ProposalDetails, AppError>> => {
        const [proposal, guardrails] = await Promise.all([
          tx.proposals.find(ref.brandId, ref.proposalId),
          tx.guardrails.find(ref.brandId),
        ]);
        if (!proposal) return err(notFound('Budget proposal'));
        const now = deps.clock.now();
        return ok({
          proposal: asSeenAt(proposal, now),
          killSwitch: (guardrails ?? UNCONFIGURED_GUARDRAILS).killSwitch,
          now,
        });
      }),

    async listProposals(query) {
      if (!Number.isInteger(query.limit) || query.limit < 1 || query.limit > MAX_LIST_LIMIT) {
        return err(invalidLimit());
      }
      const now = deps.clock.now();
      const [missing, page] = await Promise.all([
        brandMissing(query),
        deps.uow.run(scopeOf(query), async (tx) => ({
          items: await tx.proposals.list(query.brandId, { ...query, now }),
          guardrails: await tx.guardrails.find(query.brandId),
        })),
      ]);
      if (missing) return err(notFound('Brand'));
      const last = page.items.at(-1);
      return ok({
        items: page.items.map((proposal) => asSeenAt(proposal, now)),
        ...(page.items.length === query.limit && last !== undefined && { nextBefore: last.id }),
        killSwitch: (page.guardrails ?? UNCONFIGURED_GUARDRAILS).killSwitch,
        now,
      });
    },

    submitProposal: (command) =>
      deps.uow.run(scopeOf(command), async (tx): Promise<Result<ProposalDetails, AppError>> => {
        const guardrails =
          (await tx.guardrails.findForShare(command.brandId)) ?? UNCONFIGURED_GUARDRAILS;
        const proposal = await tx.proposals.findForUpdate(command.brandId, command.proposalId);
        if (!proposal) return err(notFound('Budget proposal'));
        const now = deps.clock.now();
        const approvalId = deps.ids.next<'ApprovalId'>();
        const moved = submitProposal(
          proposal,
          {
            approvalId,
            by: command.actor,
            assessment: assessProposal(
              { changes: changeInputs(proposal), rationale: proposal.rationale },
              guardrails,
              proposal.snapshot,
            ),
            validityDays: guardrails.proposalValidityDays,
          },
          now,
        );
        if (!moved.ok) return moved;
        /* v8 ignore next 3 -- submitProposal always sets the submission. */
        if (moved.value.submission === null) {
          throw new Error('A submitted budget proposal has no submission');
        }
        // Opened before the proposal points at it (foreign key); a failure here is a bug and
        // rolls the whole transaction back.
        expectOk(
          await tx.approvals.open({
            approvalId,
            proposal: moved.value,
            requestedBy: command.actor,
            expiresAt: moved.value.submission.expiresAt,
            summary: {
              ...proposalIds(moved.value),
              campaigns: moved.value.changes.length,
              currencies: [...new Set(moved.value.changes.map((change) => change.currency))],
              windowDays: moved.value.windowDays,
              asOf: moved.value.snapshot.asOf,
            },
          }),
        );
        const stored = await recordMove(
          tx,
          moved.value,
          'media.proposal_submitted',
          command.actor,
          now,
          { expiresAt: moved.value.submission.expiresAt.toISOString() },
        );
        return ok({ proposal: stored, killSwitch: guardrails.killSwitch, now });
      }),

    approveProposal: (command) => decide(command, 'approve'),

    rejectProposal: (command) => decide(command, 'reject'),

    markApplied: (command) =>
      deps.uow.run(
        scopeOf(command, command.userId),
        async (tx): Promise<Result<ProposalDetails, AppError>> => {
          const guardrails = (await tx.guardrails.find(command.brandId)) ?? UNCONFIGURED_GUARDRAILS;
          const opened = await openForStep(tx, command);
          if (!opened.ok) return opened;
          const { proposal, now } = opened.value;
          const moved = markApplied(proposal, { by: command.userId, note: command.note }, now);
          if (!moved.ok) return moved;
          const stored = await recordMove(
            tx,
            moved.value,
            'media.proposal_applied',
            { type: 'user', id: command.userId },
            now,
            changeSummary(moved.value),
          );
          return ok({ proposal: stored, killSwitch: guardrails.killSwitch, now });
        },
      ),
  };
}
