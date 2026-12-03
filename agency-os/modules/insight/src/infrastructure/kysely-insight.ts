import {
  createApprovalsService,
  createScopedApprovalsUnitOfWork,
  type ApprovalId,
  type ApprovalScope,
} from '@agency-os/approvals';
import { appendAuditEvent } from '@agency-os/audit';
import {
  withAccessScope,
  type Database,
  type InsightEvidence,
  type InsightFindings,
  type InsightPersonas,
  type ScopedTransaction,
} from '@agency-os/db';
import { ok, type Clock, type IdGenerator, type TenantId, type UserId } from '@agency-os/kernel';
import { enqueueOutboxEvent } from '@agency-os/outbox';
import { sql, type Selectable } from 'kysely';
import type {
  EvidenceStore,
  FindingStore,
  InsightTenantDirectory,
  InsightTransaction,
  InsightUnitOfWork,
  PersonaGate,
  PersonaStore,
} from '../application/ports.js';
import {
  AUDIENCES,
  type Actor,
  type BrandId,
  type EvidenceId,
  type FindingId,
  type PersonaId,
} from '../domain/common.js';
import { EVIDENCE_METHODS, EVIDENCE_SOURCE_TYPES, type Evidence } from '../domain/evidence.js';
import { FINDING_KINDS, type Finding } from '../domain/finding.js';
import {
  LEAD_GOALS,
  PERSONA_APPROVAL_KIND,
  PERSONA_STATUSES,
  type Persona,
} from '../domain/persona.js';

/** The database constrains these values with CHECKs; a mismatch is a bug, so it throws. */
export function narrow<T extends string>(allowed: readonly T[], value: unknown, what: string): T {
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
    throw new Error(`Unexpected ${what} value from database`);
  }
  return value as T;
}

const ACTOR_TYPES = ['user', 'agent', 'system'] as const;
const actor = (type: string, id: string): Actor => ({
  type: narrow(ACTOR_TYPES, type, 'actor type'),
  id,
});

const EVIDENCE_COLUMNS = [
  'id',
  'tenant_id',
  'brand_id',
  'source_type',
  'method',
  'source_url',
  'dataset',
  'excerpt',
  'redacted_items',
  'metric_label',
  'metric_value',
  'recorded_by_type',
  'recorded_by_id',
  'created_at',
] as const;

type EvidenceRow = Pick<Selectable<InsightEvidence>, (typeof EVIDENCE_COLUMNS)[number]> & {
  observed_on: string;
};

const evidenceSelection = [
  ...EVIDENCE_COLUMNS,
  sql<string>`observed_on::text`.as('observed_on'),
] as const;

export function toEvidence(row: EvidenceRow): Evidence {
  return {
    id: row.id as EvidenceId,
    tenantId: row.tenant_id as TenantId,
    brandId: row.brand_id as BrandId,
    sourceType: narrow(EVIDENCE_SOURCE_TYPES, row.source_type, 'evidence source type'),
    method: narrow(EVIDENCE_METHODS, row.method, 'evidence method'),
    sourceUrl: row.source_url,
    dataset: row.dataset,
    excerpt: row.excerpt,
    redactedItems: Number(row.redacted_items),
    metric:
      row.metric_label === null || row.metric_value === null
        ? null
        : { label: row.metric_label, value: row.metric_value },
    observedOn: row.observed_on,
    recordedBy: actor(row.recorded_by_type, row.recorded_by_id),
    createdAt: row.created_at,
  };
}

