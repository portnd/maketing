import { AppError, type Id } from '@agency-os/kernel';

export type BrandId = Id<'BrandId'>;
export type EvidenceId = Id<'EvidenceId'>;
export type FindingId = Id<'FindingId'>;
export type PersonaId = Id<'PersonaId'>;

export interface Actor {
  readonly type: 'user' | 'agent' | 'system';
  readonly id: string;
}

/** Who a finding or persona is about: consumers at home, or organisations (ACTION_PLAN §3.1). */
export const AUDIENCES = ['b2c', 'b2b'] as const;
export type Audience = (typeof AUDIENCES)[number];

export const MAX_URL_LENGTH = 2_048;

export const DAY_MS = 24 * 60 * 60 * 1000;
const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const WHITESPACE = /\s+/gu;
/** Controls and zero-width characters never carry meaning in a line of text. */
const INVISIBLE = /[\p{Cc}\u200B-\u200D\u2060\uFEFF]/gu;

export function invalid(entity: string, field: string, message: string): AppError {
  return new AppError('VALIDATION_FAILED', `Invalid ${entity}: ${message}`, {
    details: { field },
  });
}

export function conflict(message: string, details: Record<string, unknown>): AppError {
  return new AppError('CONFLICT', message, { details });
}

/** The first non-zero comparison, for sort orders with tie-breakers. */
export function firstNonZero(...differences: readonly number[]): number {
  return differences.find((difference) => difference !== 0) ?? 0;
}

export const charLength = (value: string): number => Array.from(value).length;

/** One line: NFC, whitespace runs become one space, invisible characters removed, trimmed. */
export function cleanLine(value: string): string {
  return value.normalize('NFC').replaceAll(WHITESPACE, ' ').replaceAll(INVISIBLE, '').trim();
}

/** Picks `value` from a closed list, or undefined when it is not on it. */
export function pickOne<T extends string>(values: readonly T[], value: string): T | undefined {
  return values.find((candidate) => candidate === value);
}

/** The Bangkok calendar date of an instant. */
export function bangkokDate(instant: Date): string {
  return new Date(instant.getTime() + BANGKOK_OFFSET_MS).toISOString().slice(0, 10);
}

/** The instant a Bangkok date starts. */
export function bangkokMidnight(date: string): Date {
  return new Date(Date.parse(`${date}T00:00:00Z`) - BANGKOK_OFFSET_MS);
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
 * A cited page: an absolute https URL without credentials, fragment dropped (it never reaches the
 * server). Undefined when it is not one.
 */
export function citedUrl(value: string): string | undefined {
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
