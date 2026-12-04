import { findHealthTerms } from '@agency-os/insight/contract';
import { err, ok, type AppError, type Result, type TenantId } from '@agency-os/kernel';
import {
  boundedLine,
  conflict,
  firstNonZero,
  INTENTS,
  invalid,
  isUuid,
  LANGUAGES,
  phraseKey,
  pickOne,
  type Actor,
  type Intent,
  type KeywordId,
  type Language,
  type ResearchProgramId,
} from './common.js';

/**
 * Where a keyword came from (ADR 0044 §3, ADR 0045 §3): the brand's own Search Console data,
 * Google Ads Keyword Planner (its collector, blocked until a Basic token exists, or a person's own
 * export approved in the Console, cited to that export's evidence), or what the chat saw on a
 * public page (cited to the evidence it recorded).
 */
export const KEYWORD_SOURCES = ['search_console', 'keyword_planner', 'chat_recorded'] as const;
export type KeywordSource = (typeof KEYWORD_SOURCES)[number];

/**
 * What the chat may claim. `keyword_planner` only cites an approved export's evidence and only
 * for a query that export holds (the API checks); the collector records it with no citation.
 */
export const RECORDABLE_SOURCES = ['search_console', 'keyword_planner', 'chat_recorded'] as const;

/**
 * A search volume is a range with its source: Planner gives ranges on most accounts. A
 * `keyword_planner` volume is never typed by the chat: it comes from the collector or is read from
 * the newest approved export when the universe is read (ADR 0045 §3).
 */
export const VOLUME_SOURCES = ['keyword_planner', 'chat_recorded'] as const;
export type VolumeSource = (typeof VOLUME_SOURCES)[number];

export const MAX_QUERY_CHARS = 150;
export const MAX_CLUSTER_CHARS = 80;
/** Keywords one research program's universe holds at most. */
export const MAX_KEYWORDS = 2_000;
export const MAX_VOLUME = 10_000_000_000;

export interface VolumeRange {
  readonly min: number;
  readonly max: number;
  readonly source: VolumeSource;
}