function evidenceStore(trx: ScopedTransaction, tenantId: TenantId): EvidenceStore {
  const select = (brandId: BrandId) =>
    trx
      .selectFrom('insight.evidence')
      .select(evidenceSelection)
      .where('tenant_id', '=', tenantId)
      .where('brand_id', '=', brandId);
  return {
    async insert(evidence) {
      await trx
        .insertInto('insight.evidence')
        .values({
          id: evidence.id,
          tenant_id: tenantId,
          brand_id: evidence.brandId,
          source_type: evidence.sourceType,
          method: evidence.method,
          source_url: evidence.sourceUrl,
          dataset: evidence.dataset,
          excerpt: evidence.excerpt,
          redacted_items: evidence.redactedItems,
          metric_label: evidence.metric?.label ?? null,
          metric_value: evidence.metric?.value ?? null,
          observed_on: evidence.observedOn,
          recorded_by_type: evidence.recordedBy.type,
          recorded_by_id: evidence.recordedBy.id,
          created_at: evidence.createdAt,
          updated_at: evidence.createdAt,
        })
        .execute();
    },
    async list(brandId, query) {
      let rows = select(brandId);
      if (query.sourceType !== undefined) rows = rows.where('source_type', '=', query.sourceType);
      return (
        await rows.orderBy('observed_on', 'desc').orderBy('id', 'desc').limit(query.limit).execute()
      ).map(toEvidence);
    },
    async byIds(brandId, ids) {
      if (ids.length === 0) return [];
      return (
        await select(brandId)
          .where('id', 'in', [...ids])
          .execute()
      ).map(toEvidence);
    },
    async countBySourceType(brandId) {
      const rows = await trx
        .selectFrom('insight.evidence')
        .select(['source_type', sql<string>`count(*)`.as('count')])
        .where('tenant_id', '=', tenantId)
        .where('brand_id', '=', brandId)
        .groupBy('source_type')
        .orderBy('source_type')
        .execute();
      return rows.map((row) => ({
        sourceType: narrow(EVIDENCE_SOURCE_TYPES, row.source_type, 'evidence source type'),
        count: Number(row.count),
      }));
    },
  };
}

const FINDING_COLUMNS = [
  'id',
  'tenant_id',
  'brand_id',
  'kind',
  'audience',
  'statement',
  'created_by_type',
  'created_by_id',
  'created_at',
] as const;

type FindingRow = Pick<Selectable<InsightFindings>, (typeof FINDING_COLUMNS)[number]>;

export function toFinding(row: FindingRow, evidenceIds: readonly string[]): Finding {
  return {
    id: row.id as FindingId,
    tenantId: row.tenant_id as TenantId,
    brandId: row.brand_id as BrandId,
    kind: narrow(FINDING_KINDS, row.kind, 'finding kind'),
    audience: row.audience === null ? null : narrow(AUDIENCES, row.audience, 'audience'),
    statement: row.statement,
    evidenceIds: evidenceIds as EvidenceId[],
    createdBy: actor(row.created_by_type, row.created_by_id),
    createdAt: row.created_at,
  };
}

function findingStore(trx: ScopedTransaction, tenantId: TenantId): FindingStore {
  const select = (brandId: BrandId) =>
    trx
      .selectFrom('insight.findings')
      .select(FINDING_COLUMNS)
      .where('tenant_id', '=', tenantId)
      .where('brand_id', '=', brandId);
  /** Evidence ids of the findings, in the order they were linked. */
  async function links(findingIds: readonly string[]): Promise<Map<string, string[]>> {
    const byFinding = new Map<string, string[]>();
    if (findingIds.length === 0) return byFinding;
    const rows = await trx
      .selectFrom('insight.finding_evidence')
      .select(['finding_id', 'evidence_id'])
      .where('tenant_id', '=', tenantId)
      .where('finding_id', 'in', [...findingIds])
      .orderBy('created_at')
      .orderBy('evidence_id')
      .execute();
    for (const row of rows) {
      const list = byFinding.get(row.finding_id) ?? [];
      list.push(row.evidence_id);
      byFinding.set(row.finding_id, list);
    }
    return byFinding;
  }
  const withLinks = async (rows: readonly FindingRow[]) => {
    const byFinding = await links(rows.map((row) => row.id));
    return rows.map((row) => toFinding(row, byFinding.get(row.id) ?? []));
  };
  const insertLinks = async (findingId: string, evidenceIds: readonly string[]) => {
    await trx
      .insertInto('insight.finding_evidence')
      .values(
        evidenceIds.map((evidenceId) => ({
          tenant_id: tenantId,
          finding_id: findingId,
          evidence_id: evidenceId,
        })),
      )
      .onConflict((conflict) => conflict.doNothing())
      .execute();
  };
  return {
    async insert(finding) {
      await trx
        .insertInto('insight.findings')
        .values({
          id: finding.id,
          tenant_id: tenantId,
          brand_id: finding.brandId,
          kind: finding.kind,
          audience: finding.audience,
          statement: finding.statement,
          created_by_type: finding.createdBy.type,
          created_by_id: finding.createdBy.id,
          created_at: finding.createdAt,
          updated_at: finding.createdAt,
        })
        .execute();
      await insertLinks(finding.id, finding.evidenceIds);
    },
    async addEvidence(finding, evidenceIds) {
      await insertLinks(finding.id, evidenceIds);
      const byFinding = await links([finding.id]);
      return { ...finding, evidenceIds: (byFinding.get(finding.id) ?? []) as EvidenceId[] };
    },
    async find(brandId, id) {
      const row = await select(brandId).where('id', '=', id).executeTakeFirst();
      if (row === undefined) return undefined;
      const [finding] = await withLinks([row]);
      return finding;
    },
    async list(brandId, query) {
      let rows = select(brandId);
      if (query.kind !== undefined) rows = rows.where('kind', '=', query.kind);
      return withLinks(await rows.orderBy('id', 'desc').limit(query.limit).execute());
    },
    async byIds(brandId, ids) {
      if (ids.length === 0) return [];
      return withLinks(
        await select(brandId)
          .where('id', 'in', [...ids])
          .execute(),
      );
    },
  };
}

