import type {
  AudienceDataStore,
  LocalDate,
  MarketingDailyStore,
  SearchRankingStore,
  SeoReportStore,
} from '@agency-os/analytics';
import type { ContentService } from '@agency-os/content';
import type { InsightService } from '@agency-os/insight';
import { map, type AppError, type Result } from '@agency-os/kernel';
import type {
  BrandId,
  Competitor,
  CompetitorGap,
  ContentIdeas,
  GeoBaseline,
  GeoObservation,
  GeoQuestion,
  KeywordView,
  LaunchAnalytics,
  LaunchProjectView,
  LaunchService,
  PerformanceRun,
  RankedOpportunity,
  ResearchService,
  ResearchSource,
} from '@agency-os/web';
import type { LaunchPort, TenantAccessScope } from '../ports.js';
import {
  dossierDto,
  type CompetitorDto,
  type GapDto,
  type GeoBaselineDto,
  type KeywordDto,
  type OpportunityDto,
  type ProjectViewDto,
  type RunDto,
} from '../routes/launch-schemas.js';

const iso = (value: Date) => value.toISOString();
const isoOrNull = (value: Date | null) => (value === null ? null : value.toISOString());

export function toProjectViewDto(view: LaunchProjectView): ProjectViewDto {
  const { project, brief } = view;
  return {
    project: {
      id: project.id,
      brandId: project.brandId,
      stage: project.stage,
      openGate: project.openGate,
      openApprovalId: project.openApprovalId,
      briefVersion: project.briefVersion,
      approvedBriefVersion: project.approvedBriefVersion,
      submittedDossierVersion: project.submittedDossierVersion,
      approvedDossierVersion: project.approvedDossierVersion,
      performanceWaiver: project.performanceWaiver,
      createdBy: project.createdBy,
      createdAt: iso(project.createdAt),
      updatedAt: iso(project.updatedAt),
    },
    brief:
      brief === null
        ? null
        : {
            version: brief.version,
            goals: [...brief.goals],
            audiences: brief.audiences.map((audience) => ({ ...audience })),
            currentSiteUrl: brief.currentSiteUrl,
            constraints: [...brief.constraints],
            baseline: {
              ...brief.baseline,
              windows: brief.baseline.windows.map((window) => ({
                ...window,
                kpis: { ...window.kpis },
              })),
            },
            createdBy: brief.createdBy,
            createdAt: iso(brief.createdAt),
          },
    history: view.history.map((change) => ({
      id: change.id,
      from: change.from,
      to: change.to,
      action: change.action,
      gate: change.gate,
      approvalId: change.approvalId,
      reason: change.reason,
      note: change.note,
      actor: change.actor,
      occurredAt: iso(change.occurredAt),
    })),
    next: { ...view.next },
    progress: view.progress.map((item) => ({ ...item })),
    collectors: view.collectors.map((collector) => ({ ...collector })),
  };
}

export const toKeywordDto = (keyword: KeywordView): KeywordDto => ({
  id: keyword.id,
  query: keyword.query,
  language: keyword.language,
  intent: keyword.intent,
  cluster: keyword.cluster,
  source: keyword.source,
  volume: keyword.volume === null ? null : { ...keyword.volume },
  evidenceId: keyword.evidenceId,
  mentionsHealth: keyword.mentionsHealth,
  ranking: keyword.ranking === null ? null : { ...keyword.ranking },
  plannerExport: keyword.plannerExport === null ? null : { ...keyword.plannerExport },
  recordedBy: keyword.recordedBy,
  createdAt: iso(keyword.createdAt),
  updatedAt: iso(keyword.updatedAt),
});

export const toCompetitorDto = (competitor: Competitor): CompetitorDto => ({
  id: competitor.id,
  name: competitor.name,
  siteUrl: competitor.siteUrl,
  host: competitor.host,
  evidenceId: competitor.evidenceId,
  recordedBy: competitor.recordedBy,
  createdAt: iso(competitor.createdAt),
});

export const toGapDto = (gap: CompetitorGap): GapDto => ({
  id: gap.id,
  competitorId: gap.competitorId,
  topic: gap.topic,
  cluster: gap.cluster,
  pageUrl: gap.pageUrl,
  evidenceId: gap.evidenceId,
  note: gap.note,
  recordedBy: gap.recordedBy,
  createdAt: iso(gap.createdAt),
});

