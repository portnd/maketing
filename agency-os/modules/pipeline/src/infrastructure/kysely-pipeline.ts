import { appendAuditEvent } from '@agency-os/audit';
import { withAccessScope, type Database, type ScopedTransaction } from '@agency-os/db';
import { AppError, err, ok, type IdGenerator, type Result } from '@agency-os/kernel';
import { enqueueOutboxEvent } from '@agency-os/outbox';
import { sql } from 'kysely';
import type {
  ApprovalGateway,
  PageOf,
  PipelineScope,
  PipelineStore,
  PipelineUnitOfWork,
} from '../application/ports.js';
import { ACCOUNT_STATUSES, DATA_SOURCES, type Account } from '../domain/account.js';
import type { Contact } from '../domain/contact.js';
import { DEAL_STAGES, LOST_REASONS, OPEN_STAGES, type Deal } from '../domain/deal.js';
import { SIZE_BANDS, type PipelineSettings, type SizeBand } from '../domain/icp.js';
import type {
  AccountId,
  ActorRef,
  BrandId,
  ContactId,
  DealId,
  OutreachDraftId,
  ProposalId,
} from '../domain/ids.js';
import { OUTREACH_CHANNELS, type OutreachDraft } from '../domain/outreach.js';
import { PROPOSAL_STATUSES, type Proposal } from '../domain/proposal.js';
import { REVIEW_STATUSES } from '../domain/review.js';

/** Values the CHECK constraints guarantee; anything else is a bug worth failing loudly on. */
function narrow<T extends string>(allowed: readonly T[], value: string, what: string): T {
  if (!(allowed as readonly string[]).includes(value)) {
    throw new Error(`Unexpected ${what} value from database`);
  }
  return value as T;
}

const ACTOR_TYPES = ['user', 'agent', 'system'] as const;
const actor = (type: string, id: string): ActorRef => ({
  type: narrow(ACTOR_TYPES, type, 'actor type'),
  id,
});

/** int8 arrives as a string; every int8 here is bounded far inside safe integers by a CHECK. */
const int = (value: string | number): number => Number(value);
const nullableInt = (value: string | number | null): number | null =>
  value === null ? null : Number(value);

function pgError(error: unknown): { code?: string; constraint?: string } {
  if (typeof error !== 'object' || error === null) return {};
  const fields = error as { code?: unknown; constraint?: unknown };
  return {
    ...(typeof fields.code === 'string' && { code: fields.code }),
    ...(typeof fields.constraint === 'string' && { constraint: fields.constraint }),
  };
}

/**
 * Maps the database refusals a caller can cause to typed errors; anything else is a bug and
 * propagates. Missing parents (brand, account, contact, deal) are NOT_FOUND; duplicates and an
 * opted-out contact are CONFLICT.
 */
async function guarded<T>(
  trx: ScopedTransaction,
  write: () => Promise<T>,
): Promise<Result<T, AppError>> {
  // A failed statement aborts a PostgreSQL transaction; the savepoint keeps it usable, so the
  // use case can return the refusal and the transaction still ends cleanly.
  await sql`SAVEPOINT pipeline_write`.execute(trx);
  try {
    const written = await write();
    await sql`RELEASE SAVEPOINT pipeline_write`.execute(trx);
    return ok(written);
  } catch (error) {
    await sql`ROLLBACK TO SAVEPOINT pipeline_write`.execute(trx);
    const { code, constraint } = pgError(error);
    if (code === '23503')
      return err(new AppError('NOT_FOUND', 'A referenced record was not found'));
    if (code === '23505') {
      return err(
        new AppError('CONFLICT', 'A record with the same name or email already exists', {
          details: { reason: 'duplicate', ...(constraint !== undefined && { constraint }) },
        }),
      );
    }
    if (code === '23514' && constraint === 'outreach_drafts_contact_not_opted_out') {
      return err(
        new AppError('CONFLICT', 'The contact opted out of being contacted', {
          details: { reason: 'contact_opted_out' },
        }),
      );
    }
    throw error;
  }
}

