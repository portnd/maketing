import {
  createApprovalsService,
  createScopedApprovalsUnitOfWork,
  type ApprovalId,
  type ApprovalScope,
} from '@agency-os/approvals';
import { appendAuditEvent } from '@agency-os/audit';
import { withAccessScope, type Database, type ScopedTransaction } from '@agency-os/db';
import { ok, type Clock, type IdGenerator, type TenantId, type UserId } from '@agency-os/kernel';
import { enqueueOutboxEvent } from '@agency-os/outbox';
import { sql } from 'kysely';
import type {
  ApprovalGate,
  GuardrailStore,
  MediaTransaction,
  MediaUnitOfWork,
  ProposalStore,
} from '../application/ports.js';
import {
  MEDIA_PROPOSAL_KIND,
  PROPOSAL_STATUSES,
  PROPOSAL_SUBJECT_TYPE,
  type BudgetChange,
  type BudgetProposal,
} from '../domain/budget-proposal.js';
import {
  KILL_SWITCH_REASONS,
  KILL_SWITCH_STATES,
  UNCONFIGURED_GUARDRAILS,
  type Guardrails,
} from '../domain/guardrails.js';
import { ACTOR_TYPES, type Actor, type BrandId, type BudgetProposalId } from '../domain/ids.js';
import { parseProjections, parseSnapshot } from './stored-json.js';

/** Values the CHECK constraints guarantee; anything else is a bug worth failing loudly on. */
function narrow<T extends string>(allowed: readonly T[], value: string, what: string): T {
  if (!(allowed as readonly string[]).includes(value)) {
    throw new Error(`Unexpected ${what} value from database`);
  }
  return value as T;
}

const actor = (type: string, id: string): Actor => ({
  type: narrow(ACTOR_TYPES, type, 'actor type'),
  id,
});

/** int8 arrives as a string; every int8 here is bounded far inside safe integers by a CHECK. */
const int = (value: string | number): number => Number(value);

const GUARDRAIL_COLUMNS = [
  'max_change_bp',
  'proposal_validity_days',
  'allowed_campaign_ids',
  'settings_updated_by',
  'settings_updated_at',
  'kill_switch_state',
  'kill_switch_reason',
  'kill_switch_changed_by',
  'kill_switch_changed_at',
] as const;

interface GuardrailRow {
  max_change_bp: string;
  proposal_validity_days: string;
  allowed_campaign_ids: string[];
  settings_updated_by: string | null;
  settings_updated_at: Date | null;
  kill_switch_state: string;
  kill_switch_reason: string | null;
  kill_switch_changed_by: string | null;
  kill_switch_changed_at: Date | null;
}