export interface Keyword {
  readonly id: KeywordId;
  readonly tenantId: TenantId;
  readonly programId: ResearchProgramId;
  /** Lower-cased, whitespace collapsed: the universe's key. */
  readonly query: string;
  readonly language: Language;
  readonly intent: Intent;
  readonly cluster: string;
  readonly source: KeywordSource;
  readonly volume: VolumeRange | null;
  readonly evidenceId: string | null;
  /** Demand that names a health condition: noted, never a segment or a topic to target. */
  readonly mentionsHealth: boolean;
  readonly recordedBy: Actor;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** A keyword as the chat records it: untrusted. */
export interface KeywordInput {
  readonly query: string;
  readonly language: string;
  readonly intent: string;
  readonly cluster: string;
  readonly source: string;
  readonly volume?:
    { readonly min: number; readonly max: number; readonly source: string } | null | undefined;
  readonly evidenceId?: string | null | undefined;
}

export interface KeywordContext {
  readonly id: KeywordId;
  readonly tenantId: TenantId;
  readonly programId: ResearchProgramId;
  readonly recordedBy: Actor;
  readonly now: Date;
  /** True only for the Keyword Planner collector. */
  readonly fromCollector?: boolean;
}

const entity = 'keyword';

const collectorOnly = () =>
  conflict(
    'Keyword Planner volumes come from its collector or a person’s approved export, never typed',
    { reason: 'collector_only_source' },
  );

const plannerCitation = () =>
  conflict('A Keyword Planner keyword cites the evidence of the approved export that holds it', {
    reason: 'evidence_required',
    field: 'evidenceId',
  });

const evidenceRequired = (field: string) =>
  conflict('What the chat saw on a public page is cited to the evidence it recorded', {
    reason: 'evidence_required',
    field,
  });

function volumeOf(
  input: KeywordInput,
  fromCollector: boolean,
): Result<VolumeRange | null, AppError> {
  if (input.volume === undefined || input.volume === null) return ok(null);
  const { min, max } = input.volume;
  const source = pickOne(VOLUME_SOURCES, input.volume.source);
  if (source === undefined) return err(invalid(entity, 'volume', 'unknown volume source'));
  if (source === 'keyword_planner' && !fromCollector) return err(collectorOnly());
  if (
    !Number.isInteger(min) ||
    !Number.isInteger(max) ||
    min < 0 ||
    min > max ||
    max > MAX_VOLUME
  ) {
    return err(invalid(entity, 'volume', 'a range of whole numbers, 0 ≤ min ≤ max'));
  }
  return ok({ min, max, source });
}

/**
 * Checks a keyword: a query of 1–150 characters (its key is lower-cased), Thai or English, a
 * closed intent, a cluster, a source the caller may claim, and a volume range with its source.
 * Chat-recorded queries and volumes cite insight evidence; health terms are flagged, not refused.
 */
export function prepareKeyword(
  input: KeywordInput,
  context: KeywordContext,
): Result<Keyword, AppError> {
  const fromCollector = context.fromCollector === true;
  const query = boundedLine(input.query, MAX_QUERY_CHARS);
  if (query === undefined) {
    return err(invalid(entity, 'query', `1–${String(MAX_QUERY_CHARS)} characters`));
  }
  const language = pickOne(LANGUAGES, input.language);
  if (language === undefined) return err(invalid(entity, 'language', 'th or en'));
  const intent = pickOne(INTENTS, input.intent);
  if (intent === undefined) return err(invalid(entity, 'intent', 'unknown intent'));
  const cluster = boundedLine(input.cluster, MAX_CLUSTER_CHARS);
  if (cluster === undefined) {
    return err(invalid(entity, 'cluster', `1–${String(MAX_CLUSTER_CHARS)} characters`));
  }
  const source = pickOne(KEYWORD_SOURCES, input.source);
  if (source === undefined) return err(invalid(entity, 'source', 'unknown source'));
  const volume = volumeOf(input, fromCollector);
  if (!volume.ok) return volume;
  const evidenceId = input.evidenceId?.trim().toLowerCase() ?? null;
  if (evidenceId !== null && !isUuid(evidenceId)) {
    return err(invalid(entity, 'evidenceId', 'a UUID'));
  }
  if (source === 'keyword_planner' && !fromCollector && evidenceId === null) {
    return err(plannerCitation());
  }
  if (source === 'chat_recorded' && evidenceId === null) return err(evidenceRequired('evidenceId'));
  if (volume.value?.source === 'chat_recorded' && evidenceId === null) {
    return err(evidenceRequired('volume'));
  }
  const key = phraseKey(query);
  return ok({
    id: context.id,
    tenantId: context.tenantId,
    programId: context.programId,
    query: key,
    language,
    intent,
    cluster: phraseKey(cluster),
    source,
    volume: volume.value,
    evidenceId,
    mentionsHealth: findHealthTerms({ query: key }).terms.length > 0,
    recordedBy: context.recordedBy,
    createdAt: context.now,
    updatedAt: context.now,
  });
}

/** Where the brand ranks for a query now, from its Search Console data (impression-weighted). */
export interface KeywordRanking {
  readonly position: number;
  readonly clicks: number;
  readonly impressions: number;
}

export interface RankingRow extends KeywordRanking {
  readonly query: string;
}

/** The approved Keyword Planner export a volume was read from (ADR 0045 §3). */
export interface PlannerExportRef {
  readonly exportId: string;
  readonly evidenceId: string;
  readonly label: string;
  /** Exactly what Planner showed. */
  readonly shown: string;
  readonly exportedOn: string;
  readonly periodFrom: string;
  readonly periodTo: string;
}

/** The newest approved Planner row of a query, as insight reports it. */
export interface PlannerVolumeRow extends PlannerExportRef {
  readonly query: string;
  readonly min: number;
  readonly max: number;
}

export interface KeywordView extends Keyword {
  /** Null when the brand has no Search Console impressions for it in the window. */
  readonly ranking: KeywordRanking | null;
  /** Set when the volume was read from a person's approved Planner export. */
  readonly plannerExport: PlannerExportRef | null;
}

/**
 * Replaces each keyword's volume with the newest approved Planner row of its query, when there is
 * one (matched by lower-cased query): Planner is the better source, so it wins over a range the
 * chat saw on a page. Keywords without a row keep what was recorded.
 */
export function withPlannerVolumes(
  views: readonly KeywordView[],
  rows: readonly PlannerVolumeRow[],
): KeywordView[] {
  const byQuery = new Map(rows.map((row) => [phraseKey(row.query), row]));
  return views.map((view) => {
    const row = byQuery.get(view.query);
    if (row === undefined) return view;
    const { query: _query, min, max, ...ref } = row;
    return {
      ...view,
      volume: { min, max, source: 'keyword_planner' },
      plannerExport: { ...ref },
    };
  });
}

/** Attaches the brand's ranking to each keyword (rows matched by lower-cased query). */
export function withRankings(
  keywords: readonly Keyword[],
  rows: readonly RankingRow[],
): KeywordView[] {
  const byQuery = new Map(rows.map((row) => [phraseKey(row.query), row]));
  return keywords.map((keyword) => {
    const row = byQuery.get(keyword.query);
    return {
      ...keyword,
      plannerExport: null,
      ranking:
        row === undefined
          ? null
          : {
              position: Math.round(row.position * 10) / 10,
              clicks: row.clicks,
              impressions: row.impressions,
            },
    };
  });
}

/** Clusters in order, keywords by impressions then query: how the universe reads in a table. */
export function sortUniverse(views: readonly KeywordView[]): KeywordView[] {
  return [...views].sort((a, b) =>
    firstNonZero(
      a.cluster.localeCompare(b.cluster),
      (b.ranking?.impressions ?? 0) - (a.ranking?.impressions ?? 0),
      a.query.localeCompare(b.query),
    ),
  );
}

export interface UniverseStats {
  readonly total: number;
  readonly clusters: number;
  readonly byIntent: Readonly<Record<Intent, number>>;
  readonly withVolume: number;
  /** Keywords whose volume came from a person's approved Planner export. */
  readonly withPlannerVolume: number;
  readonly ranking: number;
  readonly rankingTop10: number;
  readonly mentionsHealth: number;
}

export function universeStats(views: readonly KeywordView[]): UniverseStats {
  const byIntent = Object.fromEntries(INTENTS.map((intent) => [intent, 0])) as Record<
    Intent,
    number
  >;
  for (const view of views) byIntent[view.intent] += 1;
  return {
    total: views.length,
    clusters: new Set(views.map((view) => view.cluster)).size,
    byIntent,
    withVolume: views.filter((view) => view.volume !== null).length,
    withPlannerVolume: views.filter((view) => view.plannerExport !== null).length,
    ranking: views.filter((view) => view.ranking !== null).length,
    rankingTop10: views.filter((view) => view.ranking !== null && view.ranking.position <= 10)
      .length,
    mentionsHealth: views.filter((view) => view.mentionsHealth).length,
  };
}
