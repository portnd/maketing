import type { BrandModelFacts } from '@agency-os/onboarding/contract';
import type { AuditEventInput, RecordedAuditEvent } from '@agency-os/audit';
import type { PersonaStatus } from '@agency-os/insight/contract';
import type { AppError, JsonObject, Result, TenantId, UserId } from '@agency-os/kernel';
import type { OutboxEventId, OutboxEventInput } from '@agency-os/outbox';
import type { LaunchBrief, WindowTotals } from '../domain/brief.js';
import type {
  Actor,
  Audience,
  BrandId,
  CompetitorId,
  GeoQuestionId,
  LaunchProjectId,
  OpportunityId,
  PerformanceRunId,
  ResearchProgramId,
} from '../domain/common.js';
import type { Competitor, CompetitorGap } from '../domain/competitor.js';
import type { GeoBaseline, GeoObservation, GeoQuestion } from '../domain/geo.js';
import type { Keyword, PlannerVolumeRow, RankingRow } from '../domain/keyword.js';
import type { Opportunity } from '../domain/opportunity.js';
import type { Measurement, PerformanceRun, PerformanceStrategy } from '../domain/performance.js';
import type { ResearchProgram } from '../domain/program.js';
import type { ResearchScope } from '../domain/scope.js';
import type { LaunchProject, StageChange } from '../domain/stage.js';

export interface BrandRef {
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
}

/** A stage change as stored: who made it, when, and any note. */
export interface StageChangeRecord extends StageChange {
  readonly id: string;
  readonly note: string | null;
  readonly actor: Actor;
  readonly occurredAt: Date;
}

/** Launch projects of the transaction's tenant (RLS), with their stage history. */
export interface LaunchStore {
  insert(project: LaunchProject): Promise<void>;
  find(brandId: BrandId, forUpdate: boolean): Promise<LaunchProject | undefined>;
  /** Replaces the mutable columns; returns the row as stored. */
  update(project: LaunchProject): Promise<LaunchProject>;
  recordChange(change: StageChangeRecord & { readonly projectId: LaunchProjectId }): Promise<void>;
  /** Oldest first. */
  changes(projectId: LaunchProjectId, limit: number): Promise<StageChangeRecord[]>;
}

export interface BriefStore {
  insert(brief: LaunchBrief): Promise<void>;
  latest(projectId: LaunchProjectId): Promise<LaunchBrief | undefined>;
}

/** Research programs of the transaction's tenant (RLS): one per brand (ADR 0047). */
export interface ProgramStore {
  find(brandId: BrandId, forUpdate: boolean): Promise<ResearchProgram | undefined>;
  /**
   * Inserts the program unless the brand already has one, then returns the brand's program locked
   * for update, and whether this call created it.
   */
  ensure(program: ResearchProgram): Promise<{
    readonly program: ResearchProgram;
    readonly created: boolean;
  }>;
  /** Replaces the mutable columns; returns the row as stored. */
  update(program: ResearchProgram): Promise<ResearchProgram>;
}

export interface ScopeStore {
  insert(scope: ResearchScope): Promise<void>;
  latest(programId: ResearchProgramId): Promise<ResearchScope | undefined>;
}

export interface KeywordStore {
  /** Inserts, or replaces the row with the same query; returns the row as stored. */
  upsert(keyword: Keyword): Promise<Keyword>;
  /** By cluster, then query. */
  list(programId: ResearchProgramId, limit: number): Promise<Keyword[]>;
  byIds(programId: ResearchProgramId, ids: readonly string[]): Promise<Keyword[]>;
  exists(programId: ResearchProgramId, query: string): Promise<boolean>;
  count(programId: ResearchProgramId): Promise<number>;
}

export interface CompetitorStore {
  insert(competitor: Competitor): Promise<void>;
  find(programId: ResearchProgramId, id: CompetitorId): Promise<Competitor | undefined>;
  byHost(programId: ResearchProgramId, host: string): Promise<Competitor | undefined>;
  /** Oldest first. */
  list(programId: ResearchProgramId): Promise<Competitor[]>;
  insertGap(gap: CompetitorGap): Promise<void>;
  /** Oldest first. */
  listGaps(programId: ResearchProgramId, limit: number): Promise<CompetitorGap[]>;
  gapExists(competitorId: CompetitorId, topic: string): Promise<boolean>;
  countGaps(programId: ResearchProgramId): Promise<number>;
}