export const toOpportunityDto = (row: RankedOpportunity): OpportunityDto => ({
  id: row.id,
  title: row.title,
  cluster: row.cluster,
  intent: row.intent,
  audience: row.audience,
  format: row.format,
  angle: row.angle,
  status: row.status,
  exclusionReason: row.exclusionReason,
  alternativeAngle: row.alternativeAngle,
  keywordIds: [...row.keywordIds],
  personaIds: [...row.personaIds],
  evidenceIds: [...row.evidenceIds],
  contentItemId: row.contentItemId,
  scoring: { ...row.scoring },
  sentAt: isoOrNull(row.sentAt),
  recordedBy: row.recordedBy,
  createdAt: iso(row.createdAt),
});

const toQuestionDto = (question: GeoQuestion) => ({
  id: question.id,
  question: question.question,
  language: question.language,
  recordedBy: question.recordedBy,
  createdAt: iso(question.createdAt),
});

const toObservationDto = (observation: GeoObservation) => ({
  id: observation.id,
  questionId: observation.questionId,
  assistant: observation.assistant,
  observedOn: observation.observedOn,
  brandMentioned: observation.brandMentioned,
  position: observation.position,
  citedUrls: [...observation.citedUrls],
  competitorsMentioned: [...observation.competitorsMentioned],
  summary: observation.summary,
  recordedBy: observation.recordedBy,
  createdAt: iso(observation.createdAt),
});

export const toGeoBaselineDto = (baseline: GeoBaseline): GeoBaselineDto => ({
  id: baseline.id,
  capturedOn: baseline.capturedOn,
  summary: structuredClone(baseline.summary) as GeoBaselineDto['summary'],
  recordedBy: baseline.recordedBy,
  createdAt: iso(baseline.createdAt),
});

export const toRunDto = (run: PerformanceRun): RunDto => ({
  id: run.id,
  url: run.url,
  strategy: run.strategy,
  status: run.status,
  requestedBy: run.requestedBy,
  requestedAt: iso(run.requestedAt),
  completedAt: isoOrNull(run.completedAt),
  measurement:
    run.measurement === null
      ? null
      : {
          keyMode: run.measurement.keyMode,
          scores: { ...run.measurement.scores },
          lab: { ...run.measurement.lab },
          field: run.measurement.field === null ? null : { ...run.measurement.field },
          analysedAt: iso(run.measurement.analysedAt),
        },
  failureCode: run.failureCode,
});

