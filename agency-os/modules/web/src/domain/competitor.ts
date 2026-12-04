import { residualPersonalMarker } from '@agency-os/insight/contract';
import { err, ok, type AppError, type Result, type TenantId } from '@agency-os/kernel';
import {
  boundedLine,
  cleanLine,
  conflict,
  firstNonZero,
  httpsUrl,
  invalid,
  isOnHost,
  isUuid,
  phraseKey,
  siteHost,
  type Actor,
  type CompetitorGapId,
  type CompetitorId,
  type ResearchProgramId,
} from './common.js';
import type { KeywordView } from './keyword.js';

export const MAX_COMPETITOR_NAME_CHARS = 120;
export const MAX_COMPETITORS = 30;
export const MAX_TOPIC_CHARS = 200;
export const MAX_GAP_NOTE_CHARS = 300;
/** Gap rows one research program holds at most. */
export const MAX_GAPS = 500;
export const MAX_GAP_CLUSTER_CHARS = 80;

/** A competitor: a business name and its public site (public business information). */
export interface Competitor {
  readonly id: CompetitorId;
  readonly tenantId: TenantId;
  readonly programId: ResearchProgramId;
  readonly name: string;
  /** The site's origin, e.g. `https://rival.example/`. */
  readonly siteUrl: string;
  /** Without `www.`; one competitor per host per research program. */
  readonly host: string;
  readonly evidenceId: string | null;
  readonly recordedBy: Actor;
  readonly createdAt: Date;
}

export interface CompetitorInput {
  readonly name: string;
  readonly siteUrl: string;
  readonly evidenceId?: string | null | undefined;
}

/** A topic a competitor's public page covers, read by the chat one page at a time (D13). */
export interface CompetitorGap {
  readonly id: CompetitorGapId;
  readonly tenantId: TenantId;
  readonly programId: ResearchProgramId;
  readonly competitorId: CompetitorId;
  readonly topic: string;
  /** The keyword cluster it belongs to, when there is one: the gap view compares by it. */
  readonly cluster: string | null;
  readonly pageUrl: string;
  readonly evidenceId: string;
  readonly note: string | null;
  readonly recordedBy: Actor;
  readonly createdAt: Date;
}

export interface GapInput {
  readonly topic: string;
  readonly cluster?: string | null | undefined;
  readonly pageUrl: string;
  readonly evidenceId: string;
  readonly note?: string | null | undefined;
}

interface Context<I> {
  readonly id: I;
  readonly tenantId: TenantId;
  readonly programId: ResearchProgramId;
  readonly recordedBy: Actor;
  readonly now: Date;
}

function optionalEvidence(value: string | null | undefined, entity: string) {
  const id = value?.trim().toLowerCase() ?? null;
  return id === null || isUuid(id) ? ok(id) : err(invalid(entity, 'evidenceId', 'a UUID'));
}

/** Checks a competitor: a name and its https site, kept as the site's origin. */
export function prepareCompetitor(
  input: CompetitorInput,
  context: Context<CompetitorId>,
): Result<Competitor, AppError> {
  const entity = 'competitor';
  const name = boundedLine(input.name, MAX_COMPETITOR_NAME_CHARS);
  if (name === undefined) {
    return err(invalid(entity, 'name', `1–${String(MAX_COMPETITOR_NAME_CHARS)} characters`));
  }
  const url = httpsUrl(input.siteUrl);
  if (url === undefined) return err(invalid(entity, 'siteUrl', 'an https URL'));
  const evidenceId = optionalEvidence(input.evidenceId, entity);
  if (!evidenceId.ok) return evidenceId;
  return ok({
    id: context.id,
    tenantId: context.tenantId,
    programId: context.programId,
    name,
    siteUrl: `${new URL(url).origin}/`,
    host: siteHost(url),
    evidenceId: evidenceId.value,
    recordedBy: context.recordedBy,
    createdAt: context.now,
  });
}

/**
 * Checks a gap row: a topic, an optional cluster, the competitor's own public page (on its site)
 * and the insight evidence the chat recorded from it. A note never points at a person.
 */
