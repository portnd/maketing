import { firstNonZero } from './compare.js';
import { recencyWeight } from './decay.js';
import type { FatigueFlag } from './scorecard.js';
import { ageInDays } from './time.js';

/**
 * Winning examples by retrieval (ADR 0041 §2, ADR 0043). The brand's published items closest in
 * topic to a brief are re-ranked by what they brought, recent results counting more:
 *
 *   score = 0.5 · similarity + 0.4 · leadScore + 0.1 · fit
 *
 * - similarity: cosine similarity of the item to the brief's topic, clamped to [0, 1];
 * - leadScore: ln(1 + d) / ln(1 + dMax), where d = attributed leads × 0.5^(age / half-life) and
 *   dMax is the largest d among the candidates (0 when none brought a lead). The log keeps one
 *   viral post from drowning every other signal;
 * - fit: the share of the brief's optional facets (format, channel, audience, goal) the item
 *   matches; 0 when the brief names none.
 *
 * Only the {@link EXAMPLE_RULE.candidates} nearest items are considered, so a high-lead post on
 * another topic never appears. Below {@link EXAMPLE_RULE.minAttributedItems} items with
 * attributed results the lead term is dropped and the answer says "not enough data yet".
 */
export const EXAMPLE_RULE = {
  candidates: 20,
  minResults: 3,
  maxResults: 5,
  defaultResults: 5,
  similarityWeight: 0.5,
  leadWeight: 0.4,
  fitWeight: 0.1,
  minAttributedItems: 10,
  /** Attributed results older than this are not read (weight under 0.3% at the default). */
  lookbackDays: 364,
  maxTopicChars: 500,
} as const;

export const BRIEF_FACETS = ['format', 'channel', 'audience', 'goal'] as const;
export type BriefFacet = (typeof BRIEF_FACETS)[number];
export type BriefFacets = Partial<Record<BriefFacet, string>>;

export interface ExampleCandidate {
  readonly id: string;
  readonly similarity: number;
  readonly publishedAt: Date;
  readonly leads: number;
  readonly format: string;
  readonly channel: string;
  readonly audience: string;
  readonly goal: string | null;
}

export interface ScoredExample {
  readonly decayedLeads: number;
  readonly leadScore: number;
  readonly fit: number;
  readonly score: number;
}

const round4 = (value: number) => Math.round(value * 10_000) / 10_000;

/** The share of the brief's facets the item matches. */
export function facetFit(item: ExampleCandidate, facets: BriefFacets): number {
  const given = BRIEF_FACETS.filter((facet) => facets[facet] !== undefined);
  if (given.length === 0) return 0;
  return given.filter((facet) => item[facet] === facets[facet]).length / given.length;
}

/**
 * Candidates ranked best first, each with its score parts. `useLeads` false ranks by topic and
 * fit only (not enough attributed data to name winners).
 */
export function rankExamples<T extends ExampleCandidate>(
  candidates: readonly T[],
  options: {
    readonly facets: BriefFacets;
    readonly now: Date;
    readonly halfLifeWeeks: number;
    readonly useLeads: boolean;
  },
): (T & ScoredExample)[] {
  const decayed = candidates.map(
    (item) =>
      item.leads * recencyWeight(ageInDays(item.publishedAt, options.now), options.halfLifeWeeks),
  );
  const top = Math.max(0, ...decayed);
  return candidates
    .map((item, index) => {
      const d = decayed[index] ?? 0;
      const leadScore = options.useLeads && top > 0 ? Math.log1p(d) / Math.log1p(top) : 0;
      const fit = facetFit(item, options.facets);
      const similarity = Math.min(1, Math.max(0, item.similarity));
      const score =
        EXAMPLE_RULE.similarityWeight * similarity +
        EXAMPLE_RULE.leadWeight * leadScore +
        EXAMPLE_RULE.fitWeight * fit;
      return {
        ...item,
        decayedLeads: round4(d),
        leadScore: round4(leadScore),
        fit: round4(fit),
        score: round4(score),
      };
    })
    .sort((a, b) =>
      firstNonZero(
        b.score - a.score,
        b.publishedAt.getTime() - a.publishedAt.getTime(),
        a.id.localeCompare(b.id),
      ),
    );
}

export interface StaleMarks {
  readonly fatigued: readonly {
    readonly dimension: FatigueFlag['dimension'];
    readonly value: string;
  }[];
  readonly fadedTrendIds: readonly string[];
}

/**
 * Why an item would teach what stopped working (ADR 0041 §5): its hook type, format or topic is
 * fatigued, or it builds on a trend that has faded. Such items are shown only as declared
 * comeback examples.
 */
export function staleMarks(
  item: {
    readonly hookType: string | null;
    readonly format: string;
    readonly trendSignalIds: readonly string[];
  },
  context: {
    readonly fatigued: readonly FatigueFlag[];
    readonly fadedSignalIds: ReadonlySet<string>;
    readonly topicOf: (signalId: string) => string | null;
  },
): StaleMarks {
  const first = item.trendSignalIds[0];
  const values: Record<FatigueFlag['dimension'], string | null> = {
    hookType: item.hookType,
    format: item.format,
    topic: first === undefined ? null : context.topicOf(first),
  };
  return {
    fatigued: context.fatigued
      .filter((flag) => values[flag.dimension] === flag.value)
      .map((flag) => ({ dimension: flag.dimension, value: flag.value })),
    fadedTrendIds: item.trendSignalIds.filter((id) => context.fadedSignalIds.has(id)),
  };
}

export const isStale = (marks: StaleMarks): boolean =>
  marks.fatigued.length > 0 || marks.fadedTrendIds.length > 0;