function guardrailStore(trx: ScopedTransaction, tenantId: TenantId): GuardrailStore {
  const select = (brandId: BrandId) =>
    trx
      .selectFrom('media.guardrails')
      .select(GUARDRAIL_COLUMNS)
      .where('tenant_id', '=', tenantId)
      .where('brand_id', '=', brandId);

  /** The caps in one query, ordered by currency. */
  async function caps(brandId: BrandId) {
    const rows = await trx
      .selectFrom('media.spend_caps')
      .select(['currency', 'daily_cap_minor', 'monthly_cap_minor'])
      .where('tenant_id', '=', tenantId)
      .where('brand_id', '=', brandId)
      .orderBy('currency')
      .execute();
    return rows.map((row) => ({
      currency: row.currency,
      dailyCapMinor: int(row.daily_cap_minor),
      monthlyCapMinor: int(row.monthly_cap_minor),
    }));
  }

  async function toGuardrails(brandId: BrandId, row: GuardrailRow): Promise<Guardrails> {
    return {
      maxChangeBp: int(row.max_change_bp),
      proposalValidityDays: int(row.proposal_validity_days),
      spendCaps: await caps(brandId),
      allowedCampaignIds: [...row.allowed_campaign_ids].sort(),
      configured: row.settings_updated_at !== null,
      settingsUpdatedBy: row.settings_updated_by as UserId | null,
      settingsUpdatedAt: row.settings_updated_at,
      killSwitch: {
        state: narrow(KILL_SWITCH_STATES, row.kill_switch_state, 'kill switch state'),
        reason:
          row.kill_switch_reason === null
            ? null
            : narrow(KILL_SWITCH_REASONS, row.kill_switch_reason, 'kill switch reason'),
        changedBy: row.kill_switch_changed_by as UserId | null,
        changedAt: row.kill_switch_changed_at,
      },
    };
  }

  return {
    async find(brandId) {
      const row = await select(brandId).executeTakeFirst();
      return row === undefined ? undefined : toGuardrails(brandId, row);
    },

    async findForShare(brandId) {
      const row = await select(brandId).forShare().executeTakeFirst();
      return row === undefined ? undefined : toGuardrails(brandId, row);
    },

    async lockForChange(brandId) {
      // Two people saving at once both insert; one wins, the other locks the winner's row.
      await trx
        .insertInto('media.guardrails')
        .values({
          tenant_id: tenantId,
          brand_id: brandId,
          max_change_bp: UNCONFIGURED_GUARDRAILS.maxChangeBp,
          proposal_validity_days: UNCONFIGURED_GUARDRAILS.proposalValidityDays,
        })
        .onConflict((conflict) => conflict.columns(['tenant_id', 'brand_id']).doNothing())
        .execute();
      const row = await select(brandId).forUpdate().executeTakeFirstOrThrow();
      return toGuardrails(brandId, row);
    },

    async save(brandId, guardrails) {
      const row = await trx
        .updateTable('media.guardrails')
        .set({
          max_change_bp: guardrails.maxChangeBp,
          proposal_validity_days: guardrails.proposalValidityDays,
          allowed_campaign_ids: [...guardrails.allowedCampaignIds],
          settings_updated_by: guardrails.settingsUpdatedBy,
          settings_updated_at: guardrails.settingsUpdatedAt,
          kill_switch_state: guardrails.killSwitch.state,
          kill_switch_reason: guardrails.killSwitch.reason,
          kill_switch_changed_by: guardrails.killSwitch.changedBy,
          kill_switch_changed_at: guardrails.killSwitch.changedAt,
        })
        .where('tenant_id', '=', tenantId)
        .where('brand_id', '=', brandId)
        .returning(GUARDRAIL_COLUMNS)
        .executeTakeFirstOrThrow();
      // Caps are replaced as a set: drop the currencies no longer capped, upsert the rest.
      const currencies = guardrails.spendCaps.map((cap) => cap.currency);
      let removed = trx
        .deleteFrom('media.spend_caps')
        .where('tenant_id', '=', tenantId)
        .where('brand_id', '=', brandId);
      if (currencies.length > 0) removed = removed.where('currency', 'not in', currencies);
      await removed.execute();
      if (guardrails.spendCaps.length > 0) {
        await trx
          .insertInto('media.spend_caps')
          .values(
            guardrails.spendCaps.map((cap) => ({
              tenant_id: tenantId,
              brand_id: brandId,
              currency: cap.currency,
              daily_cap_minor: cap.dailyCapMinor,
              monthly_cap_minor: cap.monthlyCapMinor,
            })),
          )
          .onConflict((conflict) =>
            conflict.columns(['tenant_id', 'brand_id', 'currency']).doUpdateSet((eb) => ({
              daily_cap_minor: eb.ref('excluded.daily_cap_minor'),
              monthly_cap_minor: eb.ref('excluded.monthly_cap_minor'),
            })),
          )
          .execute();
      }
      return toGuardrails(brandId, row);
    },
  };
}

const PROPOSAL_COLUMNS = [
  'id',
  'tenant_id',
  'brand_id',
  'status',
  'window_days',
  'performance_snapshot',
  'projections',
  'rationale',
  'approval_id',
  'submitted_at',
  'submitted_by_type',
  'submitted_by_id',
  'expires_at',
  'decision',
  'decided_by',
  'decided_at',
  'decision_note',
  'applied_by',
  'applied_at',
  'applied_note',
  'expired_at',
  'created_by_type',
  'created_by_id',
  'created_at',
  'updated_at',
] as const;

