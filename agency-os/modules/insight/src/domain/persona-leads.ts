import { addDays, bangkokDate } from './common.js';

/**
 * Leads per persona (ADR 0035 §6), with the attribution rule of ADR 0040 §3:
 * - GA4 rows whose UTM campaign is an item's code (`ct-<12 hex>`, case-insensitive) give that
 *   item's sessions and key events;
 * - Meta campaigns whose name holds the code as a whole token give its leads;
 * - an item's results count the 30 days from its publication day (Bangkok).
 * Leads = key events + Meta leads. The growth module owns the rule; this copy is pinned to it by
 * a parity test, so the two cannot drift apart silently.
 */
export const CAMPAIGN_PREFIX = 'ct-';
export const CAMPAIGN_CODE_HEX = 12;
export const ATTRIBUTION_DAYS = 30;
/** Reading leads over more than half a year is a report, not a check; it stays bounded. */
export const MIN_LEAD_DAYS = 7;
export const MAX_LEAD_DAYS = 180;
export const DEFAULT_LEAD_DAYS = 90;

/** `ct-` and the last 12 hex characters of the item id (ADR 0040 §3). */
export function campaignCode(itemId: string): string {
  return `${CAMPAIGN_PREFIX}${itemId.replaceAll('-', '').toLowerCase().slice(-CAMPAIGN_CODE_HEX)}`;
}

const isHex = (char: string) => (char >= '0' && char <= '9') || (char >= 'a' && char <= 'f');
const isWordChar = (char: string | undefined) =>
  char !== undefined &&
  ((char >= '0' && char <= '9') || (char >= 'a' && char <= 'z') || char === '_');

/** The first campaign code inside a campaign name, as a whole token (one left-to-right scan). */
export function campaignCodeIn(name: string): string | undefined {
  const text = name.toLowerCase();
  let at = text.indexOf(CAMPAIGN_PREFIX);
  while (at !== -1) {
    const start = at + CAMPAIGN_PREFIX.length;
    const code = text.slice(start, start + CAMPAIGN_CODE_HEX);
    if (
      !isWordChar(text[at - 1]) &&
      code.length === CAMPAIGN_CODE_HEX &&
      Array.from(code).every(isHex) &&
      !isWordChar(text[start + CAMPAIGN_CODE_HEX])
    ) {
      return `${CAMPAIGN_PREFIX}${code}`;
    }
    at = text.indexOf(CAMPAIGN_PREFIX, at + 1);
  }
  return undefined;
}

export interface PersonaItem {
  readonly itemId: string;
  readonly personaId: string;
  readonly publishedAt: Date;
}

export interface CampaignDay {
  readonly date: string;
  readonly campaign: string;
  readonly sessions: number;
  readonly keyEvents: number;
}

export interface MetaDay {
  readonly date: string;
  readonly campaignName: string;
  readonly leads: number;
}

export interface PersonaLeadTotals {
  readonly personaId: string;
  readonly items: number;
  readonly sessions: number;
  readonly keyEvents: number;
  readonly metaLeads: number;
  readonly leads: number;
}

interface Totals {
  items: number;
  sessions: number;
  keyEvents: number;
  metaLeads: number;
}

/**
 * Totals per persona for the items given, each item counting its 30-day window up to `today`.
 * Rows that name no listed item, or fall outside its window, are ignored. Personas come out in the
 * order their first item appears.
 */
export function leadsByPersona(
  items: readonly PersonaItem[],
  ga4: readonly CampaignDay[],
  meta: readonly MetaDay[],
  today: string,
): PersonaLeadTotals[] {
  const byCode = new Map(items.map((item) => [campaignCode(item.itemId), item]));
  const totals = new Map<string, Totals>();
  for (const item of items) {
    const current = totals.get(item.personaId) ?? {
      items: 0,
      sessions: 0,
      keyEvents: 0,
      metaLeads: 0,
    };
    current.items += 1;
    totals.set(item.personaId, current);
  }
  const inWindow = (item: PersonaItem, date: string) => {
    const from = bangkokDate(item.publishedAt);
    const last = addDays(from, ATTRIBUTION_DAYS - 1);
    return date >= from && date <= (last < today ? last : today);
  };
  const target = (item: PersonaItem | undefined, date: string): Totals | undefined =>
    item !== undefined && inWindow(item, date) ? totals.get(item.personaId) : undefined;
  for (const row of ga4) {
    const found = target(byCode.get(row.campaign.trim().toLowerCase()), row.date);
    if (found === undefined) continue;
    found.sessions += row.sessions;
    found.keyEvents += row.keyEvents;
  }
  for (const row of meta) {
    const code = campaignCodeIn(row.campaignName);
    const found = target(code === undefined ? undefined : byCode.get(code), row.date);
    if (found !== undefined) found.metaLeads += row.leads;
  }
  return [...totals.entries()].map(([personaId, sum]) => ({
    personaId,
    ...sum,
    leads: sum.keyEvents + sum.metaLeads,
  }));
}
