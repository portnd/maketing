import {
  createApprovalsService,
  createScopedApprovalsUnitOfWork,
  type ApprovalId,
  type ApprovalScope,
} from '@agency-os/approvals';
import { appendAuditEvent } from '@agency-os/audit';
import { withAccessScope, type Database, type ScopedTransaction } from '@agency-os/db';
import { ok, type Clock, type IdGenerator, type TenantId } from '@agency-os/kernel';
import { enqueueOutboxEvent } from '@agency-os/outbox';
import { sql } from 'kysely';
import type {
  BriefStore,
  CompetitorStore,
  DossierStore,
  GeoStore,
  KeywordStore,
  LaunchStore,
  LaunchTransaction,
  LaunchUnitOfWork,
  OpportunityStore,
  PerformanceStore,
  ProgramStore,
  ResearchGate,
  ScopeStore,
  StageChangeRecord,
} from '../application/ports.js';
import type { LaunchBrief } from '../domain/brief.js';
import {
  AUDIENCES,
  INTENTS,
  LANGUAGES,
  type Actor,
  type BrandId,
  type CompetitorGapId,
  type CompetitorId,
  type GeoObservationId,
  type GeoQuestionId,
  type KeywordId,
  type LaunchProjectId,
  type OpportunityId,
  type PerformanceRunId,
  type ResearchProgramId,
} from '../domain/common.js';
import type { Competitor, CompetitorGap } from '../domain/competitor.js';
import { GEO_ASSISTANTS, type GeoObservation, type GeoQuestion } from '../domain/geo.js';
import { KEYWORD_SOURCES, VOLUME_SOURCES, type Keyword } from '../domain/keyword.js';
import {
  EXCLUSION_REASONS,
  OPPORTUNITY_FORMATS,
  OPPORTUNITY_STATUSES,
  type Opportunity,
} from '../domain/opportunity.js';
import {
  FIELD_SOURCES,
  KEY_MODES,
  PERFORMANCE_STRATEGIES,
  RUN_STATUSES,
  type PerformanceRun,
} from '../domain/performance.js';
import {
  PROGRAM_STAGES,
  RESEARCH_APPROVAL_KIND,
  RESEARCH_GATE,
  type ResearchProgram,
} from '../domain/program.js';
import type { ResearchScope } from '../domain/scope.js';
import {
  LEGACY_GATES,
  OPEN_STAGES,
  REOPEN_REASONS,
  STAGE_ACTIONS,
  type LaunchProject,
} from '../domain/stage.js';
import { audiencesSchema, baselineSchema, geoSummarySchema, stored } from './json-schemas.js';

/** The database constrains these values with CHECKs; a mismatch is a bug, so it throws. */
export function narrow<T extends string>(allowed: readonly T[], value: unknown, what: string): T {
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
    throw new Error(`Unexpected ${what} value from database`);
  }
  return value as T;
}

const nullable = <T extends string>(
  allowed: readonly T[],
  value: string | null,
  what: string,
): T | null => (value === null ? null : narrow(allowed, value, what));

const ACTOR_TYPES = ['user', 'agent', 'system'] as const;
const actor = (type: string, id: string): Actor => ({
  type: narrow(ACTOR_TYPES, type, 'actor type'),
  id,
});

/**
 * Research rows written before ADR 0046 were backfilled with their program, and every new row
 * carries one; a row without it is a bug, so it throws.
 */
export function programOf(value: string | null): ResearchProgramId {
  if (value === null) throw new Error('Unexpected research row without a program');
  return value as ResearchProgramId;
}

/** bigint and numeric columns arrive as strings. */
const num = (value: string | number): number => Number(value);
const numOrNull = (value: string | number | null): number | null =>
  value === null ? null : Number(value);

// ---- launch projects ----------------------------------------------------------------------------

const PROJECT_COLUMNS = [
  'id',
  'tenant_id',
  'brand_id',
  'stage',
  'brief_version',
  'approved_brief_version',
  'research_program_id',
  'research_dossier_version',
  'created_by_type',
  'created_by_id',
  'created_at',
  'updated_at',
] as const;

interface ProjectRow {
  id: string;
  tenant_id: string;
  brand_id: string;
  stage: string;
  brief_version: string | number;
  approved_brief_version: string | number | null;
  research_program_id: string | null;
  research_dossier_version: string | number | null;
  created_by_type: string;
  created_by_id: string;
  created_at: Date;
  updated_at: Date;
}