function page<T extends { readonly id: string }>(rows: readonly T[], limit: number): PageOf<T> {
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  return rows.length > limit && last !== undefined ? { items, nextAfter: last.id } : { items };
}

const ACCOUNT_COLUMNS = [
  'id',
  'brand_id',
  'name',
  'website',
  'industry',
  'size_band',
  'region',
  'fit_score',
  'fit_reason',
  'status',
  'source',
  'source_note',
  'created_at',
  'updated_at',
] as const;

interface AccountRow {
  id: string;
  brand_id: string;
  name: string;
  website: string | null;
  industry: string | null;
  size_band: string | null;
  region: string | null;
  fit_score: string | null;
  fit_reason: string | null;
  status: string;
  source: string;
  source_note: string | null;
  created_at: Date;
  updated_at: Date;
}

function toAccount(row: AccountRow): Account {
  return {
    id: row.id as AccountId,
    brandId: row.brand_id as BrandId,
    name: row.name,
    website: row.website,
    industry: row.industry,
    sizeBand:
      row.size_band === null ? null : narrow<SizeBand>(SIZE_BANDS, row.size_band, 'size band'),
    region: row.region,
    fitScore: nullableInt(row.fit_score),
    fitReason: row.fit_reason,
    status: narrow(ACCOUNT_STATUSES, row.status, 'account status'),
    source: narrow(DATA_SOURCES, row.source, 'source'),
    sourceNote: row.source_note,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const CONTACT_COLUMNS = [
  'id',
  'brand_id',
  'account_id',
  'full_name',
  'role',
  'email',
  'phone',
  'source',
  'source_note',
  'opted_out',
  'opted_out_at',
  'created_at',
  'updated_at',
] as const;

interface ContactRow {
  id: string;
  brand_id: string;
  account_id: string;
  full_name: string;
  role: string | null;
  email: string | null;
  phone: string | null;
  source: string;
  source_note: string | null;
  opted_out: boolean;
  opted_out_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

function toContact(row: ContactRow): Contact {
  return {
    id: row.id as ContactId,
    brandId: row.brand_id as BrandId,
    accountId: row.account_id as AccountId,
    fullName: row.full_name,
    role: row.role,
    email: row.email,
    phone: row.phone,
    source: narrow(DATA_SOURCES, row.source, 'source'),
    sourceNote: row.source_note,
    optedOut: row.opted_out,
    optedOutAt: row.opted_out_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const DEAL_COLUMNS = [
  'id',
  'brand_id',
  'account_id',
  'title',
  'offer_text',
  'offer_name',
  'value_minor',
  'currency',
  'stage',
  sql<string | null>`expected_close_date::text`.as('expected_close_date'),
  'lost_reason',
  'lost_note',
  'stage_changed_at',
  'created_at',
  'updated_at',
] as const;

interface DealRow {
  id: string;
  brand_id: string;
  account_id: string;
  title: string;
  offer_text: string | null;
  offer_name: string | null;
  value_minor: string;
  currency: string;
  stage: string;
  expected_close_date: string | null;
  lost_reason: string | null;
  lost_note: string | null;
  stage_changed_at: Date;
  created_at: Date;
  updated_at: Date;
}

function toDeal(row: DealRow): Deal {
  return {
    id: row.id as DealId,
    brandId: row.brand_id as BrandId,
    accountId: row.account_id as AccountId,
    title: row.title,
    offerText: row.offer_text,
    offerName: row.offer_name,
    valueMinor: int(row.value_minor),
    currency: row.currency,
    stage: narrow(DEAL_STAGES, row.stage, 'deal stage'),
    expectedCloseDate: row.expected_close_date,
    lostReason:
      row.lost_reason === null ? null : narrow(LOST_REASONS, row.lost_reason, 'lost reason'),
    lostNote: row.lost_note,
    stageChangedAt: row.stage_changed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const REVIEW_COLUMNS = [
  'status',
  'approval_id',
  'decided_by',
  'decided_at',
  'decision_note',
  'sent_by',
  'sent_at',
  'created_by_type',
  'created_by_id',
  'created_at',
  'updated_at',
] as const;

interface ReviewRow {
  status: string;
  approval_id: string | null;
  decided_by: string | null;
  decided_at: Date | null;
  decision_note: string | null;
  sent_by: string | null;
  sent_at: Date | null;
  created_by_type: string;
  created_by_id: string;
  created_at: Date;
  updated_at: Date;
}

function reviewFields(row: ReviewRow) {
  return {
    approvalId: row.approval_id,
    decidedBy: row.decided_by,
    decidedAt: row.decided_at,
    decisionNote: row.decision_note,
    sentBy: row.sent_by,
    sentAt: row.sent_at,
    createdBy: actor(row.created_by_type, row.created_by_id),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const OUTREACH_COLUMNS = [
  'id',
  'brand_id',
  'account_id',
  'contact_id',
  'deal_id',
  'channel',
  'subject',
  'body',
  ...REVIEW_COLUMNS,
] as const;

interface OutreachRow extends ReviewRow {
  id: string;
  brand_id: string;
  account_id: string;
  contact_id: string;
  deal_id: string | null;
  channel: string;
  subject: string | null;
  body: string;
}

function toOutreach(row: OutreachRow): OutreachDraft {
  return {
    id: row.id as OutreachDraftId,
    brandId: row.brand_id as BrandId,
    accountId: row.account_id as AccountId,
    contactId: row.contact_id as ContactId,
    dealId: row.deal_id as DealId | null,
    channel: narrow(OUTREACH_CHANNELS, row.channel, 'channel'),
    subject: row.subject,
    body: row.body,
    status: narrow(REVIEW_STATUSES, row.status, 'outreach status'),
    ...reviewFields(row),
  };
}

const PROPOSAL_COLUMNS = [
  'id',
  'brand_id',
  'deal_id',
  'title',
  'currency',
  'subtotal_minor',
  'discount_minor',
  'vat_rate_bp',
  'vat_minor',
  'total_minor',
  sql<string>`valid_until::text`.as('valid_until'),
  'body_markdown',
  'outcome_at',
  ...REVIEW_COLUMNS,
] as const;

interface ProposalRow extends ReviewRow {
  id: string;
  brand_id: string;
  deal_id: string;
  title: string;
  currency: string;
  subtotal_minor: string;
  discount_minor: string;
  vat_rate_bp: string;
  vat_minor: string;
  total_minor: string;
  valid_until: string;
  body_markdown: string;
  outcome_at: Date | null;
}

interface LineRow {
  proposal_id: string;
  description: string;
  quantity: string;
  unit_price_minor: string;
  line_total_minor: string;
}

function toProposal(row: ProposalRow, lines: readonly LineRow[]): Proposal {
  return {
    id: row.id as ProposalId,
    brandId: row.brand_id as BrandId,
    dealId: row.deal_id as DealId,
    title: row.title,
    currency: row.currency,
    lines: lines.map((line) => ({
      description: line.description,
      quantity: int(line.quantity),
      unitPriceMinor: int(line.unit_price_minor),
      lineTotalMinor: int(line.line_total_minor),
    })),
    subtotalMinor: int(row.subtotal_minor),
    discountMinor: int(row.discount_minor),
    vatRateBp: int(row.vat_rate_bp),
    vatMinor: int(row.vat_minor),
    totalMinor: int(row.total_minor),
    validUntil: row.valid_until,
    bodyMarkdown: row.body_markdown,
    outcomeAt: row.outcome_at,
    status: narrow(PROPOSAL_STATUSES, row.status, 'proposal status'),
    ...reviewFields(row),
  };
}

const reviewValues = (item: OutreachDraft | Proposal) => ({
  status: item.status,
  approval_id: item.approvalId,
  decided_by: item.decidedBy,
  decided_at: item.decidedAt,
  decision_note: item.decisionNote,
  sent_by: item.sentBy,
  sent_at: item.sentAt,
});

function store(trx: ScopedTransaction, scope: PipelineScope): PipelineStore {
  const tenantId = scope.tenantId;

  async function linesOf(proposalIds: readonly string[]): Promise<Map<string, LineRow[]>> {
    const byProposal = new Map<string, LineRow[]>();
    if (proposalIds.length === 0) return byProposal;
    // One query for every proposal on the page (no N+1), in line order.
    const rows = await trx
      .selectFrom('pipeline.proposal_lines')
      .select(['proposal_id', 'description', 'quantity', 'unit_price_minor', 'line_total_minor'])
      .where('tenant_id', '=', tenantId)
      .where('proposal_id', 'in', proposalIds)
      .orderBy('proposal_id')
      .orderBy('position')
      .execute();
    for (const row of rows) {
      const list = byProposal.get(row.proposal_id) ?? [];
      list.push(row);
      byProposal.set(row.proposal_id, list);
    }
    return byProposal;
  }

  return {
    async getSettings(brandId) {
      const row = await trx
        .selectFrom('pipeline.brand_settings')
        .select([
          'industries',
          'size_bands',
          'regions',
          'roles',
          'notes',
          'probability_lead',
          'probability_contacted',
          'probability_proposal_sent',
          'probability_negotiating',
        ])
        .where('tenant_id', '=', tenantId)
        .where('brand_id', '=', brandId)
        .executeTakeFirst();
      if (row === undefined) return undefined;
      const settings: PipelineSettings = {
        icp: {
          industries: row.industries,
          sizeBands: row.size_bands.map((band) => narrow(SIZE_BANDS, band, 'size band')),
          regions: row.regions,
          roles: row.roles,
          notes: row.notes,
        },
        stageProbabilities: {
          lead: int(row.probability_lead),
          contacted: int(row.probability_contacted),
          proposal_sent: int(row.probability_proposal_sent),
          negotiating: int(row.probability_negotiating),
        },
      };
      return settings;
    },

    saveSettings(brandId, settings, by) {
      const values = {
        industries: [...settings.icp.industries],
        size_bands: [...settings.icp.sizeBands],
        regions: [...settings.icp.regions],
        roles: [...settings.icp.roles],
        notes: settings.icp.notes,
        probability_lead: settings.stageProbabilities.lead,
        probability_contacted: settings.stageProbabilities.contacted,
        probability_proposal_sent: settings.stageProbabilities.proposal_sent,
        probability_negotiating: settings.stageProbabilities.negotiating,
        updated_by_type: by.type,
        updated_by_id: by.id,
      };
      return guarded(trx, async () => {
        await trx
          .insertInto('pipeline.brand_settings')
          .values({ tenant_id: tenantId, brand_id: brandId, ...values })
          .onConflict((conflict) => conflict.columns(['tenant_id', 'brand_id']).doUpdateSet(values))
          .execute();
      });
    },

    insertAccount(account) {
      return guarded(trx, async () => {
        await trx
          .insertInto('pipeline.accounts')
          .values({
            id: account.id,
            tenant_id: tenantId,
            brand_id: account.brandId,
            name: account.name,
            website: account.website,
            industry: account.industry,
            size_band: account.sizeBand,
            region: account.region,
            fit_score: account.fitScore,
            fit_reason: account.fitReason,
            status: account.status,
            source: account.source,
            source_note: account.sourceNote,
            created_by_type: account.createdBy.type,
            created_by_id: account.createdBy.id,
            created_at: account.createdAt,
            updated_at: account.updatedAt,
          })
          .execute();
      });
    },

    async findAccount(brandId, id, lock) {
      let query = trx
        .selectFrom('pipeline.accounts')
        .select(ACCOUNT_COLUMNS)
        .where('tenant_id', '=', tenantId)
        .where('brand_id', '=', brandId)
        .where('id', '=', id);
      if (lock === 'update') query = query.forUpdate();
      const row = await query.executeTakeFirst();
      return row === undefined ? undefined : toAccount(row);
    },

    async updateAccount(account) {
      const row = await trx
        .updateTable('pipeline.accounts')
        .set({
          name: account.name,
          website: account.website,
          industry: account.industry,
          size_band: account.sizeBand,
          region: account.region,
          fit_score: account.fitScore,
          fit_reason: account.fitReason,
          status: account.status,
        })
        .where('tenant_id', '=', tenantId)
        .where('id', '=', account.id)
        .returning('updated_at')
        .executeTakeFirstOrThrow();
      return { ...account, updatedAt: row.updated_at };
    },

    async listAccounts(brandId, filter, request) {
      let query = trx
        .selectFrom('pipeline.accounts')
        .select(ACCOUNT_COLUMNS)
        .where('tenant_id', '=', tenantId)
        .where('brand_id', '=', brandId);
      if (filter.status !== undefined) query = query.where('status', '=', filter.status);
      if (request.after !== undefined) query = query.where('id', '>', request.after);
      const rows = await query
        .orderBy('id')
        .limit(request.limit + 1)
        .execute();
      return page(rows.map(toAccount), request.limit);
    },

    insertContact(contact) {
      return guarded(trx, async () => {
        await trx
          .insertInto('pipeline.contacts')
          .values({
            id: contact.id,
            tenant_id: tenantId,
            brand_id: contact.brandId,
            account_id: contact.accountId,
            full_name: contact.fullName,
            role: contact.role,
            email: contact.email,
            phone: contact.phone,
            source: contact.source,
            source_note: contact.sourceNote,
            created_by_type: contact.createdBy.type,
            created_by_id: contact.createdBy.id,
            created_at: contact.createdAt,
            updated_at: contact.updatedAt,
          })
          .execute();
      });
    },

    async findContact(brandId, id, lock) {
      let query = trx
        .selectFrom('pipeline.contacts')
        .select(CONTACT_COLUMNS)
        .where('tenant_id', '=', tenantId)
        .where('brand_id', '=', brandId)
        .where('id', '=', id);
      if (lock === 'update') query = query.forUpdate();
      if (lock === 'share') query = query.forShare();
      const row = await query.executeTakeFirst();
      return row === undefined ? undefined : toContact(row);
    },

    async updateContact(contact) {
      // Only the opt-out changes in v1: contact details are corrected by adding the right ones.
      const row = await trx
        .updateTable('pipeline.contacts')
        .set({ opted_out: contact.optedOut, opted_out_at: contact.optedOutAt })
        .where('tenant_id', '=', tenantId)
        .where('id', '=', contact.id)
        .returning('updated_at')
        .executeTakeFirstOrThrow();
      return { ...contact, updatedAt: row.updated_at };
    },

    async listContacts(brandId, accountId) {
      const rows = await trx
        .selectFrom('pipeline.contacts')
        .select(CONTACT_COLUMNS)
        .where('tenant_id', '=', tenantId)
        .where('brand_id', '=', brandId)
        .where('account_id', '=', accountId)
        .orderBy('id')
        .limit(500)
        .execute();
      return rows.map(toContact);
    },

    insertDeal(deal) {
      return guarded(trx, async () => {
        await trx
          .insertInto('pipeline.deals')
          .values({
            id: deal.id,
            tenant_id: tenantId,
            brand_id: deal.brandId,
            account_id: deal.accountId,
            title: deal.title,
            offer_text: deal.offerText,
            offer_name: deal.offerName,
            value_minor: deal.valueMinor,
            currency: deal.currency,
            stage: deal.stage,
            expected_close_date: deal.expectedCloseDate,
            stage_changed_at: deal.stageChangedAt,
            created_by_type: deal.createdBy.type,
            created_by_id: deal.createdBy.id,
            created_at: deal.createdAt,
            updated_at: deal.updatedAt,
          })
          .execute();
      });
    },

    async findDeal(brandId, id, lock) {
      let query = trx
        .selectFrom('pipeline.deals')
        .select(DEAL_COLUMNS)
        .where('tenant_id', '=', tenantId)
        .where('brand_id', '=', brandId)
        .where('id', '=', id);
      if (lock === 'update') query = query.forUpdate();
      const row = await query.executeTakeFirst();
      return row === undefined ? undefined : toDeal(row);
    },

    async updateDeal(deal) {
      const row = await trx
        .updateTable('pipeline.deals')
        .set({
          title: deal.title,
          offer_text: deal.offerText,
          offer_name: deal.offerName,
          value_minor: deal.valueMinor,
          expected_close_date: deal.expectedCloseDate,
          stage: deal.stage,
          lost_reason: deal.lostReason,
          lost_note: deal.lostNote,
          stage_changed_at: deal.stageChangedAt,
        })
        .where('tenant_id', '=', tenantId)
        .where('id', '=', deal.id)
        .returning('updated_at')
        .executeTakeFirstOrThrow();
      return { ...deal, updatedAt: row.updated_at };
    },

    async listDeals(brandId, filter, request) {
      let query = trx
        .selectFrom('pipeline.deals')
        .select(DEAL_COLUMNS)
        .where('tenant_id', '=', tenantId)
        .where('brand_id', '=', brandId);
      if (filter.stage !== undefined) query = query.where('stage', '=', filter.stage);
      if (filter.accountId !== undefined) query = query.where('account_id', '=', filter.accountId);
      if (request.after !== undefined) query = query.where('id', '>', request.after);
      const rows = await query
        .orderBy('id')
        .limit(request.limit + 1)
        .execute();
      return page(rows.map(toDeal), request.limit);
    },

    async forecastDeals(brandId, wonSince) {
      const rows = await trx
        .selectFrom('pipeline.deals')
        .select([
          'stage',
          'value_minor',
          'currency',
          sql<string | null>`expected_close_date::text`.as('expected_close_date'),
          'stage_changed_at',
        ])
        .where('tenant_id', '=', tenantId)
        .where('brand_id', '=', brandId)
        .where((eb) =>
          eb.or([
            eb('stage', 'in', [...OPEN_STAGES]),
            eb.and([eb('stage', '=', 'won'), eb('stage_changed_at', '>=', wonSince)]),
          ]),
        )
        .execute();
      return rows.map((row) => ({
        stage: narrow(DEAL_STAGES, row.stage, 'deal stage'),
        valueMinor: int(row.value_minor),
        currency: row.currency,
        expectedCloseDate: row.expected_close_date,
        stageChangedAt: row.stage_changed_at,
      }));
    },

    insertOutreach(draft) {
      return guarded(trx, async () => {
        await trx
          .insertInto('pipeline.outreach_drafts')
          .values({
            id: draft.id,
            tenant_id: tenantId,
            brand_id: draft.brandId,
            account_id: draft.accountId,
            contact_id: draft.contactId,
            deal_id: draft.dealId,
            channel: draft.channel,
            subject: draft.subject,
            body: draft.body,
            ...reviewValues(draft),
            created_by_type: draft.createdBy.type,
            created_by_id: draft.createdBy.id,
            created_at: draft.createdAt,
            updated_at: draft.updatedAt,
          })
          .execute();
      });
    },

    async findOutreach(brandId, id, lock) {
      let query = trx
        .selectFrom('pipeline.outreach_drafts')
        .select(OUTREACH_COLUMNS)
        .where('tenant_id', '=', tenantId)
        .where('brand_id', '=', brandId)
        .where('id', '=', id);
      if (lock === 'update') query = query.forUpdate();
      const row = await query.executeTakeFirst();
      return row === undefined ? undefined : toOutreach(row);
    },

    updateOutreach(draft) {
      return guarded(trx, async () => {
        const row = await trx
          .updateTable('pipeline.outreach_drafts')
          .set(reviewValues(draft))
          .where('tenant_id', '=', tenantId)
          .where('id', '=', draft.id)
          .returning('updated_at')
          .executeTakeFirstOrThrow();
        return { ...draft, updatedAt: row.updated_at };
      });
    },

    async listOutreach(brandId, filter, request) {
      let query = trx
        .selectFrom('pipeline.outreach_drafts')
        .select(OUTREACH_COLUMNS)
        .where('tenant_id', '=', tenantId)
        .where('brand_id', '=', brandId);
      if (filter.status !== undefined) query = query.where('status', '=', filter.status);
      if (filter.accountId !== undefined) query = query.where('account_id', '=', filter.accountId);
      if (request.after !== undefined) query = query.where('id', '>', request.after);
      const rows = await query
        .orderBy('id')
        .limit(request.limit + 1)
        .execute();
      return page(rows.map(toOutreach), request.limit);
    },

    insertProposal(proposal) {
      return guarded(trx, async () => {
        await trx
          .insertInto('pipeline.proposals')
          .values({
            id: proposal.id,
            tenant_id: tenantId,
            brand_id: proposal.brandId,
            deal_id: proposal.dealId,
            title: proposal.title,
            currency: proposal.currency,
            subtotal_minor: proposal.subtotalMinor,
            discount_minor: proposal.discountMinor,
            vat_rate_bp: proposal.vatRateBp,
            vat_minor: proposal.vatMinor,
            total_minor: proposal.totalMinor,
            valid_until: proposal.validUntil,
            body_markdown: proposal.bodyMarkdown,
            outcome_at: proposal.outcomeAt,
            ...reviewValues(proposal),
            created_by_type: proposal.createdBy.type,
            created_by_id: proposal.createdBy.id,
            created_at: proposal.createdAt,
            updated_at: proposal.updatedAt,
          })
          .execute();
        await trx
          .insertInto('pipeline.proposal_lines')
          .values(
            proposal.lines.map((line, position) => ({
              tenant_id: tenantId,
              proposal_id: proposal.id,
              position,
              description: line.description,
              quantity: line.quantity,
              unit_price_minor: line.unitPriceMinor,
              line_total_minor: line.lineTotalMinor,
            })),
          )
          .execute();
      });
    },

    async findProposal(brandId, id, lock) {
      let query = trx
        .selectFrom('pipeline.proposals')
        .select(PROPOSAL_COLUMNS)
        .where('tenant_id', '=', tenantId)
        .where('brand_id', '=', brandId)
        .where('id', '=', id);
      if (lock === 'update') query = query.forUpdate();
      const row = await query.executeTakeFirst();
      if (row === undefined) return undefined;
      return toProposal(row, (await linesOf([row.id])).get(row.id) ?? []);
    },

    async updateProposal(proposal) {
      const row = await trx
        .updateTable('pipeline.proposals')
        .set({ ...reviewValues(proposal), outcome_at: proposal.outcomeAt })
        .where('tenant_id', '=', tenantId)
        .where('id', '=', proposal.id)
        .returning('updated_at')
        .executeTakeFirstOrThrow();
      return { ...proposal, updatedAt: row.updated_at };
    },

    async listProposals(brandId, filter, request) {
      let query = trx
        .selectFrom('pipeline.proposals')
        .select(PROPOSAL_COLUMNS)
        .where('tenant_id', '=', tenantId)
        .where('brand_id', '=', brandId);
      if (filter.status !== undefined) query = query.where('status', '=', filter.status);
      if (filter.dealId !== undefined) query = query.where('deal_id', '=', filter.dealId);
      if (request.after !== undefined) query = query.where('id', '>', request.after);
      const rows = await query
        .orderBy('id')
        .limit(request.limit + 1)
        .execute();
      const lines = await linesOf(rows.slice(0, request.limit).map((row) => row.id));
      return page(
        rows.map((row) => toProposal(row, lines.get(row.id) ?? [])),
        request.limit,
      );
    },
  };
}

/**
 * One transaction per unit of work: the pipeline's rows, the approval request (through
 * `approvalsIn`, bound to the same transaction by the composition root), the audit events and
 * the outbox events commit together.
 */
export function createKyselyPipelineUnitOfWork(deps: {
  readonly db: Database;
  readonly ids: IdGenerator;
  readonly approvalsIn: (trx: ScopedTransaction, scope: PipelineScope) => ApprovalGateway;
}): PipelineUnitOfWork {
  return {
    run: (scope, work) =>
      withAccessScope(deps.db, scope, (trx) =>
        work({
          store: store(trx, scope),
          approvals: deps.approvalsIn(trx, scope),
          effects: {
            audit: (event) =>
              appendAuditEvent(trx, { ...event, tenantId: scope.tenantId }, deps.ids),
            publish: (event) =>
              enqueueOutboxEvent(trx, { ...event, tenantId: scope.tenantId }, deps.ids),
          },
        }),
      ),
  };
}