export function prepareGap(
  input: GapInput,
  competitor: Competitor,
  context: Context<CompetitorGapId>,
): Result<CompetitorGap, AppError> {
  const entity = 'competitor gap';
  const topic = boundedLine(input.topic, MAX_TOPIC_CHARS);
  if (topic === undefined) {
    return err(invalid(entity, 'topic', `1–${String(MAX_TOPIC_CHARS)} characters`));
  }
  let cluster: string | null = null;
  if (input.cluster !== undefined && input.cluster !== null && cleanLine(input.cluster) !== '') {
    const line = boundedLine(input.cluster, MAX_GAP_CLUSTER_CHARS);
    if (line === undefined) {
      return err(invalid(entity, 'cluster', `1–${String(MAX_GAP_CLUSTER_CHARS)} characters`));
    }
    cluster = phraseKey(line);
  }
  const pageUrl = httpsUrl(input.pageUrl);
  if (pageUrl === undefined) return err(invalid(entity, 'pageUrl', 'an https URL'));
  if (!isOnHost(pageUrl, competitor.host)) {
    return err(
      conflict('The page must be on the competitor’s own site', {
        reason: 'page_not_on_competitor_site',
        host: competitor.host,
      }),
    );
  }
  const evidenceId = input.evidenceId.trim().toLowerCase();
  if (!isUuid(evidenceId)) return err(invalid(entity, 'evidenceId', 'a UUID'));
  let note: string | null = null;
  if (input.note !== undefined && input.note !== null && cleanLine(input.note) !== '') {
    const line = boundedLine(input.note, MAX_GAP_NOTE_CHARS);
    if (line === undefined) {
      return err(invalid(entity, 'note', `1–${String(MAX_GAP_NOTE_CHARS)} characters`));
    }
    const marker = residualPersonalMarker(line);
    if (marker !== undefined) {
      return err(
        conflict('A gap note must not point at a person', {
          reason: 'personal_data_in_note',
          marker,
        }),
      );
    }
    note = line;
  }
  return ok({
    id: context.id,
    tenantId: context.tenantId,
    programId: context.programId,
    competitorId: competitor.id,
    topic,
    cluster,
    pageUrl,
    evidenceId,
    note,
    recordedBy: context.recordedBy,
    createdAt: context.now,
  });
}

/**
 * How well the brand covers a topic, from its keyword universe and Search Console positions:
 * no keyword in the cluster (`absent`), keywords but no impressions (`unranked`), or the best
 * position on page one, page two, or beyond.
 */
export const COVERAGE = ['absent', 'unranked', 'beyond', 'page_two', 'top_10'] as const;
export type Coverage = (typeof COVERAGE)[number];

export interface GapRow {
  /** The cluster, or the topic's key when the row names no cluster. */
  readonly key: string;
  readonly topic: string;
  readonly cluster: string | null;
  readonly competitors: readonly { readonly id: string; readonly name: string }[];
  readonly pages: number;
  readonly coverage: Coverage;
  readonly bestPosition: number | null;
  readonly brandKeywords: number;
  /** The brand is not on page one for a topic a competitor covers. */
  readonly isGap: boolean;
}

export function coverageOf(keywords: readonly KeywordView[]): {
  readonly coverage: Coverage;
  readonly bestPosition: number | null;
} {
  if (keywords.length === 0) return { coverage: 'absent', bestPosition: null };
  const positions = keywords.flatMap((keyword) =>
    keyword.ranking === null ? [] : [keyword.ranking.position],
  );
  if (positions.length === 0) return { coverage: 'unranked', bestPosition: null };
  const best = Math.min(...positions);
  return {
    coverage: best <= 10 ? 'top_10' : best <= 20 ? 'page_two' : 'beyond',
    bestPosition: best,
  };
}

/**
 * The deterministic gap table (ACTION_PLAN §8.15.4 step 4): competitor topics grouped by cluster
 * (or topic), each against the brand's keywords in that cluster. Gaps first, then the topics most
 * competitors cover.
 */
export function gapView(
  gaps: readonly CompetitorGap[],
  competitors: readonly Competitor[],
  keywords: readonly KeywordView[],
): GapRow[] {
  const names = new Map(competitors.map((competitor) => [competitor.id, competitor.name]));
  const groups = new Map<string, CompetitorGap[]>();
  for (const gap of gaps) {
    const key = gap.cluster ?? phraseKey(gap.topic);
    groups.set(key, [...(groups.get(key) ?? []), gap]);
  }
  const rows: GapRow[] = [];
  for (const [key, rowsOfKey] of groups) {
    const [first] = rowsOfKey;
    /* v8 ignore next -- a group is created with its first row */
    if (first === undefined) continue;
    const competitorIds = [...new Set(rowsOfKey.map((gap) => gap.competitorId))];
    const own = keywords.filter((keyword) => keyword.cluster === key);
    const { coverage, bestPosition } = coverageOf(own);
    rows.push({
      key,
      topic: first.topic,
      cluster: first.cluster,
      competitors: competitorIds.map((id) => ({ id, name: names.get(id) ?? '' })),
      pages: new Set(rowsOfKey.map((gap) => gap.pageUrl)).size,
      coverage,
      bestPosition,
      brandKeywords: own.length,
      isGap: coverage !== 'top_10',
    });
  }
  return rows.sort((a, b) =>
    firstNonZero(
      Number(b.isGap) - Number(a.isGap),
      b.competitors.length - a.competitors.length,
      a.key.localeCompare(b.key),
    ),
  );
}
