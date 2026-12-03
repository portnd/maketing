import { AppError, err, ok, type Result, type TenantId } from '@agency-os/kernel';
import {
  addDays,
  bangkokDate,
  isUuid,
  notFound,
  phraseKey,
  pickOne,
  type Actor,
  type CompetitorId,
  type Intent,
  type PerformanceRunId,
} from '../domain/common.js';
import {
  MAX_COMPETITORS,
  MAX_GAPS,
  prepareCompetitor,
  prepareGap,
  type Competitor,
  type CompetitorGap,
  type CompetitorInput,
  type GapInput,
  type GapRow,
} from '../domain/competitor.js';
import {
  MAX_GEO_QUESTIONS,
  prepareGeoObservation,
  prepareGeoQuestion,
  type GeoBaseline,
  type GeoObservation,
  type GeoObservationInput,
  type GeoQuestion,
} from '../domain/geo.js';
import {
  MAX_KEYWORDS,
  prepareKeyword,
  sortUniverse,
  universeStats,
  type KeywordInput,
  type KeywordView,
  type UniverseStats,
} from '../domain/keyword.js';
import {
  MAX_OPPORTUNITIES,
  prepareOpportunity,
  type OpportunityInput,
  type RankedOpportunity,
} from '../domain/opportunity.js';
import {
  completeRun,
  failRun,
  MAX_RUNS_PER_DAY,
  PERFORMANCE_STRATEGIES,
  requestRun,
  type PerformanceRun,
} from '../domain/performance.js';
import { canRecordResearch, type LaunchProject } from '../domain/stage.js';
import {
  conflictOf,
  emit,
  INSIGHT_PAGE,
  limitReached,
  noProject,
  researchClosed,
  scopeOf,
  unknownEvidence,
  withBrand,
  withProject,
  type WebDependencies,
} from './context.js';
import type { BrandRef, LaunchTransaction, SitePerformanceProbe } from './ports.js';
import {
  geoState,
  rankAll,
  rankedKeywords,
  readSnapshot,
  type GeoState,
  type ResearchSnapshot,
} from './reads.js';

export const MAX_KEYWORD_PAGE = 2_000;
/** Days of Search Console data a `search_console` keyword must appear in. */
export const SEARCH_CONSOLE_LOOKBACK_DAYS = 90;
/** Observations the GEO board lists (newest first). */
export const GEO_BOARD_OBSERVATIONS = 200;
export const MAX_IDEA_NOTES_CHARS = 2_000;

export interface KeywordUniverse {
  readonly range: { readonly from: string; readonly to: string };
  readonly stats: UniverseStats;
  readonly keywords: readonly KeywordView[];
}

export interface CompetitorBoard {
  readonly competitors: readonly Competitor[];
  readonly gaps: readonly CompetitorGap[];
  readonly rows: readonly GapRow[];
}

export interface GeoBoard extends GeoState {
  readonly observations: readonly GeoObservation[];
}

export interface PerformanceBoard {
  readonly currentSiteUrl: string | null;
  readonly waiver: string | null;
  readonly runs: readonly PerformanceRun[];
}

