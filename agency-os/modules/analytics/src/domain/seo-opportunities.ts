/**
 * "Page two" SEO opportunities: search terms a page already ranks for just below the first page
 * of Google. Small on-page work (title, headings, internal links, a better answer) often moves
 * these onto page one, where nearly all clicks happen. Pure, so the rules are unit tested.
 */

/** Average positions that round to 11–20: Google's second page of ten results. */
export const PAGE_TWO = { from: 10.5, to: 20.5 } as const;

/**
 * Typical organic click-through rate by position on page one (desktop and mobile blended, from
 * public CTR studies). Only used to rank opportunities against each other, so the shape of the
 * curve matters more than its exact values.
 */
const EXPECTED_CTR = [0.28, 0.15, 0.11, 0.08, 0.07, 0.05, 0.04, 0.03, 0.025, 0.02] as const;

/** The position the estimate assumes a term could reach with focused work. */
export const TARGET_POSITION = 5;

/** The expected click-through rate at a page-one position (1–10); outside page one, none. */
export function expectedCtr(position: number): number {
  const rounded = Math.round(position);
  return EXPECTED_CTR[rounded - 1] ?? 0;
}

/** A search term and the page Google showed for it, summed over a period. */
export interface QueryPagePerformance {
  readonly query: string;
  readonly page: string;
  readonly clicks: number;
  readonly impressions: number;
  /** Average position, weighted by impressions. */
  readonly position: number;
}

export interface PageTwoOpportunity extends QueryPagePerformance {
  /** Clicks per impression in the period. */
  readonly ctr: number;
  /** Extra clicks the period would have brought at {@link TARGET_POSITION}. */
  readonly potentialClicks: number;
}

export interface PageTwoOptions {
  /** Fewer impressions than this is noise, not an opportunity. */
  readonly minImpressions: number;
  readonly limit: number;
}

export function isOnPageTwo(position: number): boolean {
  return position >= PAGE_TWO.from && position < PAGE_TWO.to;
}

/**
 * The page-two terms worth working on, biggest estimated gain first. Ties go to more impressions,
 * then to the term and page in alphabetical order, so the report is stable.
 */
export function pageTwoOpportunities(
  rows: readonly QueryPagePerformance[],
  options: PageTwoOptions,
): readonly PageTwoOpportunity[] {
  const targetCtr = expectedCtr(TARGET_POSITION);
  return rows
    .filter((row) => isOnPageTwo(row.position) && row.impressions >= options.minImpressions)
    .map((row) => ({
      ...row,
      ctr: row.impressions === 0 ? 0 : row.clicks / row.impressions,
      potentialClicks: Math.max(0, Math.round(row.impressions * targetCtr - row.clicks)),
    }))
    .sort(byGain)
    .slice(0, options.limit);
}

function byGain(a: PageTwoOpportunity, b: PageTwoOpportunity): number {
  if (a.potentialClicks !== b.potentialClicks) return b.potentialClicks - a.potentialClicks;
  if (a.impressions !== b.impressions) return b.impressions - a.impressions;
  const byQuery = compareText(a.query, b.query);
  return byQuery === 0 ? compareText(a.page, b.page) : byQuery;
}

function compareText(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}
