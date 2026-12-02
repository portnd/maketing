import { attribute, type ItemPerformance } from '../domain/attribution.js';
import type { ScopedFacts } from '../domain/lesson.js';
import type { RoundFacts } from '../domain/scorecard.js';
import { addDays, bangkokMidnight } from '../domain/time.js';
import type { BrandRef, ContentFacts, OwnedData } from './ports.js';

/** Published items one read takes at most (a year of daily posts on every channel). */
export const MAX_PERFORMANCE_ITEMS = 3_000;
/** Review rounds one read takes at most. */
export const MAX_ROUNDS = 6_000;
/** Warehouse rows (campaign × day) one read takes at most. */
export const MAX_CAMPAIGN_DAYS = 100_000;

export interface Performance {
  readonly items: readonly ItemPerformance[];
  readonly rounds: readonly (RoundFacts & ScopedFacts)[];
}

/**
 * Items published in the `lookbackDays` days up to `today` with their attributed results (read at
 * once from content and analytics, matched in the domain), and the review rounds of that span.
 */
export async function loadPerformance(
  deps: { readonly content: ContentFacts; readonly owned: OwnedData },
  ref: BrandRef,
  today: string,
  lookbackDays: number,
): Promise<Performance> {
  const from = addDays(today, -lookbackDays);
  const window = { start: bangkokMidnight(from), end: bangkokMidnight(addDays(today, 1)) };
  const range = { from, to: today };
  const [items, ga4, meta, rounds] = await Promise.all([
    deps.content.publishedItems(ref, window, MAX_PERFORMANCE_ITEMS),
    deps.owned.contentCampaignDays(ref, range, MAX_CAMPAIGN_DAYS),
    deps.owned.metaCampaignDays(ref, range, MAX_CAMPAIGN_DAYS),
    deps.content.reviewRounds(ref, window, MAX_ROUNDS),
  ]);
  return { items: attribute(items, ga4, meta, today), rounds };
}