export interface ResearchService {
  listKeywords(
    ref: BrandRef,
    query: {
      readonly cluster?: string | undefined;
      readonly intent?: Intent | undefined;
      readonly limit: number;
    },
  ): Promise<Result<KeywordUniverse, AppError>>;
  recordKeyword(
    ref: BrandRef,
    input: KeywordInput,
    actor: Actor,
  ): Promise<Result<KeywordView, AppError>>;
  /** Asks Keyword Planner for volumes: fails closed until a Basic token exists (ADR 0035 §1). */
  requestKeywordMetrics(ref: BrandRef): Promise<Result<never, AppError>>;
  listCompetitors(ref: BrandRef): Promise<Result<CompetitorBoard, AppError>>;
  recordCompetitor(
    ref: BrandRef,
    input: CompetitorInput,
    actor: Actor,
  ): Promise<Result<Competitor, AppError>>;
  recordGap(
    ref: BrandRef,
    competitorId: string,
    input: GapInput,
    actor: Actor,
  ): Promise<Result<CompetitorGap, AppError>>;
  listOpportunities(ref: BrandRef): Promise<Result<readonly RankedOpportunity[], AppError>>;
  recordOpportunity(
    ref: BrandRef,
    input: OpportunityInput,
    actor: Actor,
  ): Promise<Result<RankedOpportunity, AppError>>;
  sendToContent(
    ref: BrandRef,
    opportunityId: string,
    actor: Actor,
  ): Promise<Result<RankedOpportunity, AppError>>;
  geo(ref: BrandRef): Promise<Result<GeoBoard, AppError>>;
  recordGeoObservation(
    ref: BrandRef,
    input: GeoObservationInput & { readonly question: string; readonly language: string },
    actor: Actor,
  ): Promise<
    Result<{ readonly question: GeoQuestion; readonly observation: GeoObservation }, AppError>
  >;
  captureGeoBaseline(ref: BrandRef, actor: Actor): Promise<Result<GeoBaseline, AppError>>;
  performance(ref: BrandRef): Promise<Result<PerformanceBoard, AppError>>;
  requestPerformanceRun(
    ref: BrandRef,
    strategy: string,
    actor: Actor,
  ): Promise<Result<PerformanceRun, AppError>>;
  /** The worker's measurement of a requested run (ADR 0044 §5); no transaction spans the call. */
  measureRun(tenantId: TenantId, runId: string): Promise<Result<PerformanceRun, AppError>>;
  /** Fails a run whose measurement ran out of retries. */
  failRunAfterRetries(
    tenantId: TenantId,
    runId: string,
    code: string,
  ): Promise<Result<PerformanceRun, AppError>>;
}

const SYSTEM: Actor = { type: 'system', id: 'web-performance-probe' };
/** Probe failures worth another attempt later (Temporal retries them with backoff). */
const RETRYABLE: readonly AppError['code'][] = ['DEPENDENCY_UNAVAILABLE', 'RATE_LIMITED'];