/** Launch projects (ADR 0044) as the HTTP layer sees them: the actor is the calling user. */
export function createLaunchAdapter(
  launches: LaunchService,
  research: ResearchService,
): LaunchPort {
  const brand = (scope: TenantAccessScope, brandId: string) => ({
    tenantId: scope.tenantId,
    brandId: brandId as BrandId,
  });
  const user = (scope: TenantAccessScope) => ({ type: 'user' as const, id: scope.userId });
  const view = (result: Result<LaunchProjectView, AppError>) => map(result, toProjectViewDto);
  return {
    async getProject(scope, brandId) {
      return view(await launches.getProject(brand(scope, brandId)));
    },
    async saveIntake(scope, brandId, input) {
      return view(await launches.saveIntake(brand(scope, brandId), input, user(scope)));
    },
    async approveIntake(scope, brandId) {
      return view(await launches.approveIntake(brand(scope, brandId), user(scope)));
    },
    async reopen(scope, brandId, input) {
      return view(await launches.reopen(brand(scope, brandId), input, user(scope)));
    },
    async startStrategy(scope, brandId) {
      return view(await launches.startStrategy(brand(scope, brandId), user(scope)));
    },
    async setPerformanceWaiver(scope, brandId, reason) {
      return view(await launches.setPerformanceWaiver(brand(scope, brandId), reason, user(scope)));
    },
    async dossier(scope, brandId) {
      // The dossier is plain JSON already; parsing it checks it against the published contract.
      return map(await launches.dossier(brand(scope, brandId)), (dossier) =>
        dossierDto.parse(dossier),
      );
    },
    async submitGate(scope, brandId, gate) {
      const ref = brand(scope, brandId);
      return view(
        gate === 'research_approved'
          ? await launches.submitResearch(ref, user(scope))
          : await launches.submitPersonas(ref, user(scope)),
      );
    },
    async decideGate(scope, brandId, gate, decision, note) {
      return view(
        await launches.decideGate(brand(scope, brandId), gate, decision, scope.userId, note),
      );
    },
    async listKeywords(scope, brandId, query) {
      return map(await research.listKeywords(brand(scope, brandId), query), (universe) => ({
        range: { ...universe.range },
        stats: { ...universe.stats, byIntent: { ...universe.stats.byIntent } },
        keywords: universe.keywords.map(toKeywordDto),
      }));
    },
    async recordKeyword(scope, brandId, input) {
      return map(
        await research.recordKeyword(brand(scope, brandId), input, user(scope)),
        toKeywordDto,
      );
    },
    requestKeywordMetrics(scope, brandId) {
      return research.requestKeywordMetrics(brand(scope, brandId));
    },
    async listCompetitors(scope, brandId) {
      return map(await research.listCompetitors(brand(scope, brandId)), (board) => ({
        competitors: board.competitors.map(toCompetitorDto),
        gaps: board.gaps.map(toGapDto),
        rows: board.rows.map((row) => ({
          ...row,
          competitors: row.competitors.map((competitor) => ({ ...competitor })),
        })),
      }));
    },
    async recordCompetitor(scope, brandId, input) {
      return map(
        await research.recordCompetitor(brand(scope, brandId), input, user(scope)),
        toCompetitorDto,
      );
    },
    async recordGap(scope, brandId, competitorId, input) {
      return map(
        await research.recordGap(brand(scope, brandId), competitorId, input, user(scope)),
        toGapDto,
      );
    },
    async listOpportunities(scope, brandId) {
      return map(await research.listOpportunities(brand(scope, brandId)), (rows) =>
        rows.map(toOpportunityDto),
      );
    },
    async recordOpportunity(scope, brandId, input) {
      return map(
        await research.recordOpportunity(brand(scope, brandId), input, user(scope)),
        toOpportunityDto,
      );
    },
    async sendToContent(scope, brandId, opportunityId) {
      return map(
        await research.sendToContent(brand(scope, brandId), opportunityId, user(scope)),
        toOpportunityDto,
      );
    },
    async geo(scope, brandId) {
      return map(await research.geo(brand(scope, brandId)), (board) => ({
        questions: board.questions.map(toQuestionDto),
        summary: structuredClone(board.summary) as GeoBaselineDto['summary'],
        baseline: board.baseline === null ? null : toGeoBaselineDto(board.baseline),
        comparison:
          board.comparison === null
            ? null
            : {
                ...board.comparison,
                due: [...board.comparison.due],
                byAssistant: board.comparison.byAssistant.map((row) => ({ ...row })),
              },
        observations: board.observations.map(toObservationDto),
      }));
    },
    async recordGeoObservation(scope, brandId, input) {
      return map(
        await research.recordGeoObservation(brand(scope, brandId), input, user(scope)),
        (recorded) => ({
          question: toQuestionDto(recorded.question),
          observation: toObservationDto(recorded.observation),
        }),
      );
    },
    async captureGeoBaseline(scope, brandId) {
      return map(
        await research.captureGeoBaseline(brand(scope, brandId), user(scope)),
        toGeoBaselineDto,
      );
    },
    async performance(scope, brandId) {
      return map(await research.performance(brand(scope, brandId)), (board) => ({
        currentSiteUrl: board.currentSiteUrl,
        waiver: board.waiver,
        runs: board.runs.map(toRunDto),
      }));
    },
    async requestPerformanceRun(scope, brandId, strategy) {
      return map(
        await research.requestPerformanceRun(brand(scope, brandId), strategy, user(scope)),
        toRunDto,
      );
    },
  };
}

// The analytics LocalDate is a branded YYYY-MM-DD string; the web domain checks dates itself.
const localRange = (range: { readonly from: string; readonly to: string }) => ({
  from: range.from as LocalDate,
  to: range.to as LocalDate,
});

/** Meta campaigns one baseline window sums at most. */
export const MAX_BASELINE_CAMPAIGNS = 500;

