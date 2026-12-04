import { AppError, type Id } from '@agency-os/kernel';

export type BrandId = Id<'BrandId'>;
export type LaunchProjectId = Id<'LaunchProjectId'>;
export type ResearchProgramId = Id<'ResearchProgramId'>;
export type KeywordId = Id<'KeywordId'>;
export type CompetitorId = Id<'CompetitorId'>;
export type CompetitorGapId = Id<'CompetitorGapId'>;
export type OpportunityId = Id<'OpportunityId'>;
export type GeoQuestionId = Id<'GeoQuestionId'>;
export type GeoObservationId = Id<'GeoObservationId'>;
export type PerformanceRunId = Id<'PerformanceRunId'>;

export interface Actor {
  readonly type: 'user' | 'agent' | 'system';
  readonly id: string;
}

/** Who a launch speaks to: consumers at home, or organisations (ACTION_PLAN §3.1, D14). */
export const AUDIENCES = ['b2c', 'b2b'] as const;
export type Audience = (typeof AUDIENCES)[number];

export const LANGUAGES = ['th', 'en'] as const;
export type Language = (typeof LANGUAGES)[number];

/** Search intent (ACTION_PLAN §8.15.4 step 2): learn, compare, buy or book, find a place, a name. */
export const INTENTS = [
  'informational',
  'commercial',
  'transactional',
  'navigational',
  'local',
] as const;
export type Intent = (typeof INTENTS)[number];

export const MAX_URL_LENGTH = 2_048;
export const DAY_MS = 24 * 60 * 60 * 1000;
const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const WHITESPACE = /\s+/gu;
/** Controls and zero-width characters never carry meaning in a line of text. */
const INVISIBLE = /[\p{Cc}\u200B-\u200D\u2060\uFEFF]/gu;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function invalid(entity: string, field: string, message: string): AppError {
  return new AppError('VALIDATION_FAILED', `Invalid ${entity}: ${message}`, {
    details: { field },
  });
}

export function conflict(message: string, details: Record<string, unknown>): AppError {
  return new AppError('CONFLICT', message, { details });
}

export function notFound(what: string): AppError {
  return new AppError('NOT_FOUND', `${what} not found`);
}

/** Characters as PostgreSQL counts them (code points, not UTF-16 units). */
export const charLength = (value: string): number => Array.from(value).length;

/** One line: NFC, whitespace runs become one space, invisible characters removed, trimmed. */
export function cleanLine(value: string): string {
  return value.normalize('NFC').replaceAll(WHITESPACE, ' ').replaceAll(INVISIBLE, '').trim();
}

/** A cleaned line of 1–max characters, or undefined. */
export function boundedLine(value: string, max: number): string | undefined {
  const line = cleanLine(value);
  return line === '' || charLength(line) > max ? undefined : line;
}

/** The comparison key of a phrase: cleaned and lower-cased (Thai has no case). */
export const phraseKey = (value: string): string => cleanLine(value).toLowerCase();

/** Picks `value` from a closed list, or undefined when it is not on it. */
export function pickOne<T extends string>(values: readonly T[], value: string): T | undefined {
  return values.find((candidate) => candidate === value);
}

export const isUuid = (value: string): boolean => UUID.exec(value) !== null;

/** Canonical lower-case UUIDs, each once, in first-seen order; undefined when one is not a UUID. */
export function uuidList(values: readonly string[]): string[] | undefined {
  const ids: string[] = [];
  for (const value of values) {
    const id = value.trim().toLowerCase();
    if (!isUuid(id)) return undefined;
    if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}

/** The first non-zero comparison, for sort orders with tie-breakers. */
export function firstNonZero(...differences: readonly number[]): number {
  return differences.find((difference) => difference !== 0) ?? 0;
}

/** The Bangkok calendar date of an instant. */
export function bangkokDate(instant: Date): string {
  return new Date(instant.getTime() + BANGKOK_OFFSET_MS).toISOString().slice(0, 10);
}

/** A real calendar date `YYYY-MM-DD`, or undefined. */
export function parseDate(value: string): string | undefined {
  const match = ISO_DATE.exec(value);
  if (match === null) return undefined;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toISOString().slice(0, 10) === value ? value : undefined;
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

/**
 * A public page: an absolute https URL without credentials, fragment dropped (it never reaches the
 * server). Undefined when it is not one.
 */
export function httpsUrl(value: string): string | undefined {
  const trimmed = value.trim();
  if (trimmed === '' || trimmed.split(WHITESPACE).length > 1) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== 'https:' || parsed.username !== '' || parsed.password !== '') {
    return undefined;
  }
  parsed.hash = '';
  return parsed.href.length > MAX_URL_LENGTH ? undefined : parsed.href;
}

/** The host of an https URL without a leading `www.`, lower-cased. */
export function siteHost(url: string): string {
  const host = new URL(url).hostname.toLowerCase();
  return host.startsWith('www.') ? host.slice(4) : host;
}

/** Whether `url` is on `host` or one of its subdomains (`www.` ignored). */
export function isOnHost(url: string, host: string): boolean {
  const own = siteHost(url);
  return own === host || own.endsWith(`.${host}`);
}