export function toProject(row: ProjectRow): LaunchProject {
  return {
    id: row.id as LaunchProjectId,
    tenantId: row.tenant_id as TenantId,
    brandId: row.brand_id as BrandId,
    stage: narrow(OPEN_STAGES, row.stage, 'launch stage'),
    briefVersion: num(row.brief_version),
    approvedBriefVersion: numOrNull(row.approved_brief_version),
    researchProgramId: row.research_program_id as ResearchProgramId | null,
    researchDossierVersion: numOrNull(row.research_dossier_version),
    createdBy: actor(row.created_by_type, row.created_by_id),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function launchStore(trx: ScopedTransaction, tenantId: TenantId): LaunchStore {
  return {
    async insert(project) {
      await trx
        .insertInto('web.launch_projects')
        .values({
          id: project.id,
          tenant_id: tenantId,
          brand_id: project.brandId,
          stage: project.stage,
          brief_version: project.briefVersion,
          approved_brief_version: project.approvedBriefVersion,
          research_program_id: project.researchProgramId,
          research_dossier_version: project.researchDossierVersion,
          created_by_type: project.createdBy.type,
          created_by_id: project.createdBy.id,
          created_at: project.createdAt,
          updated_at: project.updatedAt,
        })
        .execute();
    },
    async find(brandId, forUpdate) {
      let query = trx
        .selectFrom('web.launch_projects')
        .select(PROJECT_COLUMNS)
        .where('tenant_id', '=', tenantId)
        .where('brand_id', '=', brandId);
      if (forUpdate) query = query.forUpdate();
      const row = await query.executeTakeFirst();
      return row === undefined ? undefined : toProject(row);
    },
    async update(project) {
      const row = await trx
        .updateTable('web.launch_projects')
        .set({
          stage: project.stage,
          brief_version: project.briefVersion,
          approved_brief_version: project.approvedBriefVersion,
          research_program_id: project.researchProgramId,
          research_dossier_version: project.researchDossierVersion,
        })
        .where('tenant_id', '=', tenantId)
        .where('id', '=', project.id)
        .returning(PROJECT_COLUMNS)
        .executeTakeFirstOrThrow();
      return toProject(row);
    },
    async recordChange(change) {
      await trx
        .insertInto('web.launch_stage_changes')
        .values({
          id: change.id,
          tenant_id: tenantId,
          project_id: change.projectId,
          from_stage: change.from,
          to_stage: change.to,
          action: change.action,
          gate: change.gate,
          approval_id: change.approvalId,
          reason: change.reason,
          note: change.note,
          actor_type: change.actor.type,
          actor_id: change.actor.id,
          occurred_at: change.occurredAt,
        })
        .execute();
    },
    async changes(projectId, limit) {
      const rows = await trx
        .selectFrom('web.launch_stage_changes')
        .select([
          'id',
          'from_stage',
          'to_stage',
          'action',
          'gate',
          'approval_id',
          'reason',
          'note',
          'actor_type',
          'actor_id',
          'occurred_at',
        ])
        .where('tenant_id', '=', tenantId)
        .where('project_id', '=', projectId)
        .orderBy('occurred_at')
        .orderBy('id')
        .limit(limit)
        .execute();
      return rows.map((row): StageChangeRecord => ({
        id: row.id,
        from: nullable(OPEN_STAGES, row.from_stage, 'launch stage'),
        to: narrow(OPEN_STAGES, row.to_stage, 'launch stage'),
        action: narrow(STAGE_ACTIONS, row.action, 'stage action'),
        gate: nullable(LEGACY_GATES, row.gate, 'launch gate'),
        approvalId: row.approval_id,
        reason: nullable(REOPEN_REASONS, row.reason, 'reopen reason'),
        note: row.note,
        actor: actor(row.actor_type, row.actor_id),
        occurredAt: row.occurred_at,
      }));
    },
  };
}

// ---- briefs -------------------------------------------------------------------------------------

function briefStore(trx: ScopedTransaction, tenantId: TenantId): BriefStore {
  return {
    async insert(brief) {
      await trx
        .insertInto('web.launch_briefs')
        .values({
          id: brief.id,
          tenant_id: tenantId,
          project_id: brief.projectId,
          version: brief.version,
          goals: [...brief.goals],
          audiences: JSON.stringify(brief.audiences),
          current_site_url: brief.currentSiteUrl,
          constraints: [...brief.constraints],
          baseline: JSON.stringify(brief.baseline),
          created_by_type: brief.createdBy.type,
          created_by_id: brief.createdBy.id,
          created_at: brief.createdAt,
          updated_at: brief.createdAt,
        })
        .execute();
    },
    async latest(projectId) {
      const row = await trx
        .selectFrom('web.launch_briefs')
        .select([
          'id',
          'project_id',
          'version',
          'goals',
          'audiences',
          'current_site_url',
          'constraints',
          'baseline',
          'created_by_type',
          'created_by_id',
          'created_at',
        ])
        .where('tenant_id', '=', tenantId)
        .where('project_id', '=', projectId)
        .orderBy('version', 'desc')
        .limit(1)
        .executeTakeFirst();
      if (row === undefined) return undefined;
      return {
        id: row.id,
        tenantId,
        projectId: row.project_id as LaunchProjectId,
        version: num(row.version),
        goals: row.goals,
        audiences: stored(audiencesSchema, row.audiences, 'brief audiences'),
        currentSiteUrl: row.current_site_url,
        constraints: row.constraints,
        baseline: stored(baselineSchema, row.baseline, 'brief baseline'),
        createdBy: actor(row.created_by_type, row.created_by_id),
        createdAt: row.created_at,
      } satisfies LaunchBrief;
    },
  };
}

// ---- research programs and scopes ----------------------------------------------------------------

const PROGRAM_COLUMNS = [
  'id',
  'tenant_id',
  'brand_id',
  'stage',
  'open_gate',
  'open_approval_id',
  'scope_version',
  'submitted_dossier_version',
  'approved_dossier_version',
  'performance_waiver',
  'created_by_type',
  'created_by_id',
  'created_at',
  'updated_at',
] as const;

interface ProgramRow {
  id: string;
  tenant_id: string;
  brand_id: string;
  stage: string;
  open_gate: string | null;
  open_approval_id: string | null;
  scope_version: string | number;
  submitted_dossier_version: string | number | null;
  approved_dossier_version: string | number | null;
  performance_waiver: string | null;
  created_by_type: string;
  created_by_id: string;
  created_at: Date;
  updated_at: Date;
}

export function toProgram(row: ProgramRow): ResearchProgram {
  return {
    id: row.id as ResearchProgramId,
    tenantId: row.tenant_id as TenantId,
    brandId: row.brand_id as BrandId,
    stage: narrow(PROGRAM_STAGES, row.stage, 'research stage'),
    openGate: nullable([RESEARCH_GATE], row.open_gate, 'research gate'),
    openApprovalId: row.open_approval_id,
    scopeVersion: num(row.scope_version),
    submittedDossierVersion: numOrNull(row.submitted_dossier_version),
    approvedDossierVersion: numOrNull(row.approved_dossier_version),
    performanceWaiver: row.performance_waiver,
    createdBy: actor(row.created_by_type, row.created_by_id),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function programStore(trx: ScopedTransaction, tenantId: TenantId): ProgramStore {
  const find = async (brandId: BrandId, forUpdate: boolean) => {
    let query = trx
      .selectFrom('web.research_programs')
      .select(PROGRAM_COLUMNS)
      .where('tenant_id', '=', tenantId)
      .where('brand_id', '=', brandId);
    if (forUpdate) query = query.forUpdate();
    const row = await query.executeTakeFirst();
    return row === undefined ? undefined : toProgram(row);
  };
  return {
    find,
    async ensure(program) {
      // Two first writes for one brand race here: one inserts, the other waits for it and reads it.
      const inserted = await trx
        .insertInto('web.research_programs')
        .values({
          id: program.id,
          tenant_id: tenantId,
          brand_id: program.brandId,
          stage: program.stage,
          open_gate: program.openGate,
          open_approval_id: program.openApprovalId,
          scope_version: program.scopeVersion,
          submitted_dossier_version: program.submittedDossierVersion,
          approved_dossier_version: program.approvedDossierVersion,
          performance_waiver: program.performanceWaiver,
          created_by_type: program.createdBy.type,
          created_by_id: program.createdBy.id,
          created_at: program.createdAt,
          updated_at: program.updatedAt,
        })
        .onConflict((conflict) => conflict.columns(['tenant_id', 'brand_id']).doNothing())
        .returning('id')
        .executeTakeFirst();
      const stored = await find(program.brandId, true);
      /* v8 ignore next -- the row was just inserted or already existed */
      if (stored === undefined) throw new Error('A research program was lost');
      return { program: stored, created: inserted !== undefined };
    },
    async update(program) {
      const row = await trx
        .updateTable('web.research_programs')
        .set({
          stage: program.stage,
          open_gate: program.openGate,
          open_approval_id: program.openApprovalId,
          scope_version: program.scopeVersion,
          submitted_dossier_version: program.submittedDossierVersion,
          approved_dossier_version: program.approvedDossierVersion,
          performance_waiver: program.performanceWaiver,
        })
        .where('tenant_id', '=', tenantId)
        .where('id', '=', program.id)
        .returning(PROGRAM_COLUMNS)
        .executeTakeFirstOrThrow();
      return toProgram(row);
    },
  };
}

function scopeStore(trx: ScopedTransaction, tenantId: TenantId): ScopeStore {
  return {
    async insert(scope) {
      await trx
        .insertInto('web.research_scopes')
        .values({
          id: scope.id,
          tenant_id: tenantId,
          program_id: scope.programId,
          version: scope.version,
          goals: [...scope.goals],
          audiences: JSON.stringify(scope.audiences),
          current_site_url: scope.currentSiteUrl,
          constraints: [...scope.constraints],
          baseline: JSON.stringify(scope.baseline),
          created_by_type: scope.createdBy.type,
          created_by_id: scope.createdBy.id,
          created_at: scope.createdAt,
          updated_at: scope.createdAt,
        })
        .execute();
    },
    async latest(programId) {
      const row = await trx
        .selectFrom('web.research_scopes')
        .select([
          'id',
          'program_id',
          'version',
          'goals',
          'audiences',
          'current_site_url',
          'constraints',
          'baseline',
          'created_by_type',
          'created_by_id',
          'created_at',
        ])
        .where('tenant_id', '=', tenantId)
        .where('program_id', '=', programId)
        .orderBy('version', 'desc')
        .limit(1)
        .executeTakeFirst();
      if (row === undefined) return undefined;
      return {
        id: row.id,
        tenantId,
        programId: row.program_id as ResearchProgramId,
        version: num(row.version),
        goals: row.goals,
        audiences: stored(audiencesSchema, row.audiences, 'scope audiences'),
        currentSiteUrl: row.current_site_url,
        constraints: row.constraints,
        baseline: stored(baselineSchema, row.baseline, 'scope baseline'),
        createdBy: actor(row.created_by_type, row.created_by_id),
        createdAt: row.created_at,
      } satisfies ResearchScope;
    },
  };
}

// ---- keywords -----------------------------------------------------------------------------------

const KEYWORD_COLUMNS = [
  'id',
  'program_id',
  'query',
  'language',
  'intent',
  'cluster',
  'source',
  'volume_min',
  'volume_max',
  'volume_source',
  'evidence_id',
  'mentions_health',
  'recorded_by_type',
  'recorded_by_id',
  'created_at',
  'updated_at',
] as const;

interface KeywordRow {
  id: string;
  program_id: string | null;
  query: string;
  language: string;
  intent: string;
  cluster: string;
  source: string;
  volume_min: string | number | null;
  volume_max: string | number | null;
  volume_source: string | null;
  evidence_id: string | null;
  mentions_health: boolean;
  recorded_by_type: string;
  recorded_by_id: string;
  created_at: Date;
  updated_at: Date;
}

export function toKeyword(row: KeywordRow, tenantId: TenantId): Keyword {
  const source = nullable(VOLUME_SOURCES, row.volume_source, 'volume source');
  return {
    id: row.id as KeywordId,
    tenantId,
    programId: programOf(row.program_id),
    query: row.query,
    language: narrow(LANGUAGES, row.language, 'language'),
    intent: narrow(INTENTS, row.intent, 'intent'),
    cluster: row.cluster,
    source: narrow(KEYWORD_SOURCES, row.source, 'keyword source'),
    volume:
      source === null || row.volume_min === null || row.volume_max === null
        ? null
        : { min: num(row.volume_min), max: num(row.volume_max), source },
    evidenceId: row.evidence_id,
    mentionsHealth: row.mentions_health,
    recordedBy: actor(row.recorded_by_type, row.recorded_by_id),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function keywordStore(trx: ScopedTransaction, tenantId: TenantId): KeywordStore {
  const select = (programId: ResearchProgramId) =>
    trx
      .selectFrom('web.keywords')
      .select(KEYWORD_COLUMNS)
      .where('tenant_id', '=', tenantId)
      .where('program_id', '=', programId);
  return {
    async upsert(keyword) {
      const values = {
        language: keyword.language,
        intent: keyword.intent,
        cluster: keyword.cluster,
        source: keyword.source,
        volume_min: keyword.volume?.min ?? null,
        volume_max: keyword.volume?.max ?? null,
        volume_source: keyword.volume?.source ?? null,
        evidence_id: keyword.evidenceId,
        mentions_health: keyword.mentionsHealth,
        recorded_by_type: keyword.recordedBy.type,
        recorded_by_id: keyword.recordedBy.id,
      };
      const row = await trx
        .insertInto('web.keywords')
        .values({
          id: keyword.id,
          tenant_id: tenantId,
          program_id: keyword.programId,
          query: keyword.query,
          ...values,
          created_at: keyword.createdAt,
          updated_at: keyword.updatedAt,
        })
        .onConflict((conflict) =>
          conflict.columns(['tenant_id', 'program_id', 'query']).doUpdateSet(values),
        )
        .returning(KEYWORD_COLUMNS)
        .executeTakeFirstOrThrow();
      return toKeyword(row, tenantId);
    },
    async list(programId, limit) {
      return (
        await select(programId).orderBy('cluster').orderBy('query').limit(limit).execute()
      ).map((row) => toKeyword(row, tenantId));
    },
    async byIds(programId, ids) {
      if (ids.length === 0) return [];
      return (
        await select(programId)
          .where('id', 'in', [...ids])
          .execute()
      ).map((row) => toKeyword(row, tenantId));
    },
    async exists(programId, query) {
      const row = await select(programId).where('query', '=', query).executeTakeFirst();
      return row !== undefined;
    },
    async count(programId) {
      const row = await trx
        .selectFrom('web.keywords')
        .select(sql<string>`count(*)`.as('count'))
        .where('tenant_id', '=', tenantId)
        .where('program_id', '=', programId)
        .executeTakeFirstOrThrow();
      return num(row.count);
    },
  };
}

// ---- competitors and gaps -----------------------------------------------------------------------

const COMPETITOR_COLUMNS = [
  'id',
  'program_id',
  'name',
  'site_url',
  'host',
  'evidence_id',
  'recorded_by_type',
  'recorded_by_id',
  'created_at',
] as const;

const GAP_COLUMNS = [
  'id',
  'program_id',
  'competitor_id',
  'topic',
  'cluster',
  'page_url',
  'evidence_id',
  'note',
  'recorded_by_type',
  'recorded_by_id',
  'created_at',
] as const;

function competitorStore(trx: ScopedTransaction, tenantId: TenantId): CompetitorStore {
  const select = (programId: ResearchProgramId) =>
    trx
      .selectFrom('web.competitors')
      .select(COMPETITOR_COLUMNS)
      .where('tenant_id', '=', tenantId)
      .where('program_id', '=', programId);
  const toCompetitor = (row: {
    id: string;
    program_id: string | null;
    name: string;
    site_url: string;
    host: string;
    evidence_id: string | null;
    recorded_by_type: string;
    recorded_by_id: string;
    created_at: Date;
  }): Competitor => ({
    id: row.id as CompetitorId,
    tenantId,
    programId: programOf(row.program_id),
    name: row.name,
    siteUrl: row.site_url,
    host: row.host,
    evidenceId: row.evidence_id,
    recordedBy: actor(row.recorded_by_type, row.recorded_by_id),
    createdAt: row.created_at,
  });
  return {
    async insert(competitor) {
      await trx
        .insertInto('web.competitors')
        .values({
          id: competitor.id,
          tenant_id: tenantId,
          program_id: competitor.programId,
          name: competitor.name,
          site_url: competitor.siteUrl,
          host: competitor.host,
          evidence_id: competitor.evidenceId,
          recorded_by_type: competitor.recordedBy.type,
          recorded_by_id: competitor.recordedBy.id,
          created_at: competitor.createdAt,
          updated_at: competitor.createdAt,
        })
        .execute();
    },
    async find(programId, id) {
      const row = await select(programId).where('id', '=', id).executeTakeFirst();
      return row === undefined ? undefined : toCompetitor(row);
    },
    async byHost(programId, host) {
      const row = await select(programId).where('host', '=', host).executeTakeFirst();
      return row === undefined ? undefined : toCompetitor(row);
    },
    async list(programId) {
      return (await select(programId).orderBy('created_at').orderBy('id').execute()).map(
        toCompetitor,
      );
    },
    async insertGap(gap) {
      await trx
        .insertInto('web.competitor_gaps')
        .values({
          id: gap.id,
          tenant_id: tenantId,
          program_id: gap.programId,
          competitor_id: gap.competitorId,
          topic: gap.topic,
          cluster: gap.cluster,
          page_url: gap.pageUrl,
          evidence_id: gap.evidenceId,
          note: gap.note,
          recorded_by_type: gap.recordedBy.type,
          recorded_by_id: gap.recordedBy.id,
          created_at: gap.createdAt,
          updated_at: gap.createdAt,
        })
        .execute();
    },
    async listGaps(programId, limit) {
      const rows = await trx
        .selectFrom('web.competitor_gaps')
        .select(GAP_COLUMNS)
        .where('tenant_id', '=', tenantId)
        .where('program_id', '=', programId)
        .orderBy('id')
        .limit(limit)
        .execute();
      return rows.map((row): CompetitorGap => ({
        id: row.id as CompetitorGapId,
        tenantId,
        programId: programOf(row.program_id),
        competitorId: row.competitor_id as CompetitorId,
        topic: row.topic,
        cluster: row.cluster,
        pageUrl: row.page_url,
        evidenceId: row.evidence_id,
        note: row.note,
        recordedBy: actor(row.recorded_by_type, row.recorded_by_id),
        createdAt: row.created_at,
      }));
    },
    async gapExists(competitorId, topic) {
      const row = await trx
        .selectFrom('web.competitor_gaps')
        .select('id')
        .where('tenant_id', '=', tenantId)
        .where('competitor_id', '=', competitorId)
        .where('topic', '=', topic)
        .executeTakeFirst();
      return row !== undefined;
    },
    async countGaps(programId) {
      const row = await trx
        .selectFrom('web.competitor_gaps')
        .select(sql<string>`count(*)`.as('count'))
        .where('tenant_id', '=', tenantId)
        .where('program_id', '=', programId)
        .executeTakeFirstOrThrow();
      return num(row.count);
    },
  };
}

// ---- opportunities ------------------------------------------------------------------------------

const OPPORTUNITY_COLUMNS = [
  'id',
  'program_id',
  'title',
  'cluster',
  'intent',
  'audience',
  'format',
  'angle',
  'status',
  'exclusion_reason',
  'alternative_angle',
  'content_item_id',
  'sent_at',
  'recorded_by_type',
  'recorded_by_id',
  'created_at',
  'updated_at',
] as const;

interface OpportunityRow {
  id: string;
  program_id: string | null;
  title: string;
  cluster: string;
  intent: string;
  audience: string;
  format: string | null;
  angle: string | null;
  status: string;
  exclusion_reason: string | null;
  alternative_angle: string | null;
  content_item_id: string | null;
  sent_at: Date | null;
  recorded_by_type: string;
  recorded_by_id: string;
  created_at: Date;
  updated_at: Date;
}

function opportunityStore(trx: ScopedTransaction, tenantId: TenantId): OpportunityStore {
  const select = (programId: ResearchProgramId) =>
    trx
      .selectFrom('web.content_opportunities')
      .select(OPPORTUNITY_COLUMNS)
      .where('tenant_id', '=', tenantId)
      .where('program_id', '=', programId);

  /** The links of every given opportunity, in three reads (no N+1). */
  async function withLinks(rows: readonly OpportunityRow[]): Promise<Opportunity[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((row) => row.id);
    const group = (links: readonly { opportunity_id: string; id: string }[]) => {
      const byOpportunity = new Map<string, string[]>();
      for (const link of links) {
        byOpportunity.set(link.opportunity_id, [
          ...(byOpportunity.get(link.opportunity_id) ?? []),
          link.id,
        ]);
      }
      return byOpportunity;
    };
    const keywords = group(
      await trx
        .selectFrom('web.opportunity_keywords')
        .select(['opportunity_id', 'keyword_id as id'])
        .where('tenant_id', '=', tenantId)
        .where('opportunity_id', 'in', ids)
        .orderBy('created_at')
        .orderBy('keyword_id')
        .execute(),
    );
    const personas = group(
      await trx
        .selectFrom('web.opportunity_personas')
        .select(['opportunity_id', 'persona_id as id'])
        .where('tenant_id', '=', tenantId)
        .where('opportunity_id', 'in', ids)
        .orderBy('created_at')
        .orderBy('persona_id')
        .execute(),
    );
    const evidence = group(
      await trx
        .selectFrom('web.opportunity_evidence')
        .select(['opportunity_id', 'evidence_id as id'])
        .where('tenant_id', '=', tenantId)
        .where('opportunity_id', 'in', ids)
        .orderBy('created_at')
        .orderBy('evidence_id')
        .execute(),
    );
    return rows.map((row) => ({
      id: row.id as OpportunityId,
      tenantId,
      programId: programOf(row.program_id),
      title: row.title,
      cluster: row.cluster,
      intent: narrow(INTENTS, row.intent, 'intent'),
      audience: narrow(AUDIENCES, row.audience, 'audience'),
      format: nullable(OPPORTUNITY_FORMATS, row.format, 'opportunity format'),
      angle: row.angle,
      status: narrow(OPPORTUNITY_STATUSES, row.status, 'opportunity status'),
      exclusionReason: nullable(EXCLUSION_REASONS, row.exclusion_reason, 'exclusion reason'),
      alternativeAngle: row.alternative_angle,
      keywordIds: keywords.get(row.id) ?? [],
      personaIds: personas.get(row.id) ?? [],
      evidenceIds: evidence.get(row.id) ?? [],
      contentItemId: row.content_item_id,
      sentAt: row.sent_at,
      recordedBy: actor(row.recorded_by_type, row.recorded_by_id),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  }

  return {
    async insert(opportunity) {
      await trx
        .insertInto('web.content_opportunities')
        .values({
          id: opportunity.id,
          tenant_id: tenantId,
          program_id: opportunity.programId,
          title: opportunity.title,
          cluster: opportunity.cluster,
          intent: opportunity.intent,
          audience: opportunity.audience,
          format: opportunity.format,
          angle: opportunity.angle,
          status: opportunity.status,
          exclusion_reason: opportunity.exclusionReason,
          alternative_angle: opportunity.alternativeAngle,
          content_item_id: opportunity.contentItemId,
          sent_at: opportunity.sentAt,
          recorded_by_type: opportunity.recordedBy.type,
          recorded_by_id: opportunity.recordedBy.id,
          created_at: opportunity.createdAt,
          updated_at: opportunity.updatedAt,
        })
        .execute();
      await trx
        .insertInto('web.opportunity_keywords')
        .values(
          opportunity.keywordIds.map((id) => ({
            tenant_id: tenantId,
            opportunity_id: opportunity.id,
            keyword_id: id,
          })),
        )
        .execute();
      if (opportunity.personaIds.length > 0) {
        await trx
          .insertInto('web.opportunity_personas')
          .values(
            opportunity.personaIds.map((id) => ({
              tenant_id: tenantId,
              opportunity_id: opportunity.id,
              persona_id: id,
            })),
          )
          .execute();
      }
      await trx
        .insertInto('web.opportunity_evidence')
        .values(
          opportunity.evidenceIds.map((id) => ({
            tenant_id: tenantId,
            opportunity_id: opportunity.id,
            evidence_id: id,
          })),
        )
        .execute();
    },
    async find(programId, id, forUpdate) {
      let query = select(programId).where('id', '=', id);
      if (forUpdate) query = query.forUpdate();
      const row = await query.executeTakeFirst();
      if (row === undefined) return undefined;
      const [opportunity] = await withLinks([row]);
      return opportunity;
    },
    async list(programId, limit) {
      return withLinks(await select(programId).orderBy('id').limit(limit).execute());
    },
    async titleExists(programId, title) {
      const row = await select(programId).where('title', '=', title).executeTakeFirst();
      return row !== undefined;
    },
    async markSent(opportunity) {
      const row = await trx
        .updateTable('web.content_opportunities')
        .set({ content_item_id: opportunity.contentItemId, sent_at: opportunity.sentAt })
        .where('tenant_id', '=', tenantId)
        .where('id', '=', opportunity.id)
        .returning(OPPORTUNITY_COLUMNS)
        .executeTakeFirstOrThrow();
      const [stored] = await withLinks([row]);
      /* v8 ignore next -- one row in, one opportunity out */
      if (stored === undefined) throw new Error('An opportunity was lost');
      return stored;
    },
    async count(programId) {
      const row = await trx
        .selectFrom('web.content_opportunities')
        .select(sql<string>`count(*)`.as('count'))
        .where('tenant_id', '=', tenantId)
        .where('program_id', '=', programId)
        .executeTakeFirstOrThrow();
      return num(row.count);
    },
  };
}

// ---- GEO ----------------------------------------------------------------------------------------

const QUESTION_COLUMNS = [
  'id',
  'program_id',
  'question',
  'question_key',
  'language',
  'recorded_by_type',
  'recorded_by_id',
  'created_at',
] as const;

const OBSERVATION_COLUMNS = [
  'id',
  'program_id',
  'question_id',
  'assistant',
  'brand_mentioned',
  'position',
  'cited_urls',
  'competitors_mentioned',
  'summary',
  'recorded_by_type',
  'recorded_by_id',
  'created_at',
] as const;

function geoStore(trx: ScopedTransaction, tenantId: TenantId): GeoStore {
  const toQuestion = (row: {
    id: string;
    program_id: string | null;
    question: string;
    question_key: string;
    language: string;
    recorded_by_type: string;
    recorded_by_id: string;
    created_at: Date;
  }): GeoQuestion => ({
    id: row.id as GeoQuestionId,
    tenantId,
    programId: programOf(row.program_id),
    question: row.question,
    questionKey: row.question_key,
    language: narrow(LANGUAGES, row.language, 'language'),
    recordedBy: actor(row.recorded_by_type, row.recorded_by_id),
    createdAt: row.created_at,
  });
  return {
    async findQuestion(programId, key) {
      const row = await trx
        .selectFrom('web.geo_questions')
        .select(QUESTION_COLUMNS)
        .where('tenant_id', '=', tenantId)
        .where('program_id', '=', programId)
        .where('question_key', '=', key)
        .executeTakeFirst();
      return row === undefined ? undefined : toQuestion(row);
    },
    async insertQuestion(question) {
      await trx
        .insertInto('web.geo_questions')
        .values({
          id: question.id,
          tenant_id: tenantId,
          program_id: question.programId,
          question: question.question,
          question_key: question.questionKey,
          language: question.language,
          recorded_by_type: question.recordedBy.type,
          recorded_by_id: question.recordedBy.id,
          created_at: question.createdAt,
          updated_at: question.createdAt,
        })
        .execute();
    },
    async listQuestions(programId) {
      return (
        await trx
          .selectFrom('web.geo_questions')
          .select(QUESTION_COLUMNS)
          .where('tenant_id', '=', tenantId)
          .where('program_id', '=', programId)
          .orderBy('created_at')
          .orderBy('id')
          .execute()
      ).map(toQuestion);
    },
    async observationExists(questionId, assistant, observedOn) {
      const row = await trx
        .selectFrom('web.geo_observations')
        .select('id')
        .where('tenant_id', '=', tenantId)
        .where('question_id', '=', questionId)
        .where('assistant', '=', assistant)
        .where(sql<boolean>`observed_on = ${observedOn}::date`)
        .executeTakeFirst();
      return row !== undefined;
    },
    async insertObservation(observation) {
      await trx
        .insertInto('web.geo_observations')
        .values({
          id: observation.id,
          tenant_id: tenantId,
          program_id: observation.programId,
          question_id: observation.questionId,
          assistant: observation.assistant,
          observed_on: observation.observedOn,
          brand_mentioned: observation.brandMentioned,
          position: observation.position,
          cited_urls: [...observation.citedUrls],
          competitors_mentioned: [...observation.competitorsMentioned],
          summary: observation.summary,
          recorded_by_type: observation.recordedBy.type,
          recorded_by_id: observation.recordedBy.id,
          created_at: observation.createdAt,
          updated_at: observation.createdAt,
        })
        .execute();
    },
    async listObservations(programId, limit) {
      const rows = await trx
        .selectFrom('web.geo_observations')
        .select([...OBSERVATION_COLUMNS, sql<string>`observed_on::text`.as('observed_on')])
        .where('tenant_id', '=', tenantId)
        .where('program_id', '=', programId)
        .orderBy('observed_on', 'desc')
        .orderBy('id', 'desc')
        .limit(limit)
        .execute();
      return rows.map((row): GeoObservation => ({
        id: row.id as GeoObservationId,
        tenantId,
        programId: programOf(row.program_id),
        questionId: row.question_id as GeoQuestionId,
        assistant: narrow(GEO_ASSISTANTS, row.assistant, 'assistant'),
        observedOn: row.observed_on,
        brandMentioned: row.brand_mentioned,
        position: numOrNull(row.position),
        citedUrls: row.cited_urls,
        competitorsMentioned: row.competitors_mentioned,
        summary: row.summary,
        recordedBy: actor(row.recorded_by_type, row.recorded_by_id),
        createdAt: row.created_at,
      }));
    },
    async insertBaseline(programId, baseline) {
      await trx
        .insertInto('web.geo_baselines')
        .values({
          id: baseline.id,
          tenant_id: tenantId,
          program_id: programId,
          captured_on: baseline.capturedOn,
          summary: JSON.stringify(baseline.summary),
          recorded_by_type: baseline.recordedBy.type,
          recorded_by_id: baseline.recordedBy.id,
          created_at: baseline.createdAt,
          updated_at: baseline.createdAt,
        })
        .execute();
    },
    async latestBaseline(programId) {
      const row = await trx
        .selectFrom('web.geo_baselines')
        .select([
          'id',
          'summary',
          'recorded_by_type',
          'recorded_by_id',
          'created_at',
          sql<string>`captured_on::text`.as('captured_on'),
        ])
        .where('tenant_id', '=', tenantId)
        .where('program_id', '=', programId)
        .orderBy('captured_on', 'desc')
        .orderBy('id', 'desc')
        .limit(1)
        .executeTakeFirst();
      if (row === undefined) return undefined;
      return {
        id: row.id,
        capturedOn: row.captured_on,
        summary: stored(geoSummarySchema, row.summary, 'GEO summary'),
        recordedBy: actor(row.recorded_by_type, row.recorded_by_id),
        createdAt: row.created_at,
      };
    },
  };
}

// ---- performance --------------------------------------------------------------------------------

const RUN_COLUMNS = [
  'id',
  'program_id',
  'url',
  'strategy',
  'status',
  'requested_by_type',
  'requested_by_id',
  'requested_at',
  'completed_at',
  'key_mode',
  'performance_score',
  'accessibility_score',
  'best_practices_score',
  'seo_score',
  'lab_lcp_ms',
  'lab_cls',
  'lab_tbt_ms',
  'lab_fcp_ms',
  'field_source',
  'field_lcp_p75_ms',
  'field_inp_p75_ms',
  'field_cls_p75',
  'analysed_at',
  'failure_code',
] as const;

interface RunRow {
  id: string;
  program_id: string | null;
  url: string;
  strategy: string;
  status: string;
  requested_by_type: string;
  requested_by_id: string;
  requested_at: Date;
  completed_at: Date | null;
  key_mode: string | null;
  performance_score: string | number | null;
  accessibility_score: string | number | null;
  best_practices_score: string | number | null;
  seo_score: string | number | null;
  lab_lcp_ms: string | number | null;
  lab_cls: string | number | null;
  lab_tbt_ms: string | number | null;
  lab_fcp_ms: string | number | null;
  field_source: string | null;
  field_lcp_p75_ms: string | number | null;
  field_inp_p75_ms: string | number | null;
  field_cls_p75: string | number | null;
  analysed_at: Date | null;
  failure_code: string | null;
}

export function toRun(row: RunRow, tenantId: TenantId): PerformanceRun {
  const status = narrow(RUN_STATUSES, row.status, 'run status');
  const keyMode = nullable(KEY_MODES, row.key_mode, 'key mode');
  const fieldSource = nullable(FIELD_SOURCES, row.field_source, 'field source');
  return {
    id: row.id as PerformanceRunId,
    tenantId,
    programId: programOf(row.program_id),
    url: row.url,
    strategy: narrow(PERFORMANCE_STRATEGIES, row.strategy, 'strategy'),
    status,
    requestedBy: actor(row.requested_by_type, row.requested_by_id),
    requestedAt: row.requested_at,
    completedAt: row.completed_at,
    measurement:
      status !== 'succeeded' ||
      row.performance_score === null ||
      row.analysed_at === null ||
      keyMode === null
        ? null
        : {
            keyMode,
            scores: {
              performance: num(row.performance_score),
              accessibility: numOrNull(row.accessibility_score),
              bestPractices: numOrNull(row.best_practices_score),
              seo: numOrNull(row.seo_score),
            },
            lab: {
              lcpMs: numOrNull(row.lab_lcp_ms),
              cls: numOrNull(row.lab_cls),
              tbtMs: numOrNull(row.lab_tbt_ms),
              fcpMs: numOrNull(row.lab_fcp_ms),
            },
            field:
              fieldSource === null
                ? null
                : {
                    source: fieldSource,
                    lcpP75Ms: numOrNull(row.field_lcp_p75_ms),
                    inpP75Ms: numOrNull(row.field_inp_p75_ms),
                    clsP75: numOrNull(row.field_cls_p75),
                  },
            analysedAt: row.analysed_at,
          },
    failureCode: row.failure_code,
  };
}

function performanceStore(trx: ScopedTransaction, tenantId: TenantId): PerformanceStore {
  const result = (run: PerformanceRun) => {
    const m = run.measurement;
    return {
      status: run.status,
      completed_at: run.completedAt,
      key_mode: m?.keyMode ?? null,
      performance_score: m?.scores.performance ?? null,
      accessibility_score: m?.scores.accessibility ?? null,
      best_practices_score: m?.scores.bestPractices ?? null,
      seo_score: m?.scores.seo ?? null,
      lab_lcp_ms: m?.lab.lcpMs ?? null,
      lab_cls: m?.lab.cls ?? null,
      lab_tbt_ms: m?.lab.tbtMs ?? null,
      lab_fcp_ms: m?.lab.fcpMs ?? null,
      field_source: m?.field?.source ?? null,
      field_lcp_p75_ms: m?.field?.lcpP75Ms ?? null,
      field_inp_p75_ms: m?.field?.inpP75Ms ?? null,
      field_cls_p75: m?.field?.clsP75 ?? null,
      analysed_at: m?.analysedAt ?? null,
      failure_code: run.failureCode,
    };
  };
  return {
    async insert(run) {
      await trx
        .insertInto('web.performance_runs')
        .values({
          id: run.id,
          tenant_id: tenantId,
          program_id: run.programId,
          url: run.url,
          strategy: run.strategy,
          requested_by_type: run.requestedBy.type,
          requested_by_id: run.requestedBy.id,
          requested_at: run.requestedAt,
          ...result(run),
          created_at: run.requestedAt,
          updated_at: run.requestedAt,
        })
        .execute();
    },
    async find(id, forUpdate) {
      let query = trx
        .selectFrom('web.performance_runs')
        .select(RUN_COLUMNS)
        .where('tenant_id', '=', tenantId)
        .where('id', '=', id);
      if (forUpdate) query = query.forUpdate();
      const row = await query.executeTakeFirst();
      return row === undefined ? undefined : toRun(row, tenantId);
    },
    async update(run) {
      const row = await trx
        .updateTable('web.performance_runs')
        .set(result(run))
        .where('tenant_id', '=', tenantId)
        .where('id', '=', run.id)
        .returning(RUN_COLUMNS)
        .executeTakeFirstOrThrow();
      return toRun(row, tenantId);
    },
    async list(programId, limit) {
      return (
        await trx
          .selectFrom('web.performance_runs')
          .select(RUN_COLUMNS)
          .where('tenant_id', '=', tenantId)
          .where('program_id', '=', programId)
          .orderBy('requested_at', 'desc')
          .orderBy('id', 'desc')
          .limit(limit)
          .execute()
      ).map((row) => toRun(row, tenantId));
    },
    async pending(programId) {
      const row = await trx
        .selectFrom('web.performance_runs')
        .select(RUN_COLUMNS)
        .where('tenant_id', '=', tenantId)
        .where('program_id', '=', programId)
        .where('status', '=', 'requested')
        .executeTakeFirst();
      return row === undefined ? undefined : toRun(row, tenantId);
    },
    async countSince(programId, since) {
      const row = await trx
        .selectFrom('web.performance_runs')
        .select(sql<string>`count(*)`.as('count'))
        .where('tenant_id', '=', tenantId)
        .where('program_id', '=', programId)
        .where('requested_at', '>=', since)
        .executeTakeFirstOrThrow();
      return num(row.count);
    },
  };
}

// ---- dossiers -----------------------------------------------------------------------------------

function dossierStore(trx: ScopedTransaction, tenantId: TenantId): DossierStore {
  return {
    async insert(programId, id, dossier) {
      await trx
        .insertInto('web.research_dossiers')
        .values({
          id,
          tenant_id: tenantId,
          program_id: programId,
          version: dossier.version,
          content: JSON.stringify(dossier.content),
          sha256: dossier.sha256,
          created_by_type: dossier.createdBy.type,
          created_by_id: dossier.createdBy.id,
          created_at: dossier.createdAt,
          updated_at: dossier.createdAt,
        })
        .execute();
    },
    async latestVersion(programId) {
      const row = await trx
        .selectFrom('web.research_dossiers')
        .select(sql<string | null>`max(version)`.as('version'))
        .where('tenant_id', '=', tenantId)
        .where('program_id', '=', programId)
        .executeTakeFirstOrThrow();
      return row.version === null ? 0 : num(row.version);
    },
  };
}

// ---- the research gate and the unit of work ------------------------------------------------------

/**
 * The research gate as an approval, through the approvals service bound to the program's own
 * transaction (as persona confirmations are). Only this module decides this kind.
 */
function researchGate(
  trx: ScopedTransaction,
  scope: ApprovalScope,
  ids: IdGenerator,
  clock: Clock,
): ResearchGate {
  const approvals = createApprovalsService({
    uow: createScopedApprovalsUnitOfWork(trx, scope, ids),
    ids,
    clock,
    moduleDecidedKinds: [RESEARCH_APPROVAL_KIND],
  });
  return {
    async open(request) {
      const opened = await approvals.request({
        id: request.approvalId as ApprovalId,
        tenantId: scope.tenantId,
        kind: RESEARCH_APPROVAL_KIND,
        subject: { type: 'research_program', id: request.programId },
        requestedBy: request.requestedBy,
        payload: request.summary,
      });
      return opened.ok ? ok(undefined) : opened;
    },
    async decide(decision) {
      const decided = await approvals.decide({
        tenantId: scope.tenantId,
        approvalId: decision.approvalId as ApprovalId,
        kind: RESEARCH_APPROVAL_KIND,
        decision: decision.decision,
        decidedBy: decision.by,
        ...(decision.note !== undefined && { note: decision.note }),
      });
      return decided.ok ? ok(undefined) : decided;
    },
  };
}

/** One transaction per unit of work: launches, research programs, approvals, audit and outbox. */
export function createKyselyLaunchUnitOfWork(deps: {
  readonly db: Database;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}): LaunchUnitOfWork {
  return {
    run: (scope, work) =>
      withAccessScope(deps.db, scope, (trx) => {
        const tx: LaunchTransaction = {
          launches: launchStore(trx, scope.tenantId),
          briefs: briefStore(trx, scope.tenantId),
          programs: programStore(trx, scope.tenantId),
          scopes: scopeStore(trx, scope.tenantId),
          keywords: keywordStore(trx, scope.tenantId),
          competitors: competitorStore(trx, scope.tenantId),
          opportunities: opportunityStore(trx, scope.tenantId),
          geo: geoStore(trx, scope.tenantId),
          performance: performanceStore(trx, scope.tenantId),
          dossiers: dossierStore(trx, scope.tenantId),
          gate: researchGate(trx, scope, deps.ids, deps.clock),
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