const PERSONA_COLUMNS = [
  'id',
  'tenant_id',
  'brand_id',
  'name',
  'audience',
  'description',
  'lead_goal',
  'cta',
  'status',
  'open_approval_id',
  'last_confirmed_at',
  'decided_by',
  'decided_at',
  'stale_since',
  'retired_at',
  'created_by_type',
  'created_by_id',
  'created_at',
  'updated_at',
] as const;

type PersonaRow = Pick<Selectable<InsightPersonas>, (typeof PERSONA_COLUMNS)[number]>;

export function toPersona(row: PersonaRow, findingIds: readonly string[]): Persona {
  return {
    id: row.id as PersonaId,
    tenantId: row.tenant_id as TenantId,
    brandId: row.brand_id as BrandId,
    name: row.name,
    audience: narrow(AUDIENCES, row.audience, 'audience'),
    description: row.description,
    leadGoal: narrow(LEAD_GOALS, row.lead_goal, 'lead goal'),
    cta: row.cta,
    findingIds: findingIds as FindingId[],
    status: narrow(PERSONA_STATUSES, row.status, 'persona status'),
    openApprovalId: row.open_approval_id,
    lastConfirmedAt: row.last_confirmed_at,
    decidedBy: row.decided_by as UserId | null,
    decidedAt: row.decided_at,
    staleSince: row.stale_since,
    retiredAt: row.retired_at,
    createdBy: actor(row.created_by_type, row.created_by_id),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function personaStore(trx: ScopedTransaction, tenantId: TenantId): PersonaStore {
  const select = () =>
    trx.selectFrom('insight.personas').select(PERSONA_COLUMNS).where('tenant_id', '=', tenantId);
  async function withLinks(rows: readonly PersonaRow[]): Promise<Persona[]> {
    if (rows.length === 0) return [];
    const links = await trx
      .selectFrom('insight.persona_findings')
      .select(['persona_id', 'finding_id'])
      .where('tenant_id', '=', tenantId)
      .where(
        'persona_id',
        'in',
        rows.map((row) => row.id),
      )
      .orderBy('created_at')
      .orderBy('finding_id')
      .execute();
    const byPersona = new Map<string, string[]>();
    for (const link of links) {
      const list = byPersona.get(link.persona_id) ?? [];
      list.push(link.finding_id);
      byPersona.set(link.persona_id, list);
    }
    return rows.map((row) => toPersona(row, byPersona.get(row.id) ?? []));
  }
  return {
    async insert(persona) {
      await trx
        .insertInto('insight.personas')
        .values({
          id: persona.id,
          tenant_id: tenantId,
          brand_id: persona.brandId,
          name: persona.name,
          audience: persona.audience,
          description: persona.description,
          lead_goal: persona.leadGoal,
          cta: persona.cta,
          status: persona.status,
          open_approval_id: persona.openApprovalId,
          last_confirmed_at: persona.lastConfirmedAt,
          decided_by: persona.decidedBy,
          decided_at: persona.decidedAt,
          stale_since: persona.staleSince,
          retired_at: persona.retiredAt,
          created_by_type: persona.createdBy.type,
          created_by_id: persona.createdBy.id,
          created_at: persona.createdAt,
          updated_at: persona.updatedAt,
        })
        .execute();
      await trx
        .insertInto('insight.persona_findings')
        .values(
          persona.findingIds.map((findingId) => ({
            tenant_id: tenantId,
            persona_id: persona.id,
            finding_id: findingId,
          })),
        )
        .execute();
    },
    async update(persona) {
      const row = await trx
        .updateTable('insight.personas')
        .set({
          status: persona.status,
          open_approval_id: persona.openApprovalId,
          last_confirmed_at: persona.lastConfirmedAt,
          decided_by: persona.decidedBy,
          decided_at: persona.decidedAt,
          stale_since: persona.staleSince,
          retired_at: persona.retiredAt,
        })
        .where('tenant_id', '=', tenantId)
        .where('id', '=', persona.id)
        .returning(PERSONA_COLUMNS)
        .executeTakeFirstOrThrow();
      return toPersona(row, persona.findingIds);
    },
    async find(brandId, id, forUpdate) {
      let query = select().where('brand_id', '=', brandId).where('id', '=', id);
      if (forUpdate) query = query.forUpdate();
      const row = await query.executeTakeFirst();
      if (row === undefined) return undefined;
      const [persona] = await withLinks([row]);
      return persona;
    },
    async list(brandId, query) {
      let rows = select().where('brand_id', '=', brandId);
      if (query.status !== undefined) rows = rows.where('status', '=', query.status);
      return withLinks(await rows.orderBy('id', 'desc').limit(query.limit).execute());
    },
    async byIds(brandId, ids) {
      if (ids.length === 0) return [];
      return withLinks(
        await select()
          .where('brand_id', '=', brandId)
          .where('id', 'in', [...ids])
          .execute(),
      );
    },
    async confirmedForRecheck(limit) {
      return withLinks(
        await select()
          .where('status', '=', 'confirmed')
          .orderBy('brand_id')
          .orderBy('id')
          .limit(limit)
          .execute(),
      );
    },
  };
}

/**
 * Persona confirmation as `insight.persona` approvals, through the approvals service bound to the
 * persona's own transaction (as content reviews and playbook lessons are). Only this module
 * decides the kind.
 */
function personaGate(
  trx: ScopedTransaction,
  scope: ApprovalScope,
  ids: IdGenerator,
  clock: Clock,
): PersonaGate {
  const approvals = createApprovalsService({
    uow: createScopedApprovalsUnitOfWork(trx, scope, ids),
    ids,
    clock,
    moduleDecidedKinds: [PERSONA_APPROVAL_KIND],
  });
  return {
    async open(request) {
      const opened = await approvals.request({
        id: request.approvalId as ApprovalId,
        tenantId: scope.tenantId,
        kind: PERSONA_APPROVAL_KIND,
        subject: { type: 'persona', id: request.persona.id },
        requestedBy: request.requestedBy,
        payload: request.summary,
      });
      return opened.ok ? ok(undefined) : opened;
    },
    async decide(decision) {
      const decided = await approvals.decide({
        tenantId: scope.tenantId,
        approvalId: decision.approvalId as ApprovalId,
        kind: PERSONA_APPROVAL_KIND,
        decision: decision.decision,
        decidedBy: decision.by,
        ...(decision.note !== undefined && { note: decision.note }),
      });
      return decided.ok ? ok(undefined) : decided;
    },
  };
}

/** One transaction per unit of work: evidence, findings, personas, approvals, audit and outbox. */
export function createKyselyInsightUnitOfWork(deps: {
  readonly db: Database;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}): InsightUnitOfWork {
  return {
    run: (scope, work) =>
      withAccessScope(deps.db, scope, (trx) => {
        const tx: InsightTransaction = {
          evidence: evidenceStore(trx, scope.tenantId),
          findings: findingStore(trx, scope.tenantId),
          personas: personaStore(trx, scope.tenantId),
          gate: personaGate(trx, scope, deps.ids, deps.clock),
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

/**
 * Cross-tenant list for the scheduler (the outbox relay's role, which sees only the tenant id and
 * status of confirmed personas).
 */
export function createInsightTenantDirectory(scheduler: Database): InsightTenantDirectory {
  return {
    async withConfirmedPersonas(page) {
      let query = scheduler
        .selectFrom('insight.personas')
        .select('tenant_id')
        .distinct()
        .where('status', '=', 'confirmed')
        .orderBy('tenant_id')
        .limit(page.limit);
      if (page.after !== undefined) query = query.where('tenant_id', '>', page.after);
      return (await query.execute()).map((row) => row.tenant_id as TenantId);
    },
  };
}
