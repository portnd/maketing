import { LEAD_CONVERSIONS, type LeadConversion } from '@agency-os/onboarding/contract';
import { citedUrl, MAX_URL_LENGTH } from './trend-signal.js';

/**
 * UTM tracking links (ADR 0040 §3). Every content item gets a link to a landing page the brand
 * configured, tagged so GA4 attributes the visit back to it:
 * `utm_source=<channel>&utm_medium=social&utm_campaign=ct-<12 hex>&utm_content=<variant>`.
 * - The landing page is only ever a URL the brand set (https, no credentials): links are built,
 *   never redirected, so there is no open redirect.
 * - Items for the brand's own website get no link: UTM tags on internal links would overwrite
 *   the visitor's real source.
 */

export const CAMPAIGN_PREFIX = 'ct-';
/** Hex characters of the item id in the campaign code (the random tail of a UUIDv7). */
export const CAMPAIGN_CODE_HEX = 12;
export const UTM_MEDIUM = 'social';

/** A landing page per lead conversion (ADR 0049); `awareness` uses the default page. */
export const LANDING_GOALS = LEAD_CONVERSIONS;
export type LandingGoal = LeadConversion;

/** Every landing page key: the default, then one per lead conversion. */
export const LANDING_PAGE_KEYS = ['default', ...LANDING_GOALS] as const;
export type LandingPageKey = (typeof LANDING_PAGE_KEYS)[number];

export type LandingPages = Readonly<Record<LandingPageKey, string | null>>;

export const NO_LANDING_PAGES: LandingPages = {
  default: null,
  line_add: null,
  booking_request: null,
  quote_request: null,
  b2b_quote: null,
  phone_call: null,
  form_lead: null,
  purchase: null,
};

/** `ct-` and the last 12 hex characters of the item id: short, and random in a UUIDv7. */
export function campaignCode(itemId: string): string {
  return `${CAMPAIGN_PREFIX}${itemId.replaceAll('-', '').toLowerCase().slice(-CAMPAIGN_CODE_HEX)}`;
}

const isHex = (char: string) => (char >= '0' && char <= '9') || (char >= 'a' && char <= 'f');
const isWordChar = (char: string | undefined) =>
  char !== undefined && (isHex(char) || (char >= 'g' && char <= 'z') || char === '_');

/**
 * The first campaign code inside a campaign name (Meta campaigns name the item, e.g.
 * "Boost ct-0123456789ab"), case-insensitive, as a whole token. A single left-to-right scan.
 */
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

/**
 * A landing page as the brand sets it: https, no credentials, fragment and any utm_ parameters
 * dropped (the link sets its own). Undefined when it is not one.
 */
export function landingUrl(value: string): string | undefined {
  const cited = citedUrl(value);
  if (cited === undefined) return undefined;
  const url = new URL(cited);
  for (const key of [...url.searchParams.keys()]) {
    if (key.toLowerCase().startsWith('utm_')) url.searchParams.delete(key);
  }
  return url.href.length > MAX_URL_LENGTH ? undefined : url.href;
}

export interface LinkedItem {
  readonly id: string;
  readonly channel: string;
  readonly goal: string | null;
  readonly variantLabel: string | null;
}

/**
 * The item's tracking link, or null (website items, or no landing page configured): the page of
 * the item's goal, else the default page (always for `awareness` and items without a goal).
 */
export function trackingLink(item: LinkedItem, pages: LandingPages): string | null {
  if (item.channel === 'website') return null;
  const goalPage = LANDING_GOALS.find((goal) => goal === item.goal);
  const base = (goalPage === undefined ? null : pages[goalPage]) ?? pages.default;
  if (base === null) return null;
  const url = new URL(base);
  url.searchParams.set('utm_source', item.channel);
  url.searchParams.set('utm_medium', UTM_MEDIUM);
  url.searchParams.set('utm_campaign', campaignCode(item.id));
  if (item.variantLabel !== null) url.searchParams.set('utm_content', item.variantLabel);
  return url.href;
}