/**
 * The brand's own analytics for launches (ADR 0044 §1, §3), through analytics' public stores:
 * Search Console's sync state and query rankings, the daily marketing totals and Meta leads.
 */
export function createLaunchAnalytics(deps: {
  readonly seo: Pick<SeoReportStore, 'searchConsoleSyncedThrough'>;
  readonly daily: MarketingDailyStore;
  readonly audience: Pick<AudienceDataStore, 'metaCampaigns'>;
  readonly rankings: SearchRankingStore;
}): LaunchAnalytics {
  return {
    searchConsoleSyncedThrough: (ref) => deps.seo.searchConsoleSyncedThrough(ref),
    async windowTotals(ref, range) {
      const days = await deps.daily.marketingDaily(ref, localRange(range));
      const campaigns = await deps.audience.metaCampaigns(
        ref,
        localRange(range),
        MAX_BASELINE_CAMPAIGNS,
      );
      const sum = (pick: (day: (typeof days)[number]) => number) =>
        days.reduce((total, day) => total + pick(day), 0);
      return {
        sessions: sum((day) => day.sessions),
        engagedSessions: sum((day) => day.engagedSessions),
        keyEvents: sum((day) => day.keyEvents),
        searchClicks: sum((day) => day.searchClicks),
        searchImpressions: sum((day) => day.searchImpressions),
        metaLeads: campaigns.reduce((total, campaign) => total + campaign.leads, 0),
      };
    },
    queryRankings: (ref, range, options) =>
      deps.rankings.queryRankings(ref, localRange(range), options),
  };
}

/**
 * Insight's public service as the web module's research source (ADR 0044 §1): evidence counts,
 * citation checks, findings with their strength and personas with their status.
 */
export function createResearchSource(insight: InsightService, page: number): ResearchSource {
  const unwrap = <T>(result: Result<T, AppError>): T => {
    if (!result.ok) throw result.error;
    return result.value;
  };
  return {
    async evidenceSummary(ref) {
      return unwrap(await insight.evidenceSummary(ref));
    },
    async recentExcerpts(ref, limit) {
      return unwrap(await insight.listEvidence(ref, { limit: Math.min(limit, page) })).map(
        (row) => row.excerpt,
      );
    },
    async knownEvidence(ref, ids) {
      return ids.length === 0 ? [] : unwrap(await insight.knownEvidence(ref, ids));
    },
    async findings(ref, limit) {
      return unwrap(await insight.listFindings(ref, { limit: Math.min(limit, page) })).map(
        (finding) => ({
          id: finding.id,
          kind: finding.kind,
          audience: finding.audience,
          statement: finding.statement,
          evidenceIds: [...finding.evidenceIds],
          strength: {
            evidence: finding.strength.evidence,
            sourceTypes: finding.strength.sourceTypes,
            label: finding.strength.label,
          },
        }),
      );
    },
    async personas(ref, limit) {
      return unwrap(await insight.listPersonas(ref, { limit: Math.min(limit, page) })).map(
        (persona) => ({
          id: persona.id,
          name: persona.name,
          audience: persona.audience,
          description: persona.description,
          leadGoal: persona.leadGoal,
          cta: persona.cta,
          status: persona.status,
          strength: persona.strength.label,
          freshUntil: persona.freshUntil,
          findingIds: [...persona.findingIds],
        }),
      );
    },
    async plannerVolumes(ref, queries) {
      return queries.length === 0 ? [] : unwrap(await insight.plannerVolumes(ref, queries));
    },
  };
}

/** Content opportunities become content ideas through the Content Engine's service. */
export function createContentIdeas(content: Pick<ContentService, 'createItem'>): ContentIdeas {
  return {
    async createIdea(ref, idea, actor) {
      const created = await content.createItem({
        tenantId: ref.tenantId,
        brandId: ref.brandId,
        input: {
          format: 'blog_post',
          channel: 'website',
          audience: idea.audience,
          language: idea.language,
          title: idea.title,
          goal: idea.goal,
          personaId: idea.personaId,
          mediaNotes: idea.notes,
        },
        status: 'idea',
        actor,
      });
      return map(created, (item) => ({ itemId: item.id }));
    },
  };
}
