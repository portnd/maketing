import { normalizeForMatching } from '@agency-os/content/contract';
import { firstNonZero } from './common.js';
import { findHealthTerms } from './health-guard.js';

/**
 * The owned-audience read model (ADR 0035 §2): deterministic summaries of data Agency OS already
 * holds, for the chat to cite as first-party evidence. Pure functions over aggregates.
 */

export const MIN_OWNED_DAYS = 7;
export const MAX_OWNED_DAYS = 180;
export const DEFAULT_OWNED_DAYS = 90;
export const TOP_QUERIES = 30;
export const TOP_TOKENS = 20;
export const TOP_ROWS = 20;
/** Booking groups smaller than this are merged into "other", so no cell points at a household. */
export const MIN_GROUP_SIZE = 3;

/**
 * Search intents found by literal terms (Thai matches anywhere, English as whole words after the
 * same normalisation as the guardrail check). A query can sit in more than one intent. `local`
 * holds the generic near-me words; the brand's own service areas are added per brand (ADR 0049).
 */
export const SEARCH_INTENTS = {
  price: ['ราคา', 'เท่าไหร่', 'เท่าไร', 'โปรโมชั่น', 'price', 'cost', 'promotion'],
  local: ['ใกล้ฉัน', 'ใกล้', 'แถว', 'ที่ไหน', 'near me', 'nearby', 'where'],
  reviews: ['รีวิว', 'ดีไหม', 'ดีมั้ย', 'pantip', 'review', 'best'],
  learn: ['คืออะไร', 'วิธี', 'ประโยชน์', 'ทำยังไง', 'what is', 'how to', 'benefit'],
  corporate: [
    'องค์กร',
    'บริษัท',
    'พนักงาน',
    'ทีม',
    'corporate',
    'company',
    'team building',
    'workshop',
    'employee',
  ],
} as const;
export type SearchIntent = keyof typeof SEARCH_INTENTS;
export const SEARCH_INTENT_NAMES = [
  'price',
  'local',
  'reviews',
  'learn',
  'corporate',
] as const satisfies readonly SearchIntent[];

/** Words that say nothing about a theme on their own. */
const STOP_TOKENS = new Set([
  'the',
  'a',
  'an',
  'of',
  'in',
  'for',
  'and',
  'to',
  'at',
  'on',
  'ที่',
  'และ',
]);

export interface QueryRow {
  readonly query: string;
  readonly impressions: number;
  readonly clicks: number;
}

export interface QueryView extends QueryRow {
  /** Names a listed health condition: cite it as demand, never build a segment on it. */
  readonly mentionsHealthCondition: boolean;
}

export interface ThemeRow {
  readonly theme: string;
  readonly queries: number;
  readonly impressions: number;
  readonly clicks: number;
}

export interface QuerySummary {
  readonly totalQueries: number;
  readonly droppedForPersonalData: number;
  readonly topQueries: readonly QueryView[];
  readonly intents: readonly ThemeRow[];
  readonly tokens: readonly ThemeRow[];
}

function wordsOf(text: string): string[] {
  return text.split(/[^\p{L}\p{M}\p{N}]+/u).filter((word) => word.length > 0);
}

/** True when the normalised query holds the term: Thai anywhere, Latin as whole words. */
export function queryHasTerm(query: string, term: string): boolean {
  const haystack = normalizeForMatching(query).text;
  const needle = normalizeForMatching(term).text;
  if (needle === '') return false;
  if (/[฀-๿]/u.exec(needle) !== null) return haystack.includes(needle);
  const words = wordsOf(haystack);
  const parts = wordsOf(needle);
  return words.some((_, start) => parts.every((part, offset) => words[start + offset] === part));
}

function addTo(map: Map<string, ThemeRow>, theme: string, row: QueryRow): void {
  const current = map.get(theme) ?? { theme, queries: 0, impressions: 0, clicks: 0 };
  map.set(theme, {
    theme,
    queries: current.queries + 1,
    impressions: current.impressions + row.impressions,
    clicks: current.clicks + row.clicks,
  });
}

