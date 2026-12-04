import { bangkokDate, siteHost } from '../domain/common.js';
import { gapView, type Competitor, type CompetitorGap, type GapRow } from '../domain/competitor.js';
import {
  compareGeo,
  geoSummary,
  type GeoBaseline,
  type GeoComparison,
  type GeoObservation,
  type GeoQuestion,
  type GeoSummary,
} from '../domain/geo.js';
import {
  withPlannerVolumes,
  withRankings,
  type Keyword,
  type KeywordView,
} from '../domain/keyword.js';
import {
  rankOpportunities,
  scoreOpportunity,
  type Opportunity,
  type RankedOpportunity,
} from '../domain/opportunity.js';
import type { PerformanceRun } from '../domain/performance.js';
import type { ResearchProgram } from '../domain/program.js';
import type { ResearchScope } from '../domain/scope.js';
import { MAX_READ, rankingRange, type WebDependencies } from './context.js';
import type { BrandRef, LaunchTransaction, ResearchPersona } from './ports.js';

/** Everything a brand's research program has recorded, read in one transaction. */
export interface ResearchSnapshot {
  /** Null before the first research write or scope save; every list is then empty. */
  readonly program: ResearchProgram | null;
  readonly scope: ResearchScope | null;
  readonly keywords: readonly Keyword[];
  readonly competitors: readonly Competitor[];
  readonly gaps: readonly CompetitorGap[];
  readonly opportunities: readonly Opportunity[];
  readonly questions: readonly GeoQuestion[];
  readonly observations: readonly GeoObservation[];
  readonly baseline: GeoBaseline | null;
  readonly runs: readonly PerformanceRun[];
}

/** Performance runs a snapshot reads (the newest first). */
export const SNAPSHOT_RUNS = 20;

const EMPTY = {
  scope: null,
  keywords: [],
  competitors: [],
  gaps: [],
  opportunities: [],
  questions: [],
  observations: [],
  baseline: null,
  runs: [],
} as const;

export async function readSnapshot(
  tx: LaunchTransaction,
  program: ResearchProgram | null,
): Promise<ResearchSnapshot> {
  if (program === null) return { program, ...EMPTY };
  const id = program.id;
  const [
    scope,
    keywords,
    competitors,
    gaps,
    opportunities,
    questions,
    observations,
    baseline,
    runs,
  ] = [
    await tx.scopes.latest(id),
    await tx.keywords.list(id, MAX_READ),
    await tx.competitors.list(id),
    await tx.competitors.listGaps(id, MAX_READ),
    await tx.opportunities.list(id, MAX_READ),
    await tx.geo.listQuestions(id),
    await tx.geo.listObservations(id, MAX_READ),
    await tx.geo.latestBaseline(id),
    await tx.performance.list(id, SNAPSHOT_RUNS),
  ];
  return {
    program,
    scope: scope ?? null,
    keywords,
    competitors,
    gaps,
    opportunities,
    questions,
    observations,
    baseline: baseline ?? null,
    runs,
  };
}

/**
 * Keywords with where the brand ranks now and the newest approved Planner volume, from one Search
 * Console read and one insight read (no N+1).
 */
export async function rankedKeywords(
  deps: WebDependencies,
  ref: BrandRef,
  keywords: readonly Keyword[],
): Promise<{ readonly views: KeywordView[]; readonly range: { from: string; to: string } }> {
  const range = rankingRange(
    await deps.analytics.searchConsoleSyncedThrough(ref),
    deps.clock.now(),
  );
  const queries = keywords.map((keyword) => keyword.query);
  const [rows, planner] =
    keywords.length === 0
      ? [[], []]
      : await Promise.all([
          deps.analytics.queryRankings(ref, range, { queries, limit: keywords.length }),
          deps.research.plannerVolumes(ref, queries),
        ]);
  return { views: withPlannerVolumes(withRankings(keywords, rows), planner), range };
}

/** Opportunities scored by the documented formula and ranked (ADR 0044 §4). */
export function rankAll(
  snapshot: Pick<ResearchSnapshot, 'opportunities' | 'competitors' | 'gaps' | 'scope'>,
  keywords: readonly KeywordView[],
  personas: readonly ResearchPersona[],
): { readonly ranked: RankedOpportunity[]; readonly gapRows: GapRow[] } {
  const gapRows = gapView(snapshot.gaps, snapshot.competitors, keywords);
  const competitorKeys = new Set(gapRows.map((row) => row.key));
  const byId = new Map(keywords.map((keyword) => [keyword.id as string, keyword]));
  const personaById = new Map(personas.map((persona) => [persona.id, persona]));
  const ranked = rankOpportunities(
    snapshot.opportunities.map((opportunity) => ({
      ...opportunity,
      scoring: scoreOpportunity(opportunity, {
        keywords: opportunity.keywordIds.flatMap((id) => byId.get(id) ?? []),
        competitorKeys,
        audiences: snapshot.scope?.audiences ?? null,
        personas: opportunity.personaIds.flatMap((id) => {
          const persona = personaById.get(id);
          return persona === undefined
            ? []
            : [{ id: persona.id, audience: persona.audience, status: persona.status }];
        }),
      }),
    })),
  );
  return { ranked, gapRows };
}

export interface GeoState {
  readonly questions: readonly GeoQuestion[];
  readonly summary: GeoSummary;
  readonly baseline: GeoBaseline | null;
  readonly comparison: GeoComparison | null;
}

/** The GEO summary now, the stored baseline and how they compare. */
export function geoState(snapshot: ResearchSnapshot, now: Date): GeoState {
  const host = snapshot.scope?.currentSiteUrl ?? null;
  const summary = geoSummary(
    snapshot.questions,
    snapshot.observations,
    host === null ? null : siteHost(host),
  );
  return {
    questions: snapshot.questions,
    summary,
    baseline: snapshot.baseline,
    comparison:
      snapshot.baseline === null ? null : compareGeo(snapshot.baseline, summary, bangkokDate(now)),
  };
}

/** The newest successful measurement of the scope's current site, if any. */
export function latestMeasured(snapshot: ResearchSnapshot): PerformanceRun | null {
  const site = snapshot.scope?.currentSiteUrl ?? null;
  if (site === null) return null;
  const host = siteHost(site);
  return (
    snapshot.runs.find((run) => run.status === 'succeeded' && siteHost(run.url) === host) ?? null
  );
}
