import { z } from 'zod';
import { parseLocalDate, type LocalDate } from './local-date.js';

export type Device = 'DESKTOP' | 'MOBILE' | 'TABLET';

/** One row of `analytics.search_console_daily`. */
export interface SearchConsoleFact {
  readonly date: LocalDate;
  readonly page: string;
  readonly query: string;
  /** ISO 3166-1 alpha-3, lower case, as Google reports it (`tha`; `zzz` for unknown). */
  readonly country: string;
  readonly device: Device;
  readonly clicks: number;
  readonly impressions: number;
  readonly position: number;
}

/** One row of `analytics.search_console_site_daily`: the property's own total for a day. */
export interface SearchConsoleSiteTotal {
  readonly date: LocalDate;
  readonly clicks: number;
  readonly impressions: number;
  readonly position: number;
}

export type SearchConsoleDimension = 'date' | 'page' | 'query' | 'country' | 'device';

/** The dimensions every detail request groups by, in this order (the order of `keys` in a row). */
export const SEARCH_CONSOLE_DIMENSIONS = [
  'date',
  'page',
  'query',
  'country',
  'device',
] as const satisfies readonly SearchConsoleDimension[];

/**
 * The site-totals request groups by date alone. Google leaves anonymised queries out of any row
 * grouped by query, so only this grouping matches the totals Search Console shows.
 */
export const SEARCH_CONSOLE_TOTAL_DIMENSIONS = [
  'date',
] as const satisfies readonly SearchConsoleDimension[];

/** The largest page the API returns. */
export const SEARCH_CONSOLE_ROW_LIMIT = 25_000;

const count = z.number().nonnegative().refine(Number.isInteger, 'must be a whole number');

const totalRowSchema = z.object({
  keys: z.tuple([z.string()]),
  clicks: count,
  impressions: count,
  position: z.number().min(1),
});

const rowSchema = z.object({
  keys: z.tuple([
    z.string(),
    z.string().min(1).max(2048),
    z.string().min(1).max(2048),
    z.string().regex(/^[a-z]{3}$/),
    z.enum(['DESKTOP', 'MOBILE', 'TABLET']),
  ]),
  clicks: count,
  impressions: count,
  position: z.number().min(1),
});

export const searchConsoleResponseSchema = z.object({
  rows: z.array(z.unknown()).optional(),
});

/** Why a provider row was rejected: a contract change on Google's side, never ignored silently. */
export interface RejectedRow {
  readonly index: number;
  readonly reason: string;
}

/**
 * Maps the API's rows (grouped by {@link SEARCH_CONSOLE_DIMENSIONS}) to facts. A row that does
 * not match the contract is reported, not dropped, so the sync fails loudly instead of storing a
 * partial day.
 */
export function parseSearchConsoleRows(rows: readonly unknown[]): {
  readonly facts: readonly SearchConsoleFact[];
  readonly rejected: readonly RejectedRow[];
} {
  const facts: SearchConsoleFact[] = [];
  const rejected: RejectedRow[] = [];
  rows.forEach((raw, index) => {
    const parsed = rowSchema.safeParse(raw);
    const date = parsed.success ? parseLocalDate(parsed.data.keys[0]) : undefined;
    if (!parsed.success || date === undefined) {
      rejected.push({
        index,
        reason: parsed.success
          ? 'date is not YYYY-MM-DD'
          : (parsed.error.issues[0]?.message ?? 'invalid row'),
      });
      return;
    }
    const [, page, query, country, device] = parsed.data.keys;
    if (parsed.data.clicks > parsed.data.impressions) {
      rejected.push({ index, reason: 'clicks exceed impressions' });
      return;
    }
    facts.push({
      date,
      page,
      query,
      country,
      device,
      clicks: parsed.data.clicks,
      impressions: parsed.data.impressions,
      position: parsed.data.position,
    });
  });
  return { facts, rejected };
}

/**
 * Maps the site-totals rows (grouped by {@link SEARCH_CONSOLE_TOTAL_DIMENSIONS}) to one total per
 * day. Like {@link parseSearchConsoleRows}, a row outside the contract is reported, not dropped;
 * so is a second row for the same day.
 */
export function parseSearchConsoleTotals(rows: readonly unknown[]): {
  readonly totals: readonly SearchConsoleSiteTotal[];
  readonly rejected: readonly RejectedRow[];
} {
  const totals: SearchConsoleSiteTotal[] = [];
  const rejected: RejectedRow[] = [];
  const seen = new Set<LocalDate>();
  rows.forEach((raw, index) => {
    const parsed = totalRowSchema.safeParse(raw);
    const date = parsed.success ? parseLocalDate(parsed.data.keys[0]) : undefined;
    if (!parsed.success || date === undefined) {
      rejected.push({
        index,
        reason: parsed.success
          ? 'date is not YYYY-MM-DD'
          : (parsed.error.issues[0]?.message ?? 'invalid row'),
      });
      return;
    }
    if (parsed.data.clicks > parsed.data.impressions) {
      rejected.push({ index, reason: 'clicks exceed impressions' });
      return;
    }
    if (seen.has(date)) {
      rejected.push({ index, reason: 'more than one total for the day' });
      return;
    }
    seen.add(date);
    totals.push({
      date,
      clicks: parsed.data.clicks,
      impressions: parsed.data.impressions,
      position: parsed.data.position,
    });
  });
  return { totals, rejected };
}