const byImpressions = (a: ThemeRow, b: ThemeRow) =>
  firstNonZero(b.impressions - a.impressions, b.clicks - a.clicks, a.theme.localeCompare(b.theme));

/** The terms of an intent for a brand: `local` adds the brand's approved service areas. */
export function intentTerms(intent: SearchIntent, serviceAreas: readonly string[]): string[] {
  const terms: readonly string[] = SEARCH_INTENTS[intent];
  return intent === 'local' ? [...terms, ...serviceAreas] : [...terms];
}

/**
 * Top queries, intent buckets and the most frequent whitespace tokens of a brand's Search Console
 * queries. Queries holding personal identifiers are dropped (counted, never shown). A query names
 * a local intent when it holds a near-me word or one of the brand's service areas.
 */
export function summariseQueries(
  rows: readonly QueryRow[],
  containsPersonalData: (text: string) => boolean,
  serviceAreas: readonly string[] = [],
): QuerySummary {
  const termsByIntent = SEARCH_INTENT_NAMES.map(
    (intent) => [intent, intentTerms(intent, serviceAreas)] as const,
  );
  const kept = rows.filter((row) => !containsPersonalData(row.query));
  const sorted = [...kept].sort((a, b) =>
    firstNonZero(
      b.impressions - a.impressions,
      b.clicks - a.clicks,
      a.query.localeCompare(b.query),
    ),
  );
  const intents = new Map<string, ThemeRow>();
  const tokens = new Map<string, ThemeRow>();
  for (const row of sorted) {
    for (const [intent, terms] of termsByIntent) {
      if (terms.some((term) => queryHasTerm(row.query, term))) addTo(intents, intent, row);
    }
    const seen = new Set(
      row.query
        .toLowerCase()
        .split(/\s+/u)
        .filter((token) => Array.from(token).length >= 2 && !STOP_TOKENS.has(token)),
    );
    for (const token of seen) addTo(tokens, token, row);
  }
  return {
    totalQueries: rows.length,
    droppedForPersonalData: rows.length - kept.length,
    topQueries: sorted.slice(0, TOP_QUERIES).map((row) => ({
      ...row,
      mentionsHealthCondition: findHealthTerms({ query: row.query }).terms.length > 0,
    })),
    intents: [...intents.values()].sort(byImpressions),
    // A token in a single query is that query, not a theme.
    tokens: [...tokens.values()]
      .filter((row) => row.queries >= 2)
      .sort(byImpressions)
      .slice(0, TOP_TOKENS),
  };
}

export interface CountRow {
  readonly label: string;
  readonly count: number;
}

/** Groups below {@link MIN_GROUP_SIZE} merged into one "other" row; largest first. */
export function mergeSmallGroups(rows: readonly CountRow[], otherLabel: string): CountRow[] {
  const large = rows.filter((row) => row.count >= MIN_GROUP_SIZE);
  const small = rows.filter((row) => row.count > 0 && row.count < MIN_GROUP_SIZE);
  const sorted = [...large].sort((a, b) =>
    firstNonZero(b.count - a.count, a.label.localeCompare(b.label)),
  );
  const other = small.reduce((sum, row) => sum + row.count, 0);
  return other > 0 ? [...sorted, { label: otherLabel, count: other }] : sorted;
}

export interface RepeatRate {
  readonly identifiedCustomers: number;
  readonly repeatCustomers: number;
  /** Repeat customers over identified ones, or null below {@link MIN_GROUP_SIZE} customers. */
  readonly rate: number | null;
}

/** Customers with two or more bookings among identified customers (ids counted, never shown). */
export function repeatRate(customerIds: readonly (string | null)[]): RepeatRate {
  const counts = new Map<string, number>();
  for (const id of customerIds) {
    if (id !== null) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const identified = counts.size;
  const repeat = [...counts.values()].filter((count) => count >= 2).length;
  return {
    identifiedCustomers: identified,
    repeatCustomers: repeat,
    rate: identified >= MIN_GROUP_SIZE ? repeat / identified : null,
  };
}