export interface OpportunityStore {
  /** Inserts it with its keyword, persona and evidence links. */
  insert(opportunity: Opportunity): Promise<void>;
  find(
    programId: ResearchProgramId,
    id: OpportunityId,
    forUpdate: boolean,
  ): Promise<Opportunity | undefined>;
  /** Oldest first. */
  list(programId: ResearchProgramId, limit: number): Promise<Opportunity[]>;
  titleExists(programId: ResearchProgramId, title: string): Promise<boolean>;
  /** Records the content item it became; returns the row as stored. */
  markSent(opportunity: Opportunity): Promise<Opportunity>;
  count(programId: ResearchProgramId): Promise<number>;
}

export interface GeoStore {
  findQuestion(programId: ResearchProgramId, key: string): Promise<GeoQuestion | undefined>;
  insertQuestion(question: GeoQuestion): Promise<void>;
  /** Oldest first. */
  listQuestions(programId: ResearchProgramId): Promise<GeoQuestion[]>;
  observationExists(
    questionId: GeoQuestionId,
    assistant: string,
    observedOn: string,
  ): Promise<boolean>;
  insertObservation(observation: GeoObservation): Promise<void>;
  /** Newest first. */
  listObservations(programId: ResearchProgramId, limit: number): Promise<GeoObservation[]>;
  insertBaseline(programId: ResearchProgramId, baseline: GeoBaseline): Promise<void>;
  latestBaseline(programId: ResearchProgramId): Promise<GeoBaseline | undefined>;
}

export interface PerformanceStore {
  insert(run: PerformanceRun): Promise<void>;
  find(id: PerformanceRunId, forUpdate: boolean): Promise<PerformanceRun | undefined>;
  /** Replaces the result columns; returns the row as stored. */
  update(run: PerformanceRun): Promise<PerformanceRun>;
  /** Newest first. */
  list(programId: ResearchProgramId, limit: number): Promise<PerformanceRun[]>;
  pending(programId: ResearchProgramId): Promise<PerformanceRun | undefined>;
  countSince(programId: ResearchProgramId, since: Date): Promise<number>;
}

export interface StoredDossier {
  readonly version: number;
  readonly sha256: string;
  readonly content: JsonObject;
  readonly createdBy: Actor;
  readonly createdAt: Date;
}

export interface DossierStore {
  insert(programId: ResearchProgramId, id: string, dossier: StoredDossier): Promise<void>;
  latestVersion(programId: ResearchProgramId): Promise<number>;
}

/** The research gate as an approval (modules/approvals), inside the program's transaction. */
export interface ResearchGate {
  open(request: {
    readonly approvalId: string;
    readonly programId: ResearchProgramId;
    readonly requestedBy: Actor;
    readonly summary: JsonObject;
  }): Promise<Result<void, AppError>>;
  decide(decision: {
    readonly approvalId: string;
    readonly decision: 'approve' | 'reject';
    readonly by: UserId;
    readonly note?: string | undefined;
  }): Promise<Result<void, AppError>>;
}

export interface LaunchEffects {
  audit(event: Omit<AuditEventInput, 'tenantId'>): Promise<Result<RecordedAuditEvent, AppError>>;
  publish(event: Omit<OutboxEventInput, 'tenantId'>): Promise<Result<OutboxEventId, AppError>>;
}

export interface LaunchTransaction {
  readonly launches: LaunchStore;
  readonly briefs: BriefStore;
  readonly programs: ProgramStore;
  readonly scopes: ScopeStore;
  readonly keywords: KeywordStore;
  readonly competitors: CompetitorStore;
  readonly opportunities: OpportunityStore;
  readonly geo: GeoStore;
  readonly performance: PerformanceStore;
  readonly dossiers: DossierStore;
  readonly gate: ResearchGate;
  readonly effects: LaunchEffects;
}

export interface LaunchScope {
  readonly tenantId: TenantId;
  readonly userId?: UserId;
}

export interface LaunchUnitOfWork {
  run<T>(scope: LaunchScope, work: (tx: LaunchTransaction) => Promise<T>): Promise<T>;
}

/** What Brand Brain says about the brand (its public service, through the composition root). */
export interface BrandFacts {
  brandExists(ref: BrandRef): Promise<boolean>;
  /** How the brand sells (ADR 0049), or null when the tenant has no such brand. */
  brandModel(ref: BrandRef): Promise<BrandModelFacts | null>;
}

/**
 * The brand's own analytics (modules/analytics through the composition root): sums over a date
 * range and Search Console positions, never a row about a person.
 */
