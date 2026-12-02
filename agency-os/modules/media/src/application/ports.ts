import type { AuditEventInput, RecordedAuditEvent } from '@agency-os/audit';
import type { AppError, JsonObject, Result, TenantId, UserId } from '@agency-os/kernel';
import type { OutboxEventId, OutboxEventInput } from '@agency-os/outbox';
import type { BudgetProposal, ProposalStatus } from '../domain/budget-proposal.js';
import type { Guardrails } from '../domain/guardrails.js';
import type { Actor, BrandId, BudgetProposalId } from '../domain/ids.js';
import type { CampaignDay, DateRange } from '../domain/performance.js';

export interface BrandRef {
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
}

export interface ProposalRef extends BrandRef {
  readonly proposalId: BudgetProposalId;
}

export interface ProposalListQuery {
  /** One status as a reader sees it (a due proposal counts as expired); without it, all. */
  readonly status?: ProposalStatus | undefined;
  readonly limit: number;
  /** Keyset: proposals created before this one (ids are time-ordered UUIDv7). */
  readonly before?: BudgetProposalId | undefined;
  /** The instant that decides whether a pending or approved proposal is due. */
  readonly now: Date;
}

/** The brand's guardrails row in the transaction's tenant (RLS). */
export interface GuardrailStore {
  /** Plain read; undefined when nobody has set guardrails or used the kill switch. */
  find(brandId: BrandId): Promise<Guardrails | undefined>;
  /**
   * Read with FOR SHARE: a proposal step holds it until commit, so the kill switch cannot flip
   * between the check and the write.
   */
  findForShare(brandId: BrandId): Promise<Guardrails | undefined>;
  /**
   * Creates the row with the unconfigured defaults when missing, then locks it FOR UPDATE.
   * Changing settings or the kill switch starts here.
   */
  lockForChange(brandId: BrandId): Promise<Guardrails>;
  /** Writes settings, caps and the kill switch; returns them as stored. */
  save(brandId: BrandId, guardrails: Guardrails): Promise<Guardrails>;
}

export interface ProposalStore {
  insert(proposal: BudgetProposal): Promise<void>;
  find(brandId: BrandId, id: BudgetProposalId): Promise<BudgetProposal | undefined>;
  /** Locks the row for the rest of the transaction (SELECT … FOR UPDATE). */
  findForUpdate(brandId: BrandId, id: BudgetProposalId): Promise<BudgetProposal | undefined>;
  /** Writes the proposal and replaces its changes; returns it as stored. */
  update(proposal: BudgetProposal): Promise<BudgetProposal>;
  /** Deletes a draft with its changes (the database refuses anything else). */
  delete(brandId: BrandId, id: BudgetProposalId): Promise<void>;
  /** Newest first. */
  list(brandId: BrandId, query: ProposalListQuery): Promise<BudgetProposal[]>;
}

/**
 * The approval gate (modules/approvals), inside the proposal's transaction: a proposal is
 * pending exactly when its approval request is open, and leaves it exactly when that is decided.
 */
export interface ApprovalGate {
  open(request: {
    readonly approvalId: string;
    readonly proposal: BudgetProposal;
    readonly requestedBy: Actor;
    readonly expiresAt: Date;
    /** What the approvals queue shows: ids and counts only. */
    readonly summary: JsonObject;
  }): Promise<Result<void, AppError>>;
  decide(decision: {
    readonly approvalId: string;
    readonly decision: 'approve' | 'reject';
    readonly by: UserId;
    readonly note?: string | undefined;
  }): Promise<Result<void, AppError>>;
  /** Marks the request expired when its deadline has passed (idempotent). */
  expire(approvalId: string): Promise<Result<void, AppError>>;
}

/** Side effects that commit atomically with the change. */
export interface MediaEffects {
  audit(event: Omit<AuditEventInput, 'tenantId'>): Promise<Result<RecordedAuditEvent, AppError>>;
  publish(event: Omit<OutboxEventInput, 'tenantId'>): Promise<Result<OutboxEventId, AppError>>;
}

export interface MediaTransaction {
  readonly guardrails: GuardrailStore;
  readonly proposals: ProposalStore;
  readonly approvals: ApprovalGate;
  readonly effects: MediaEffects;
}

export interface MediaScope {
  readonly tenantId: TenantId;
  readonly userId?: UserId;
}

/** Runs `work` in one database transaction under the tenant's RLS scope. */
export interface MediaUnitOfWork {
  run<T>(scope: MediaScope, work: (tx: MediaTransaction) => Promise<T>): Promise<T>;
}

/** Whether the tenant has the brand, through Brand Brain's public API (no cross-module reads). */
export interface BrandSource {
  brandExists(ref: BrandRef): Promise<boolean>;
}

/**
 * Meta Ads campaign days of the brand, through the analytics module's public report (ADR 0028):
 * `complete` is false when the report hit its row cap and days may be missing.
 */
export interface PerformanceSource {
  campaignDays(
    ref: BrandRef,
    range: DateRange,
  ): Promise<{ readonly rows: readonly CampaignDay[]; readonly complete: boolean }>;
}