/** Content research (ADR 0044 §3): keywords, competitors, opportunities, GEO and performance. */
export function createResearchService(
  deps: WebDependencies & { readonly probe?: SitePerformanceProbe },
): ResearchService {
  /** The project, read once, refused unless research is open; the write re-checks it locked. */
  async function openProject(ref: BrandRef): Promise<Result<LaunchProject, AppError>> {
    const project = await deps.uow.run(scopeOf(ref.tenantId), (tx) =>
      tx.launches.find(ref.brandId, false),
    );
    if (project === undefined) return err(noProject());
    return canRecordResearch(project) ? ok(project) : err(researchClosed(project));
  }

  /** Runs `work` on the locked project while research is still open. */
  function write<T>(
    ref: BrandRef,
    work: (tx: LaunchTransaction, project: LaunchProject) => Promise<Result<T, AppError>>,
  ): Promise<Result<T, AppError>> {
    return withProject(deps, ref, { forUpdate: true }, (tx, project) =>
      canRecordResearch(project)
        ? work(tx, project)
        : Promise.resolve(err(researchClosed(project))),
    );
  }

  async function citesKnown(ref: BrandRef, ids: readonly string[]): Promise<boolean> {
    if (ids.length === 0) return true;
    const known = new Set(await deps.research.knownEvidence(ref, ids));
    return ids.every((id) => known.has(id));
  }

  async function snapshotOf(ref: BrandRef): Promise<Result<ResearchSnapshot, AppError>> {
    const snapshot = await deps.uow.run(scopeOf(ref.tenantId), async (tx) => {
      const project = await tx.launches.find(ref.brandId, false);
      return project === undefined ? undefined : readSnapshot(tx, project);
    });
    return snapshot === undefined ? err(noProject()) : ok(snapshot);
  }

  async function ranked(ref: BrandRef, snapshot: ResearchSnapshot): Promise<RankedOpportunity[]> {
    const { views } = await rankedKeywords(deps, ref, snapshot.keywords);
    return rankAll(snapshot, views, await deps.research.personas(ref, INSIGHT_PAGE)).ranked;
  }

  async function rankedOne(
    ref: BrandRef,
    id: string,
  ): Promise<Result<RankedOpportunity, AppError>> {
    const snapshot = await snapshotOf(ref);
    if (!snapshot.ok) return snapshot;
    const row = (await ranked(ref, snapshot.value)).find((opportunity) => opportunity.id === id);
    /* v8 ignore next -- called with an opportunity this request just stored */
    return row === undefined ? err(notFound('Opportunity')) : ok(row);
  }

  async function settleRun(
    tenantId: TenantId,
    runId: PerformanceRunId,
    settle: (run: PerformanceRun, now: Date) => Result<PerformanceRun, AppError>,
  ): Promise<Result<PerformanceRun, AppError>> {
    return deps.uow.run(scopeOf(tenantId), async (tx) => {
      const run = await tx.performance.find(runId, true);
      if (run === undefined) return err(notFound('Performance run'));
      if (run.status !== 'requested') return ok(run);
      const now = deps.clock.now();
      const settled = settle(run, now);
      if (!settled.ok) return settled;
      const stored = await tx.performance.update(settled.value);
      await emit(tx, {
        action:
          stored.status === 'succeeded'
            ? 'web.performance_run_completed'
            : 'web.performance_run_failed',
        actor: SYSTEM,
        target: { type: 'performance_run', id: stored.id },
        metadata: {
          runId: stored.id,
          projectId: stored.projectId,
          status: stored.status,
          failureCode: stored.failureCode,
          performance: stored.measurement?.scores.performance ?? null,
        },
        now,
      });
      return ok(stored);
    });
  }

  return {
    listKeywords: (ref, query) =>
      withBrand(deps, ref, async () => {
        const snapshot = await snapshotOf(ref);
        if (!snapshot.ok) return snapshot;
        const { views, range } = await rankedKeywords(deps, ref, snapshot.value.keywords);
        const cluster = query.cluster === undefined ? undefined : phraseKey(query.cluster);
        const filtered = sortUniverse(views).filter(
          (keyword) =>
            (cluster === undefined || keyword.cluster === cluster) &&
            (query.intent === undefined || keyword.intent === query.intent),
        );
        return ok({
          range,
          stats: universeStats(views),
          keywords: filtered.slice(0, Math.min(query.limit, MAX_KEYWORD_PAGE)),
        });
      }),

    recordKeyword: (ref, input, actor) =>
      withBrand(deps, ref, async () => {
        const project = await openProject(ref);
        if (!project.ok) return project;
        const now = deps.clock.now();
        const prepared = prepareKeyword(input, {
          id: deps.ids.next<'KeywordId'>(),
          tenantId: ref.tenantId,
          projectId: project.value.id,
          recordedBy: actor,
          now,
        });
        if (!prepared.ok) return prepared;
        const keyword = prepared.value;
        if (keyword.source === 'search_console') {
          const to = addDays(bangkokDate(now), -1);
          const rows = await deps.analytics.queryRankings(
            ref,
            { from: addDays(to, 1 - SEARCH_CONSOLE_LOOKBACK_DAYS), to },
            { queries: [keyword.query], limit: 1 },
          );
          if (rows.length === 0) {
            return err(
              conflictOf('The query is not in the brand’s Search Console data', {
                reason: 'not_in_search_console',
              }),
            );
          }
        }
        if (!(await citesKnown(ref, keyword.evidenceId === null ? [] : [keyword.evidenceId]))) {
          return err(unknownEvidence());
        }
        const stored = await write(ref, async (tx, locked) => {
          const exists = await tx.keywords.exists(locked.id, keyword.query);
          if (!exists && (await tx.keywords.count(locked.id)) >= MAX_KEYWORDS) {
            return err(limitReached('keywords', MAX_KEYWORDS));
          }
          const row = await tx.keywords.upsert({ ...keyword, projectId: locked.id });
          await emit(tx, {
            action: 'web.keyword_recorded',
            actor,
            target: { type: 'keyword', id: row.id },
            metadata: {
              keywordId: row.id,
              projectId: locked.id,
              brandId: ref.brandId,
              source: row.source,
              intent: row.intent,
              replaced: exists,
            },
            now,
          });
          return ok(row);
        });
        if (!stored.ok) return stored;
        const [view] = (await rankedKeywords(deps, ref, [stored.value])).views;
        /* v8 ignore next -- one keyword in, one view out */
        if (view === undefined) throw new Error('A keyword view was lost');
        return ok(view);
      }),

    requestKeywordMetrics: (ref) =>
      withBrand(deps, ref, () => {
        const status = deps.keywordPlanner.status;
        const reason =
          status.state === 'not_configured' ? status.reason : 'keyword_planner_not_built';
        // No Keyword Planner adapter exists until a Basic token (C5): fail closed either way.
        return Promise.resolve(
          err(
            new AppError('DEPENDENCY_UNAVAILABLE', 'Keyword Planner metrics are not available', {
              details: { reason },
            }),
          ),
        );
      }),

    listCompetitors: (ref) =>
      withBrand(deps, ref, async () => {
        const snapshot = await snapshotOf(ref);
        if (!snapshot.ok) return snapshot;
        const { views } = await rankedKeywords(deps, ref, snapshot.value.keywords);
        const { gapRows } = rankAll({ ...snapshot.value, opportunities: [] }, views, []);
        return ok({
          competitors: snapshot.value.competitors,
          gaps: snapshot.value.gaps,
          rows: gapRows,
        });
      }),

    recordCompetitor: (ref, input, actor) =>
      withBrand(deps, ref, async () => {
        const project = await openProject(ref);
        if (!project.ok) return project;
        const now = deps.clock.now();
        const prepared = prepareCompetitor(input, {
          id: deps.ids.next<'CompetitorId'>(),
          tenantId: ref.tenantId,
          projectId: project.value.id,
          recordedBy: actor,
          now,
        });
        if (!prepared.ok) return prepared;
        const competitor = prepared.value;
        if (
          !(await citesKnown(ref, competitor.evidenceId === null ? [] : [competitor.evidenceId]))
        ) {
          return err(unknownEvidence());
        }
        return write(ref, async (tx, locked) => {
          const known = await tx.competitors.byHost(locked.id, competitor.host);
          if (known !== undefined) {
            return err(
              conflictOf('This competitor is already recorded', {
                reason: 'competitor_exists',
                competitorId: known.id,
              }),
            );
          }
          if ((await tx.competitors.list(locked.id)).length >= MAX_COMPETITORS) {
            return err(limitReached('competitors', MAX_COMPETITORS));
          }
          await tx.competitors.insert(competitor);
          await emit(tx, {
            action: 'web.competitor_recorded',
            actor,
            target: { type: 'competitor', id: competitor.id },
            metadata: { competitorId: competitor.id, projectId: locked.id, brandId: ref.brandId },
            now,
          });
          return ok(competitor);
        });
      }),

    recordGap: (ref, competitorId, input, actor) =>
      withBrand(deps, ref, async () => {
        const project = await openProject(ref);
        if (!project.ok) return project;
        const competitor = isUuid(competitorId)
          ? await deps.uow.run(scopeOf(ref.tenantId), (tx) =>
              tx.competitors.find(project.value.id, competitorId as CompetitorId),
            )
          : undefined;
        if (competitor === undefined) return err(notFound('Competitor'));
        const now = deps.clock.now();
        const prepared = prepareGap(input, competitor, {
          id: deps.ids.next<'CompetitorGapId'>(),
          tenantId: ref.tenantId,
          projectId: project.value.id,
          recordedBy: actor,
          now,
        });
        if (!prepared.ok) return prepared;
        const gap = prepared.value;
        if (!(await citesKnown(ref, [gap.evidenceId]))) return err(unknownEvidence());
        return write(ref, async (tx, locked) => {
          if (await tx.competitors.gapExists(competitor.id, gap.topic)) {
            return err(
              conflictOf('This competitor already has this topic', { reason: 'gap_exists' }),
            );
          }
          if ((await tx.competitors.countGaps(locked.id)) >= MAX_GAPS) {
            return err(limitReached('gap rows', MAX_GAPS));
          }
          await tx.competitors.insertGap(gap);
          await emit(tx, {
            action: 'web.competitor_gap_recorded',
            actor,
            target: { type: 'competitor_gap', id: gap.id },
            metadata: {
              gapId: gap.id,
              competitorId: competitor.id,
              projectId: locked.id,
              brandId: ref.brandId,
            },
            now,
          });
          return ok(gap);
        });
      }),

    listOpportunities: (ref) =>
      withBrand(deps, ref, async () => {
        const snapshot = await snapshotOf(ref);
        return snapshot.ok ? ok(await ranked(ref, snapshot.value)) : snapshot;
      }),

    recordOpportunity: (ref, input, actor) =>
      withBrand(deps, ref, async () => {
        const project = await openProject(ref);
        if (!project.ok) return project;
        const now = deps.clock.now();
        const prepared = prepareOpportunity(input, {
          id: deps.ids.next<'OpportunityId'>(),
          tenantId: ref.tenantId,
          projectId: project.value.id,
          recordedBy: actor,
          now,
        });
        if (!prepared.ok) return prepared;
        const opportunity = prepared.value;
        if (!(await citesKnown(ref, opportunity.evidenceIds))) return err(unknownEvidence());
        if (opportunity.personaIds.length > 0) {
          const personas = await deps.research.personas(ref, INSIGHT_PAGE);
          for (const id of opportunity.personaIds) {
            const persona = personas.find((row) => row.id === id);
            if (persona === undefined) return err(notFound('Persona'));
            if (persona.audience !== opportunity.audience) {
              return err(
                conflictOf('A topic links personas of its own audience only', {
                  reason: 'persona_audience_mismatch',
                }),
              );
            }
          }
        }
        const stored = await write(ref, async (tx, locked) => {
          const keywords = await tx.keywords.byIds(locked.id, opportunity.keywordIds);
          if (keywords.length !== opportunity.keywordIds.length) {
            return err(
              conflictOf('Every keyword must be in this launch’s universe', {
                reason: 'unknown_keyword',
              }),
            );
          }
          if (await tx.opportunities.titleExists(locked.id, opportunity.title)) {
            return err(
              conflictOf('An opportunity with this title exists', {
                reason: 'opportunity_exists',
              }),
            );
          }
          if ((await tx.opportunities.count(locked.id)) >= MAX_OPPORTUNITIES) {
            return err(limitReached('opportunities', MAX_OPPORTUNITIES));
          }
          await tx.opportunities.insert(opportunity);
          await emit(tx, {
            action: 'web.opportunity_recorded',
            actor,
            target: { type: 'content_opportunity', id: opportunity.id },
            metadata: {
              opportunityId: opportunity.id,
              projectId: locked.id,
              brandId: ref.brandId,
              status: opportunity.status,
              exclusionReason: opportunity.exclusionReason,
            },
            now,
          });
          return ok(opportunity);
        });
        return stored.ok ? rankedOne(ref, stored.value.id) : stored;
      }),

    sendToContent: (ref, opportunityId, actor) =>
      withBrand(deps, ref, async () => {
        const snapshot = await snapshotOf(ref);
        if (!snapshot.ok) return snapshot;
        const opportunity = snapshot.value.opportunities.find((row) => row.id === opportunityId);
        if (opportunity === undefined) return err(notFound('Opportunity'));
        if (opportunity.status !== 'active') {
          return err(
            conflictOf('An excluded topic is never sent to content', {
              reason: 'opportunity_excluded',
            }),
          );
        }
        if (opportunity.contentItemId !== null) {
          return err(conflictOf('This topic was already sent', { reason: 'already_sent' }));
        }
        const audience = snapshot.value.brief?.audiences.find(
          (row) => row.audience === opportunity.audience,
        );
        if (audience === undefined) {
          return err(
            conflictOf('The brief does not target this audience', {
              reason: 'audience_not_targeted',
            }),
          );
        }
        const personas = await deps.research.personas(ref, INSIGHT_PAGE);
        const persona = personas.find(
          (row) =>
            opportunity.personaIds.includes(row.id) &&
            row.status === 'confirmed' &&
            row.audience === opportunity.audience,
        );
        const keywords = snapshot.value.keywords.filter((row) =>
          opportunity.keywordIds.includes(row.id),
        );
        const thai = keywords.filter((row) => row.language === 'th').length;
        const notes = [
          `From the launch research: cluster "${opportunity.cluster}", intent ${opportunity.intent}.`,
          `Keywords: ${keywords.map((row) => row.query).join(', ')}.`,
          ...(opportunity.angle === null ? [] : [`Angle: ${opportunity.angle}.`]),
        ].join('\n');
        const created = await deps.content.createIdea(
          ref,
          {
            title: opportunity.title,
            audience: opportunity.audience,
            language: keywords.length > 0 && thai * 2 < keywords.length ? 'en' : 'th',
            goal: audience.primaryConversion,
            personaId: persona?.id ?? null,
            notes: Array.from(notes).slice(0, MAX_IDEA_NOTES_CHARS).join(''),
          },
          actor,
        );
        if (!created.ok) return created;
        const sent = await withProject(deps, ref, { forUpdate: false }, async (tx, project) => {
          const row = await tx.opportunities.find(project.id, opportunity.id, true);
          /* v8 ignore next -- opportunities are never deleted */
          if (row === undefined) return err(notFound('Opportunity'));
          if (row.contentItemId !== null) {
            return err(conflictOf('This topic was already sent', { reason: 'already_sent' }));
          }
          const now = deps.clock.now();
          const stored = await tx.opportunities.markSent({
            ...row,
            contentItemId: created.value.itemId,
            sentAt: now,
          });
          await emit(tx, {
            action: 'web.opportunity_sent_to_content',
            actor,
            target: { type: 'content_opportunity', id: stored.id },
            metadata: {
              opportunityId: stored.id,
              projectId: project.id,
              brandId: ref.brandId,
              contentItemId: created.value.itemId,
            },
            now,
          });
          return ok(stored);
        });
        return sent.ok ? rankedOne(ref, sent.value.id) : sent;
      }),

    geo: (ref) =>
      withBrand(deps, ref, async () => {
        const snapshot = await snapshotOf(ref);
        if (!snapshot.ok) return snapshot;
        return ok({
          ...geoState(snapshot.value, deps.clock.now()),
          observations: snapshot.value.observations.slice(0, GEO_BOARD_OBSERVATIONS),
        });
      }),

    recordGeoObservation: (ref, input, actor) =>
      withBrand(deps, ref, async () => {
        const project = await openProject(ref);
        if (!project.ok) return project;
        const now = deps.clock.now();
        const asked = prepareGeoQuestion(input, {
          id: deps.ids.next<'GeoQuestionId'>(),
          tenantId: ref.tenantId,
          projectId: project.value.id,
          recordedBy: actor,
          now,
        });
        if (!asked.ok) return asked;
        return write(ref, async (tx, locked) => {
          let question = await tx.geo.findQuestion(locked.id, asked.value.questionKey);
          if (question === undefined) {
            if ((await tx.geo.listQuestions(locked.id)).length >= MAX_GEO_QUESTIONS) {
              return err(limitReached('GEO questions', MAX_GEO_QUESTIONS));
            }
            question = asked.value;
            await tx.geo.insertQuestion(question);
          }
          const observed = prepareGeoObservation(input, question, {
            id: deps.ids.next<'GeoObservationId'>(),
            tenantId: ref.tenantId,
            projectId: locked.id,
            recordedBy: actor,
            now,
            today: bangkokDate(now),
          });
          if (!observed.ok) return observed;
          const observation = observed.value;
          if (
            await tx.geo.observationExists(
              question.id,
              observation.assistant,
              observation.observedOn,
            )
          ) {
            return err(
              conflictOf('This assistant’s answer for that day is already recorded', {
                reason: 'observation_exists',
              }),
            );
          }
          await tx.geo.insertObservation(observation);
          await emit(tx, {
            action: 'web.geo_observation_recorded',
            actor,
            target: { type: 'geo_observation', id: observation.id },
            metadata: {
              observationId: observation.id,
              questionId: question.id,
              projectId: locked.id,
              brandId: ref.brandId,
              assistant: observation.assistant,
              brandMentioned: observation.brandMentioned,
            },
            now,
          });
          return ok({ question, observation });
        });
      }),

    captureGeoBaseline: (ref, actor) =>
      withBrand(deps, ref, async () => {
        const snapshot = await snapshotOf(ref);
        if (!snapshot.ok) return snapshot;
        const now = deps.clock.now();
        const { summary } = geoState(snapshot.value, now);
        if (summary.answers === 0) {
          return err(
            conflictOf('Record answers before capturing the baseline', {
              reason: 'nothing_to_capture',
            }),
          );
        }
        return write(ref, async (tx, locked) => {
          const baseline: GeoBaseline = {
            id: deps.ids.next<'GeoBaselineId'>(),
            capturedOn: bangkokDate(now),
            summary,
            recordedBy: actor,
            createdAt: now,
          };
          await tx.geo.insertBaseline(locked.id, baseline);
          await emit(tx, {
            action: 'web.geo_baseline_captured',
            actor,
            target: { type: 'launch_project', id: locked.id },
            metadata: {
              baselineId: baseline.id,
              projectId: locked.id,
              brandId: ref.brandId,
              answers: summary.answers,
              assistants: summary.assistantsCovered,
            },
            now,
          });
          return ok(baseline);
        });
      }),

    performance: (ref) =>
      withBrand(deps, ref, async () => {
        const snapshot = await snapshotOf(ref);
        if (!snapshot.ok) return snapshot;
        return ok({
          currentSiteUrl: snapshot.value.brief?.currentSiteUrl ?? null,
          waiver: snapshot.value.project.performanceWaiver,
          runs: snapshot.value.runs,
        });
      }),

    requestPerformanceRun: (ref, strategy, actor) =>
      withBrand(deps, ref, async () => {
        const picked = pickOne(PERFORMANCE_STRATEGIES, strategy);
        if (picked === undefined) {
          return err(
            new AppError('VALIDATION_FAILED', 'Invalid performance run: mobile or desktop', {
              details: { field: 'strategy' },
            }),
          );
        }
        return write(ref, async (tx, project) => {
          const brief = await tx.briefs.latest(project.id);
          const url = brief?.currentSiteUrl ?? null;
          if (url === null) {
            return err(
              conflictOf('The brief names no current site to measure', {
                reason: 'no_current_site',
              }),
            );
          }
          if ((await tx.performance.pending(project.id)) !== undefined) {
            return err(conflictOf('A measurement is already running', { reason: 'run_pending' }));
          }
          const now = deps.clock.now();
          const dayStart = new Date(`${bangkokDate(now)}T00:00:00+07:00`);
          if ((await tx.performance.countSince(project.id, dayStart)) >= MAX_RUNS_PER_DAY) {
            return err(limitReached('measurements a day', MAX_RUNS_PER_DAY));
          }
          const run = requestRun({
            id: deps.ids.next<'PerformanceRunId'>(),
            tenantId: ref.tenantId,
            projectId: project.id,
            url,
            strategy: picked,
            requestedBy: actor,
            now,
          });
          await tx.performance.insert(run);
          // The worker starts the measurement from this event (ADR 0044 §5).
          await emit(tx, {
            action: 'web.performance_run_requested',
            actor,
            target: { type: 'performance_run', id: run.id },
            metadata: { runId: run.id, projectId: project.id, brandId: ref.brandId },
            now,
          });
          return ok(run);
        });
      }),

    async measureRun(tenantId, runId) {
      if (deps.probe === undefined) throw new Error('The performance probe is not configured');
      const probe = deps.probe;
      if (!isUuid(runId)) return err(notFound('Performance run'));
      const id = runId as PerformanceRunId;
      const run = await deps.uow.run(scopeOf(tenantId), (tx) => tx.performance.find(id, false));
      if (run === undefined) return err(notFound('Performance run'));
      if (run.status !== 'requested') return ok(run);
      // The provider call happens outside any transaction.
      const measured = await probe.measure(run.url, run.strategy);
      if (!measured.ok) {
        if (RETRYABLE.includes(measured.error.code)) return measured;
        const code =
          typeof measured.error.details?.['reason'] === 'string'
            ? measured.error.details['reason']
            : measured.error.code.toLowerCase();
        return settleRun(tenantId, id, (row, now) => failRun(row, code, now));
      }
      return settleRun(tenantId, id, (row, now) => completeRun(row, measured.value, now));
    },

    failRunAfterRetries: (tenantId, runId, code) =>
      isUuid(runId)
        ? settleRun(tenantId, runId as PerformanceRunId, (row, now) => failRun(row, code, now))
        : Promise.resolve(err(notFound('Performance run'))),
  };
}
