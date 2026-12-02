import type { AuditEventInput, RecordedAuditEvent } from '@agency-os/audit';
import type { AppError, JsonObject, Result, TenantId, UserId } from '@agency-os/kernel';
import type { OutboxEventId, OutboxEventInput } from '@agency-os/outbox';
import type { Account, AccountStatus } from '../domain/account.js';
import type { Contact } from '../domain/contact.js';
import type { Deal, DealStage } from '../domain/deal.js';
import type { ForecastDeal } from '../domain/forecast.js';
import type { PipelineSettings } from '../domain/icp.js';
import type {
  AccountId,
  ActorRef,
  BrandId,
  ContactId,
  DealId,
  OutreachDraftId,
  ProposalId,
} from '../domain/ids.js';
import type { OutreachDraft, OutreachStatus } from '../domain/outreach.js';
import type { Proposal, ProposalStatus } from '../domain/proposal.js';
import type { Decision } from '../domain/review.js';

export type Actor = ActorRef;

export interface BrandRef {
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
}

/** Keyset page over ids (UUIDv7, so creation order): `after` is the last id already seen. */
export interface Page {
  readonly limit: number;
  readonly after?: string | undefined;
}

export interface PageOf<T> {
  readonly items: readonly T[];
  /** Id of the last item when another page may follow. */
  readonly nextAfter?: string;
}

/** The approval kinds this module opens and decides itself (ADR 0036 §4). */
export const PIPELINE_APPROVAL_KINDS = ['pipeline.outreach', 'pipeline.proposal'] as const;
export type PipelineApprovalKind = (typeof PIPELINE_APPROVAL_KINDS)[number];

/**
 * The approvals module, inside the pipeline's own transaction: opening and deciding a request
 * commits or rolls back with the draft or proposal it is about.
 * - `open`: a pending request; its id is stored on the record.
 * - `decide`: decides the request of that kind exactly once (`CONFLICT` if already decided,
 *   `NOT_FOUND` for another kind).
 */
export interface ApprovalGateway {
  open(request: {
    readonly kind: PipelineApprovalKind;
    readonly subject: { readonly type: string; readonly id: string };
    readonly requestedBy: Actor;
    /** What the approver needs to see beside the record: ids and amounts, no personal data. */
    readonly payload: JsonObject;
  }): Promise<Result<{ readonly approvalId: string }, AppError>>;
  decide(decision: {
    readonly approvalId: string;
    readonly kind: PipelineApprovalKind;
    readonly decision: Decision;
    readonly decidedBy: UserId;
    readonly note?: string | undefined;
  }): Promise<Result<void, AppError>>;
}

export interface AccountFilter {
  readonly status?: AccountStatus | undefined;
}

export interface DealFilter {
  readonly stage?: DealStage | undefined;
  readonly accountId?: AccountId | undefined;
}

export interface OutreachFilter {
  readonly status?: OutreachStatus | undefined;
  readonly accountId?: AccountId | undefined;
}

export interface ProposalFilter {
  readonly status?: ProposalStatus | undefined;
  readonly dealId?: DealId | undefined;
}

export type NewRecord<T> = T & { readonly createdBy: Actor };

/**
 * Pipeline records in one tenant-scoped transaction (RLS). Writes to a brand or parent the
 * tenant does not have fail as `NOT_FOUND` (foreign keys); `find…ForUpdate` locks the row for
 * the rest of the transaction; `findContact` with `share` locks it against a concurrent opt-out.
 */
export interface PipelineStore {
  getSettings(brandId: BrandId): Promise<PipelineSettings | undefined>;
  saveSettings(
    brandId: BrandId,
    settings: PipelineSettings,
    actor: Actor,
  ): Promise<Result<void, AppError>>;

  insertAccount(account: NewRecord<Account>): Promise<Result<void, AppError>>;
  findAccount(brandId: BrandId, id: AccountId, lock?: 'update'): Promise<Account | undefined>;
  /** Each update returns the record as stored (the database stamps `updatedAt`). */
  updateAccount(account: Account): Promise<Account>;
  listAccounts(brandId: BrandId, filter: AccountFilter, page: Page): Promise<PageOf<Account>>;

  insertContact(contact: NewRecord<Contact>): Promise<Result<void, AppError>>;
  findContact(
    brandId: BrandId,
    id: ContactId,
    lock?: 'share' | 'update',
  ): Promise<Contact | undefined>;
  updateContact(contact: Contact): Promise<Contact>;
  listContacts(brandId: BrandId, accountId: AccountId): Promise<readonly Contact[]>;

  insertDeal(deal: NewRecord<Deal>): Promise<Result<void, AppError>>;
  findDeal(brandId: BrandId, id: DealId, lock?: 'update'): Promise<Deal | undefined>;
  updateDeal(deal: Deal): Promise<Deal>;
  listDeals(brandId: BrandId, filter: DealFilter, page: Page): Promise<PageOf<Deal>>;
  /** Open deals, and deals won since `wonSince`: what the forecast needs, nothing more. */
  forecastDeals(brandId: BrandId, wonSince: Date): Promise<readonly ForecastDeal[]>;

  insertOutreach(draft: OutreachDraft): Promise<Result<void, AppError>>;
  findOutreach(
    brandId: BrandId,
    id: OutreachDraftId,
    lock?: 'update',
  ): Promise<OutreachDraft | undefined>;
  updateOutreach(draft: OutreachDraft): Promise<Result<OutreachDraft, AppError>>;
  listOutreach(
    brandId: BrandId,
    filter: OutreachFilter,
    page: Page,
  ): Promise<PageOf<OutreachDraft>>;

  insertProposal(proposal: Proposal): Promise<Result<void, AppError>>;
  findProposal(brandId: BrandId, id: ProposalId, lock?: 'update'): Promise<Proposal | undefined>;
  updateProposal(proposal: Proposal): Promise<Proposal>;
  listProposals(brandId: BrandId, filter: ProposalFilter, page: Page): Promise<PageOf<Proposal>>;
}

/** Side effects that commit atomically with the change (ENGINEERING_STANDARDS §5). */
export interface PipelineEffects {
  audit(event: Omit<AuditEventInput, 'tenantId'>): Promise<Result<RecordedAuditEvent, AppError>>;
  publish(event: Omit<OutboxEventInput, 'tenantId'>): Promise<Result<OutboxEventId, AppError>>;
}

export interface PipelineTransaction {
  readonly store: PipelineStore;
  readonly effects: PipelineEffects;
  readonly approvals: ApprovalGateway;
}

export interface PipelineScope {
  readonly tenantId: TenantId;
  readonly userId?: UserId;
}

/** Runs `work` in one database transaction under the tenant's RLS scope. */
export interface PipelineUnitOfWork {
  run<T>(scope: PipelineScope, work: (tx: PipelineTransaction) => Promise<T>): Promise<T>;
}

/** Whether the tenant has the brand (Brand Brain's public service). */
export interface BrandDirectory {
  exists(ref: BrandRef): Promise<boolean>;
}

/**
 * Offer names in the brand's approved profile (Brand Brain), or null when no profile is
 * approved yet. A deal's offer name must be one of them when it is set.
 */
export interface OfferCatalog {
  offerNames(ref: BrandRef): Promise<readonly string[] | null>;
}