interface ProposalRow {
  id: string;
  tenant_id: string;
  brand_id: string;
  status: string;
  window_days: string;
  performance_snapshot: unknown;
  projections: unknown;
  rationale: string;
  approval_id: string | null;
  submitted_at: Date | null;
  submitted_by_type: string | null;
  submitted_by_id: string | null;
  expires_at: Date | null;
  decision: string | null;
  decided_by: string | null;
  decided_at: Date | null;
  decision_note: string | null;
  applied_by: string | null;
  applied_at: Date | null;
  applied_note: string | null;
  expired_at: Date | null;
  created_by_type: string;
  created_by_id: string;
  created_at: Date;
  updated_at: Date;
}

interface ChangeRow {
  proposal_id: string;
  campaign_id: string;
  campaign_name: string;
  currency: string;
  current_daily_budget_minor: string;
  proposed_daily_budget_minor: string;
  delta_minor: string;
  change_bp: string;
}

function toChange(row: ChangeRow): BudgetChange {
  return {
    campaignId: row.campaign_id,
    campaignName: row.campaign_name,
    currency: row.currency,
    currentDailyBudgetMinor: int(row.current_daily_budget_minor),
    proposedDailyBudgetMinor: int(row.proposed_daily_budget_minor),
    deltaMinor: int(row.delta_minor),
    changeBp: int(row.change_bp),
  };
}

