import { AppError, err, ok, type Result } from '@agency-os/kernel';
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
  type ResearchProgramId,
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
  MAX_RUNS_PER_DAY,
  PERFORMANCE_STRATEGIES,
  requestRun,
  type PerformanceRun,
} from '../domain/performance.js';
import { canRecordResearch, type ResearchProgram } from '../domain/program.js';
import {
  conflictOf,
  emit,
  ensureProgram,
  INSIGHT_PAGE,
  limitReached,
  researchClosed,
  scopeOf,
  unknownEvidence,
  withBrand,
  type WebDependencies,
} from './context.js';
import type { BrandRef, LaunchTransaction } from './ports.js';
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
}

/**
 * Brand research artefacts (ADR 0044 §3, ADR 0047): keywords, competitors, opportunities, GEO and
 * performance, recorded on the brand's research program, which the first write creates.
 */
export function createResearchService(deps: WebDependencies): ResearchService {
  /**
   * The id artefacts are prepared with: the brand's program, read once and refused unless it is
   * collecting, or a placeholder when none exists yet. The write locks (or creates) the program,
   * re-checks it and stamps its real id on the artefact.
   */
  async function openProgram(ref: BrandRef): Promise<Result<ResearchProgramId, AppError>> {
    const program = await deps.uow.run(scopeOf(ref.tenantId), (tx) =>
      tx.programs.find(ref.brandId, false),
    );
    if (program === undefined) return ok(deps.ids.next<'ResearchProgramId'>());
    return canRecordResearch(program) ? ok(program.id) : err(researchClosed(program));
  }

  /** Runs `work` on the locked (or new) program while research is still collecting. */
  function write<T>(
    ref: BrandRef,
    actor: Actor,
    work: (tx: LaunchTransaction, program: ResearchProgram) => Promise<Result<T, AppError>>,
  ): Promise<Result<T, AppError>> {
    return deps.uow.run(scopeOf(ref.tenantId), async (tx) => {
      const program = await ensureProgram(deps, tx, ref, actor);
      return canRecordResearch(program) ? work(tx, program) : err(researchClosed(program));
    });
  }

  async function citesKnown(ref: BrandRef, ids: readonly string[]): Promise<boolean> {
    if (ids.length === 0) return true;
    const known = new Set(await deps.research.knownEvidence(ref, ids));
    return ids.every((id) => known.has(id));
  }

  /** Everything recorded so far (empty before the program exists). */
  const snapshotOf = (ref: BrandRef): Promise<ResearchSnapshot> =>
    deps.uow.run(scopeOf(ref.tenantId), async (tx) =>
      readSnapshot(tx, (await tx.programs.find(ref.brandId, false)) ?? null),
    );

  async function ranked(ref: BrandRef, snapshot: ResearchSnapshot): Promise<RankedOpportunity[]> {
    const { views } = await rankedKeywords(deps, ref, snapshot.keywords);
    return rankAll(snapshot, views, await deps.research.personas(ref, INSIGHT_PAGE)).ranked;
  }

  async function rankedOne(
    ref: BrandRef,
    id: string,
  ): Promise<Result<RankedOpportunity, AppError>> {
    const snapshot = await snapshotOf(ref);
    const row = (await ranked(ref, snapshot)).find((opportunity) => opportunity.id === id);
    /* v8 ignore next -- called with an opportunity this request just stored */
    return row === undefined ? err(notFound('Opportunity')) : ok(row);
  }

  return {
    listKeywords: (ref, query) =>
      withBrand(deps, ref, async () => {
        const snapshot = await snapshotOf(ref);
        const { views, range } = await rankedKeywords(deps, ref, snapshot.keywords);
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
        const programId = await openProgram(ref);
        if (!programId.ok) return programId;
        const now = deps.clock.now();
        const prepared = prepareKeyword(input, {
          id: deps.ids.next<'KeywordId'>(),
          tenantId: ref.tenantId,
          programId: programId.value,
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
        if (keyword.source === 'keyword_planner') {
          // Only a query the cited, approved export holds (ADR 0045 §3).
          const [row] = await deps.research.plannerVolumes(ref, [keyword.query]);
          if (row?.evidenceId !== keyword.evidenceId) {
            return err(
              conflictOf('The query is not in the approved Keyword Planner export it cites', {
                reason: 'not_in_planner_export',
              }),
            );
          }
        }
        const stored = await write(ref, actor, async (tx, locked) => {
          const exists = await tx.keywords.exists(locked.id, keyword.query);
          if (!exists && (await tx.keywords.count(locked.id)) >= MAX_KEYWORDS) {
            return err(limitReached('keywords', MAX_KEYWORDS));
          }
          const row = await tx.keywords.upsert({ ...keyword, programId: locked.id });
          await emit(tx, {
            action: 'web.keyword_recorded',
            actor,
            target: { type: 'keyword', id: row.id },
            metadata: {
              keywordId: row.id,
              programId: locked.id,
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
        const { views } = await rankedKeywords(deps, ref, snapshot.keywords);
        const { gapRows } = rankAll({ ...snapshot, opportunities: [] }, views, []);
        return ok({
          competitors: snapshot.competitors,
          gaps: snapshot.gaps,
          rows: gapRows,
        });
      }),

    recordCompetitor: (ref, input, actor) =>
      withBrand(deps, ref, async () => {
        const programId = await openProgram(ref);
        if (!programId.ok) return programId;
        const now = deps.clock.now();
        const prepared = prepareCompetitor(input, {
          id: deps.ids.next<'CompetitorId'>(),
          tenantId: ref.tenantId,
          programId: programId.value,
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
        return write(ref, actor, async (tx, locked) => {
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
          await tx.competitors.insert({ ...competitor, programId: locked.id });
          await emit(tx, {
            action: 'web.competitor_recorded',
            actor,
            target: { type: 'competitor', id: competitor.id },
            metadata: { competitorId: competitor.id, programId: locked.id, brandId: ref.brandId },
            now,
          });
          return ok({ ...competitor, programId: locked.id });
        });
      }),

    recordGap: (ref, competitorId, input, actor) =>
      withBrand(deps, ref, async () => {
        const programId = await openProgram(ref);
        if (!programId.ok) return programId;
        const competitor = isUuid(competitorId)
          ? await deps.uow.run(scopeOf(ref.tenantId), (tx) =>
              tx.competitors.find(programId.value, competitorId as CompetitorId),
            )
          : undefined;
        if (competitor === undefined) return err(notFound('Competitor'));
        const now = deps.clock.now();
        const prepared = prepareGap(input, competitor, {
          id: deps.ids.next<'CompetitorGapId'>(),
          tenantId: ref.tenantId,
          programId: programId.value,
          recordedBy: actor,
          now,
        });
        if (!prepared.ok) return prepared;
        const gap = prepared.value;
        if (!(await citesKnown(ref, [gap.evidenceId]))) return err(unknownEvidence());
        return write(ref, actor, async (tx, locked) => {
          if (await tx.competitors.gapExists(competitor.id, gap.topic)) {
            return err(
              conflictOf('This competitor already has this topic', { reason: 'gap_exists' }),
            );
          }
          if ((await tx.competitors.countGaps(locked.id)) >= MAX_GAPS) {
            return err(limitReached('gap rows', MAX_GAPS));
          }
          await tx.competitors.insertGap({ ...gap, programId: locked.id });
          await emit(tx, {
            action: 'web.competitor_gap_recorded',
            actor,
            target: { type: 'competitor_gap', id: gap.id },
            metadata: {
              gapId: gap.id,
              competitorId: competitor.id,
              programId: locked.id,
              brandId: ref.brandId,
            },
            now,
          });
          return ok({ ...gap, programId: locked.id });
        });
      }),

    listOpportunities: (ref) =>
      withBrand(deps, ref, async () => {
        return ok(await ranked(ref, await snapshotOf(ref)));
      }),

    recordOpportunity: (ref, input, actor) =>
      withBrand(deps, ref, async () => {
        const programId = await openProgram(ref);
        if (!programId.ok) return programId;
        const now = deps.clock.now();
        const prepared = prepareOpportunity(input, {
          id: deps.ids.next<'OpportunityId'>(),
          tenantId: ref.tenantId,
          programId: programId.value,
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
        const stored = await write(ref, actor, async (tx, locked) => {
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
          await tx.opportunities.insert({ ...opportunity, programId: locked.id });
          await emit(tx, {
            action: 'web.opportunity_recorded',
            actor,
            target: { type: 'content_opportunity', id: opportunity.id },
            metadata: {
              opportunityId: opportunity.id,
              programId: locked.id,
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
        const opportunity = snapshot.opportunities.find((row) => row.id === opportunityId);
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
        const audience = snapshot.scope?.audiences.find(
          (row) => row.audience === opportunity.audience,
        );
        if (audience === undefined) {
          return err(
            conflictOf('The research scope does not target this audience', {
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
        const keywords = snapshot.keywords.filter((row) => opportunity.keywordIds.includes(row.id));
        const thai = keywords.filter((row) => row.language === 'th').length;
        const notes = [
          `From the brand research: cluster "${opportunity.cluster}", intent ${opportunity.intent}.`,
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
        const sent = await deps.uow.run(scopeOf(ref.tenantId), async (tx) => {
          const row = await tx.opportunities.find(opportunity.programId, opportunity.id, true);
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
              programId: opportunity.programId,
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
        return ok({
          ...geoState(snapshot, deps.clock.now()),
          observations: snapshot.observations.slice(0, GEO_BOARD_OBSERVATIONS),
        });
      }),

    recordGeoObservation: (ref, input, actor) =>
      withBrand(deps, ref, async () => {
        const programId = await openProgram(ref);
        if (!programId.ok) return programId;
        const now = deps.clock.now();
        const asked = prepareGeoQuestion(input, {
          id: deps.ids.next<'GeoQuestionId'>(),
          tenantId: ref.tenantId,
          programId: programId.value,
          recordedBy: actor,
          now,
        });
        if (!asked.ok) return asked;
        return write(ref, actor, async (tx, locked) => {
          let question = await tx.geo.findQuestion(locked.id, asked.value.questionKey);
          if (question === undefined) {
            if ((await tx.geo.listQuestions(locked.id)).length >= MAX_GEO_QUESTIONS) {
              return err(limitReached('GEO questions', MAX_GEO_QUESTIONS));
            }
            question = { ...asked.value, programId: locked.id };
            await tx.geo.insertQuestion(question);
          }
          const observed = prepareGeoObservation(input, question, {
            id: deps.ids.next<'GeoObservationId'>(),
            tenantId: ref.tenantId,
            programId: locked.id,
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
              programId: locked.id,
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
        const now = deps.clock.now();
        const { summary } = geoState(snapshot, now);
        if (summary.answers === 0) {
          return err(
            conflictOf('Record answers before capturing the baseline', {
              reason: 'nothing_to_capture',
            }),
          );
        }
        return write(ref, actor, async (tx, locked) => {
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
            target: { type: 'research_program', id: locked.id },
            metadata: {
              baselineId: baseline.id,
              programId: locked.id,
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
        return ok({
          currentSiteUrl: snapshot.scope?.currentSiteUrl ?? null,
          waiver: snapshot.program?.performanceWaiver ?? null,
          runs: snapshot.runs,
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
        return write(ref, actor, async (tx, program) => {
          const scope = await tx.scopes.latest(program.id);
          const url = scope?.currentSiteUrl ?? null;
          if (url === null) {
            return err(
              conflictOf('The research scope names no current site to measure', {
                reason: 'no_current_site',
              }),
            );
          }
          if ((await tx.performance.pending(program.id)) !== undefined) {
            return err(conflictOf('A measurement is already running', { reason: 'run_pending' }));
          }
          const now = deps.clock.now();
          const dayStart = new Date(`${bangkokDate(now)}T00:00:00+07:00`);
          if ((await tx.performance.countSince(program.id, dayStart)) >= MAX_RUNS_PER_DAY) {
            return err(limitReached('measurements a day', MAX_RUNS_PER_DAY));
          }
          const run = requestRun({
            id: deps.ids.next<'PerformanceRunId'>(),
            tenantId: ref.tenantId,
            programId: program.id,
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
            metadata: { runId: run.id, programId: program.id, brandId: ref.brandId },
            now,
          });
          return ok(run);
        });
      }),
  };
}
