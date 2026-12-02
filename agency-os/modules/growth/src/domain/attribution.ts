import { addDays, bangkokDate } from './time.js';
import { campaignCode, campaignCodeIn } from './tracking-link.js';

/**
 * Lead attribution (ADR 0040 §3), computed at read time from the warehouse:
 * - GA4 rows whose UTM campaign is an item's code (`ct-<12 hex>`, case-insensitive) give that
 *   item's sessions, key events and revenue;
 * - Meta Ads campaigns whose name contains the code as a token give its leads.
 * An item's results count the 30 days from its publication day (Bangkok). Leads = GA4 key events
 * + Meta leads. These are a separate, labelled source: numbers people typed stay as they were.
 */
export const ATTRIBUTION_DAYS = 30;

export interface ItemFacts {
  readonly id: string;
  readonly title: string;
  readonly format: string;
  readonly channel: string;
  readonly audience: string;
  readonly goal: string | null;
  readonly hookType: string | null;
  readonly trendSignalIds: readonly string[];
  readonly variantGroup: string | null;
  readonly variantLabel: string | null;
  readonly publishedAt: Date;
}

export interface CampaignDay {
  readonly date: string;
  readonly campaign: string;
  readonly sessions: number;
  readonly keyEvents: number;
  readonly revenueMinor: number;
  readonly currency: string;
}

export interface MetaDay {
  readonly date: string;
  readonly campaignName: string;
  readonly leads: number;
}

/** One day of an item's attributed results. */
export interface DayResult {
  readonly date: string;
  readonly sessions: number;
  readonly keyEvents: number;
  readonly metaLeads: number;
}

export interface Revenue {
  readonly currency: string;
  readonly minor: number;
}

export interface ItemPerformance extends ItemFacts {
  readonly publishedOn: string;
  readonly sessions: number;
  readonly keyEvents: number;
  readonly metaLeads: number;
  readonly leads: number;
  readonly revenue: readonly Revenue[];
  /** Days with results inside the attribution window, earliest first. */
  readonly days: readonly DayResult[];
}

interface Accumulator {
  sessions: number;
  keyEvents: number;
  metaLeads: number;
}

/**
 * Per item: its attributed results over the {@link ATTRIBUTION_DAYS} days from publication,
 * up to `today`. Rows that name no listed item are ignored.
 */
export function attribute(
  items: readonly ItemFacts[],
  ga4: readonly CampaignDay[],
  meta: readonly MetaDay[],
  today: string,
): ItemPerformance[] {
  const byCode = new Map(items.map((item) => [campaignCode(item.id), item]));
  const days = new Map<string, Map<string, Accumulator>>();
  const revenue = new Map<string, Map<string, number>>();
  const windowOf = (item: ItemFacts) => {
    const from = bangkokDate(item.publishedAt);
    const last = addDays(from, ATTRIBUTION_DAYS - 1);
    return { from, to: last < today ? last : today };
  };
  const day = (item: ItemFacts, date: string): Accumulator | undefined => {
    const window = windowOf(item);
    if (date < window.from || date > window.to) return undefined;
    const perItem = days.get(item.id) ?? new Map<string, Accumulator>();
    days.set(item.id, perItem);
    const existing = perItem.get(date) ?? { sessions: 0, keyEvents: 0, metaLeads: 0 };
    perItem.set(date, existing);
    return existing;
  };
  for (const row of ga4) {
    const item = byCode.get(row.campaign.trim().toLowerCase());
    if (item === undefined) continue;
    const target = day(item, row.date);
    if (target === undefined) continue;
    target.sessions += row.sessions;
    target.keyEvents += row.keyEvents;
    const perCurrency = revenue.get(item.id) ?? new Map<string, number>();
    revenue.set(item.id, perCurrency);
    perCurrency.set(row.currency, (perCurrency.get(row.currency) ?? 0) + row.revenueMinor);
  }
  for (const row of meta) {
    const code = campaignCodeIn(row.campaignName);
    const item = code === undefined ? undefined : byCode.get(code);
    if (item === undefined) continue;
    const target = day(item, row.date);
    if (target !== undefined) target.metaLeads += row.leads;
  }
  return items.map((item) => {
    const results = [...(days.get(item.id) ?? new Map<string, Accumulator>()).entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, totals]) => ({ date, ...totals }));
    const sum = (pick: (result: DayResult) => number) =>
      results.reduce((total, result) => total + pick(result), 0);
    const keyEvents = sum((result) => result.keyEvents);
    const metaLeads = sum((result) => result.metaLeads);
    return {
      ...item,
      publishedOn: windowOf(item).from,
      sessions: sum((result) => result.sessions),
      keyEvents,
      metaLeads,
      leads: keyEvents + metaLeads,
      revenue: [...(revenue.get(item.id) ?? new Map<string, number>()).entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([currency, minor]) => ({ currency, minor })),
      days: results,
    };
  });
}

/** Leads (key events + Meta leads) of an item on days from–to inclusive. */
export function leadsBetween(item: ItemPerformance, from: string, to: string): number {
  return item.days
    .filter((result) => result.date >= from && result.date <= to)
    .reduce((total, result) => total + result.keyEvents + result.metaLeads, 0);
}

/** Sessions of an item on days from–to inclusive. */
export function sessionsBetween(item: ItemPerformance, from: string, to: string): number {
  return item.days
    .filter((result) => result.date >= from && result.date <= to)
    .reduce((total, result) => total + result.sessions, 0);
}