export interface LaunchAnalytics {
  /** The last day every Search Console connection of the brand has synced, or null. */
  searchConsoleSyncedThrough(ref: BrandRef): Promise<string | null>;
  windowTotals(
    ref: BrandRef,
    range: { readonly from: string; readonly to: string },
  ): Promise<Omit<WindowTotals, 'queryPositions'>>;
  /**
   * Impression-weighted positions per lower-cased query over the range: only `queries` when
   * given, otherwise the most seen; at most `limit` rows.
   */
  queryRankings(
    ref: BrandRef,
    range: { readonly from: string; readonly to: string },
    options: { readonly queries?: readonly string[]; readonly limit: number },
  ): Promise<readonly RankingRow[]>;
}

/** A finding as insight reports it, with its computed strength. */
export interface ResearchFinding {
  readonly id: string;
  readonly kind: string;
  readonly audience: Audience | null;
  readonly statement: string;
  readonly evidenceIds: readonly string[];
  readonly strength: {
    readonly evidence: number;
    readonly sourceTypes: number;
    readonly label: 'supported' | 'weak';
  };
}

/** A persona as insight reports it. */
export interface ResearchPersona {
  readonly id: string;
  readonly name: string;
  readonly audience: Audience;
  readonly description: string;
  readonly leadGoal: string;
  readonly cta: string;
  readonly status: PersonaStatus;
  readonly strength: 'supported' | 'weak';
  readonly freshUntil: string | null;
  readonly findingIds: readonly string[];
}

/**
 * The insight module's public API (evidence, findings, personas), through the composition root.
 * The web module never reads insight's tables.
 */
export interface ResearchSource {
  evidenceSummary(ref: BrandRef): Promise<{
    readonly total: number;
    readonly bySourceType: readonly { readonly sourceType: string; readonly count: number }[];
  }>;
  /** The newest evidence excerpts (for the dossier's personal-data check). */
  recentExcerpts(ref: BrandRef, limit: number): Promise<readonly string[]>;
  /** Which of these evidence ids the brand has. */
  knownEvidence(ref: BrandRef, ids: readonly string[]): Promise<readonly string[]>;
  findings(ref: BrandRef, limit: number): Promise<readonly ResearchFinding[]>;
  personas(ref: BrandRef, limit: number): Promise<readonly ResearchPersona[]>;
  /**
   * The newest approved, fresh Keyword Planner row of each query, from a person's own exports
   * (ADR 0045). One call for the whole universe.
   */
  plannerVolumes(ref: BrandRef, queries: readonly string[]): Promise<readonly PlannerVolumeRow[]>;
}

/** An idea for the Content Engine, from a content opportunity. */
export interface ContentIdea {
  readonly title: string;
  readonly audience: Audience;
  readonly language: 'th' | 'en';
  readonly goal: string;
  /** A confirmed persona of the same audience, or null. */
  readonly personaId: string | null;
  readonly notes: string;
}

/** The Content Engine's public API, through the composition root. */
export interface ContentIdeas {
  createIdea(
    ref: BrandRef,
    idea: ContentIdea,
    actor: Actor,
  ): Promise<Result<{ readonly itemId: string }, AppError>>;
}

/** Whether a collector can run, and why not (ADR 0044 §5). */
export type CollectorStatus =
  { readonly state: 'ready' } | { readonly state: 'not_configured'; readonly reason: string };

/** Google Ads Keyword Planner (`KeywordPlanIdeaService`): blocked until a Basic token (C5). */
export interface KeywordMetricsProvider {
  readonly status: CollectorStatus;
  metrics(request: {
    readonly queries: readonly string[];
    readonly language: 'th' | 'en';
  }): Promise<
    Result<
      readonly { readonly query: string; readonly min: number; readonly max: number }[],
      AppError
    >
  >;
}

/** YouTube Data API v3 topic videos: needs the YouTube API key (C12). */
export interface TopicVideoSource {
  readonly status: CollectorStatus;
  topVideos(request: {
    readonly query: string;
    readonly regionCode: string;
    readonly limit: number;
  }): Promise<
    Result<
      readonly {
        readonly videoId: string;
        readonly title: string;
        readonly views: number;
        readonly publishedOn: string;
      }[],
      AppError
    >
  >;
}

/** PageSpeed Insights (and CrUX with a key) for one public URL. */
export interface SitePerformanceProbe {
  measure(url: string, strategy: PerformanceStrategy): Promise<Result<Measurement, AppError>>;
}