export function toProposal(row: ProposalRow, changes: readonly BudgetChange[]): BudgetProposal {
  const snapshot = parseSnapshot(row.performance_snapshot);
  if (int(row.window_days) !== snapshot.windowDays) {
    throw new Error('Stored window does not match the stored snapshot');
  }
  const submission =
    row.approval_id !== null &&
    row.submitted_at !== null &&
    row.submitted_by_type !== null &&
    row.submitted_by_id !== null &&
    row.expires_at !== null
      ? {
          approvalId: row.approval_id,
          at: row.submitted_at,
          by: actor(row.submitted_by_type, row.submitted_by_id),
          expiresAt: row.expires_at,
        }
      : null;
  const decision =
    row.decision !== null && row.decided_by !== null && row.decided_at !== null
      ? {
          outcome: narrow(['approved', 'rejected'] as const, row.decision, 'decision'),
          by: row.decided_by as UserId,
          at: row.decided_at,
          note: row.decision_note,
        }
      : null;
  const application =
    row.applied_by !== null && row.applied_at !== null && row.applied_note !== null
      ? { by: row.applied_by as UserId, at: row.applied_at, note: row.applied_note }
      : null;
  return {
    id: row.id as BudgetProposalId,
    tenantId: row.tenant_id as TenantId,
    brandId: row.brand_id as BrandId,
    status: narrow(PROPOSAL_STATUSES, row.status, 'proposal status'),
    windowDays: snapshot.windowDays,
    snapshot,
    changes,
    projections: parseProjections(row.projections),
    rationale: row.rationale,
    submission,
    decision,
    application,
    expiredAt: row.expired_at,
    createdBy: actor(row.created_by_type, row.created_by_id),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Every column a writer changes (the id, tenant, brand and author never change). */
function mutableColumns(proposal: BudgetProposal) {
  return {
    status: proposal.status,
    window_days: proposal.windowDays,
    window_from: proposal.snapshot.current.from,
    window_to: proposal.snapshot.current.to,
    performance_snapshot: JSON.stringify(proposal.snapshot),
    projections: JSON.stringify(proposal.projections),
    rationale: proposal.rationale,
    approval_id: proposal.submission?.approvalId ?? null,
    submitted_at: proposal.submission?.at ?? null,
    submitted_by_type: proposal.submission?.by.type ?? null,
    submitted_by_id: proposal.submission?.by.id ?? null,
    expires_at: proposal.submission?.expiresAt ?? null,
    decision: proposal.decision?.outcome ?? null,
    decided_by: proposal.decision?.by ?? null,
    decided_at: proposal.decision?.at ?? null,
    decision_note: proposal.decision?.note ?? null,
    applied_by: proposal.application?.by ?? null,
    applied_at: proposal.application?.at ?? null,
    applied_note: proposal.application?.note ?? null,
    expired_at: proposal.expiredAt,
  };
}

function proposalStore(trx: ScopedTransaction, tenantId: TenantId): ProposalStore {
  const scoped = (brandId: BrandId) =>
    trx
      .selectFrom('media.budget_proposals')
      .select(PROPOSAL_COLUMNS)
      .where('tenant_id', '=', tenantId)
      .where('brand_id', '=', brandId);

  /** Changes for every proposal on a page in one query (no N+1), in position order. */
  async function changesOf(ids: readonly string[]): Promise<Map<string, BudgetChange[]>> {
    const byProposal = new Map<string, BudgetChange[]>();
    if (ids.length === 0) return byProposal;
    const rows = await trx
      .selectFrom('media.budget_proposal_changes')
      .select([
        'proposal_id',
        'campaign_id',
        'campaign_name',
        'currency',
        'current_daily_budget_minor',
        'proposed_daily_budget_minor',
        'delta_minor',
        'change_bp',
      ])
      .where('tenant_id', '=', tenantId)
      .where('proposal_id', 'in', ids)
      .orderBy('proposal_id')
      .orderBy('position')
      .execute();
    for (const row of rows) {
      const list = byProposal.get(row.proposal_id) ?? [];
      list.push(toChange(row));
      byProposal.set(row.proposal_id, list);
    }
    return byProposal;
  }

  async function hydrate(rows: readonly ProposalRow[]): Promise<BudgetProposal[]> {
    const changes = await changesOf(rows.map((row) => row.id));
    return rows.map((row) => toProposal(row, changes.get(row.id) ?? []));
  }

  async function insertChanges(proposal: BudgetProposal): Promise<void> {
    await trx
      .insertInto('media.budget_proposal_changes')
      .values(
        proposal.changes.map((change, position) => ({
          tenant_id: tenantId,
          proposal_id: proposal.id,
          position,
          campaign_id: change.campaignId,
          campaign_name: change.campaignName,
          currency: change.currency,
          current_daily_budget_minor: change.currentDailyBudgetMinor,
          proposed_daily_budget_minor: change.proposedDailyBudgetMinor,
          delta_minor: change.deltaMinor,
          change_bp: change.changeBp,
        })),
      )
      .execute();
  }

  return {
    async insert(proposal) {
      await trx
        .insertInto('media.budget_proposals')
        .values({
          id: proposal.id,
          tenant_id: proposal.tenantId,
          brand_id: proposal.brandId,
          ...mutableColumns(proposal),
          created_by_type: proposal.createdBy.type,
          created_by_id: proposal.createdBy.id,
          created_at: proposal.createdAt,
          updated_at: proposal.updatedAt,
        })
        .execute();
      await insertChanges(proposal);
    },

    async find(brandId, id) {
      const row = await scoped(brandId).where('id', '=', id).executeTakeFirst();
      return row === undefined ? undefined : (await hydrate([row]))[0];
    },

    async findForUpdate(brandId, id) {
      const row = await scoped(brandId).where('id', '=', id).forUpdate().executeTakeFirst();
      return row === undefined ? undefined : (await hydrate([row]))[0];
    },

    async update(proposal) {
      // Only a draft's changes can change (the frozen trigger enforces it); every later step
      // keeps them as they were approved.
      if (proposal.status === 'draft') {
        await trx
          .deleteFrom('media.budget_proposal_changes')
          .where('tenant_id', '=', tenantId)
          .where('proposal_id', '=', proposal.id)
          .execute();
        await insertChanges(proposal);
      }
      const row = await trx
        .updateTable('media.budget_proposals')
        .set(mutableColumns(proposal))
        .where('tenant_id', '=', tenantId)
        .where('id', '=', proposal.id)
        .returning(PROPOSAL_COLUMNS)
        .executeTakeFirstOrThrow();
      const [stored] = await hydrate([row]);
      /* v8 ignore next -- hydrate returns one proposal per row. */
      if (stored === undefined) throw new Error('Updated proposal vanished');
      return stored;
    },

    async delete(brandId, id) {
      await trx
        .deleteFrom('media.budget_proposals')
        .where('tenant_id', '=', tenantId)
        .where('brand_id', '=', brandId)
        .where('id', '=', id)
        .where('status', '=', 'draft')
        .execute();
    },

    async list(brandId, query) {
      let select = scoped(brandId);
      const due = sql<boolean>`expires_at <= ${query.now}`;
      if (query.status === 'expired') {
        // Expired as a reader sees it: written as expired, or past its deadline.
        select = select.where((eb) =>
          eb.or([
            eb('status', '=', 'expired'),
            eb.and([eb('status', 'in', ['pending_approval', 'approved']), due]),
          ]),
        );
      } else if (query.status === 'pending_approval' || query.status === 'approved') {
        select = select
          .where('status', '=', query.status)
          .where(sql<boolean>`expires_at > ${query.now}`);
      } else if (query.status !== undefined) {
        select = select.where('status', '=', query.status);
      }
      if (query.before !== undefined) select = select.where('id', '<', query.before);
      const rows = await select.orderBy('id', 'desc').limit(query.limit).execute();
      return hydrate(rows);
    },
  };
}

/**
 * Budget proposals as `media.budget_proposal` approvals, through the approvals service bound to
 * the proposal's own transaction. The kind is decided only here (the generic decision route
 * refuses it), so the proposal and its approval can never disagree.
 */
function approvalGate(
  trx: ScopedTransaction,
  scope: ApprovalScope,
  ids: IdGenerator,
  clock: Clock,
): ApprovalGate {
  const approvals = createApprovalsService({
    uow: createScopedApprovalsUnitOfWork(trx, scope, ids),
    ids,
    clock,
    moduleDecidedKinds: [MEDIA_PROPOSAL_KIND],
  });
  return {
    async open(request) {
      const opened = await approvals.request({
        id: request.approvalId as ApprovalId,
        tenantId: scope.tenantId,
        kind: MEDIA_PROPOSAL_KIND,
        subject: { type: PROPOSAL_SUBJECT_TYPE, id: request.proposal.id },
        requestedBy: request.requestedBy,
        payload: request.summary,
        expiresAt: request.expiresAt,
      });
      return opened.ok ? ok(undefined) : opened;
    },

    async decide(decision) {
      const decided = await approvals.decide({
        tenantId: scope.tenantId,
        approvalId: decision.approvalId as ApprovalId,
        kind: MEDIA_PROPOSAL_KIND,
        decision: decision.decision,
        decidedBy: decision.by,
        ...(decision.note !== undefined && { note: decision.note }),
      });
      return decided.ok ? ok(undefined) : decided;
    },

    async expire(approvalId) {
      const expired = await approvals.expire({
        tenantId: scope.tenantId,
        approvalId: approvalId as ApprovalId,
      });
      return expired.ok ? ok(undefined) : expired;
    },
  };
}

/** One transaction per unit of work: guardrails, proposal, approval, audit and outbox together. */
export function createKyselyMediaUnitOfWork(deps: {
  readonly db: Database;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}): MediaUnitOfWork {
  return {
    run: (scope, work) =>
      withAccessScope(deps.db, scope, (trx) => {
        const tx: MediaTransaction = {
          guardrails: guardrailStore(trx, scope.tenantId),
          proposals: proposalStore(trx, scope.tenantId),
          approvals: approvalGate(trx, scope, deps.ids, deps.clock),
          effects: {
            audit: (event) =>
              appendAuditEvent(trx, { ...event, tenantId: scope.tenantId }, deps.ids),
            publish: (event) =>
              enqueueOutboxEvent(trx, { ...event, tenantId: scope.tenantId }, deps.ids),
          },
        };
        return work(tx);
      }),
  };
}
