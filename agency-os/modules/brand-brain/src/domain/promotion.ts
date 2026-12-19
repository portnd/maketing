import { AppError, err, ok, type Id, type Result } from '@agency-os/kernel';
import { normalizeText } from './text.js';

/**
 * A promotion (ADR 0058): an offer the brand runs, in the shop's words. A switch says whether the
 * shop still runs it; the first and last day place it on the Bangkok calendar. Pure functions.
 */
export type PromotionId = Id<'PromotionId'>;

export const MAX_PROMOTION_NAME_LENGTH = 120;
export const MAX_PROMOTION_OFFER_LENGTH = 1_000;
export const MAX_PROMOTION_SOURCE_URL_LENGTH = 2_048;
/** Far enough for any real offer; stops a typo such as 20266 from passing as a year. */
const LATEST_YEAR = 2100;
const EARLIEST_YEAR = 2000;

/** Where a promotion came from: the client, the agency, or the brand's own old posts. */
export const PROMOTION_ORIGINS = ['client', 'team', 'found'] as const;
export type PromotionOrigin = (typeof PROMOTION_ORIGINS)[number];

/** What a promotion is today: switched off, not started, running, or past its last day. */
export const PROMOTION_STATES = ['upcoming', 'running', 'ended', 'off'] as const;
export type PromotionState = (typeof PROMOTION_STATES)[number];

export interface PromotionFields {
  readonly name: string;
  readonly offer: string;
  /** `YYYY-MM-DD`, Bangkok calendar. */
  readonly startsOn: string;
  /** `YYYY-MM-DD`, the last day it runs; absent while it has no end. */
  readonly endsOn?: string;
  readonly sourceUrl?: string;
}

/** Untrusted input for a new promotion; `startsOn` defaults to today. */
export interface PromotionInput {
  readonly name: string;
  readonly offer: string;
  readonly startsOn?: string | undefined;
  readonly endsOn?: string | null | undefined;
  readonly origin?: string | undefined;
  readonly sourceUrl?: string | null | undefined;
}

/** Untrusted changes to a promotion; `null` clears an optional field. */
export interface PromotionPatch {
  readonly name?: string | undefined;
  readonly offer?: string | undefined;
  readonly startsOn?: string | undefined;
  readonly endsOn?: string | null | undefined;
  readonly sourceUrl?: string | null | undefined;
  readonly active?: boolean | undefined;
}

const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** The Bangkok calendar date of an instant (UTC+7 all year). */
export function bangkokDate(instant: Date): string {
  return new Date(instant.getTime() + BANGKOK_OFFSET_MS).toISOString().slice(0, 10);
}

function invalid(field: string, message: string): AppError {
  return new AppError('VALIDATION_FAILED', message, { details: { field } });
}

function calendarDate(field: string, value: string): Result<string, AppError> {
  const match = ISO_DATE.exec(value);
  const year = Number(match?.[1]);
  const real =
    match !== null &&
    new Date(Date.UTC(year, Number(match[2]) - 1, Number(match[3]))).toISOString().slice(0, 10) ===
      value;
  if (!real || year < EARLIEST_YEAR || year > LATEST_YEAR) {
    return err(invalid(field, `${field} must be a real date YYYY-MM-DD`));
  }
  return ok(value);
}

/** Normalised words; a name stays on one line. */
function text(field: string, value: string, max: number): Result<string, AppError> {
  const normal = normalizeText(value);
  const clean = field === 'name' ? normal.replace(/\s*\n+\s*/g, ' ') : normal;
  if (clean.length === 0 || clean.length > max) {
    return err(invalid(field, `${field} must be 1–${String(max)} characters`));
  }
  return ok(clean);
}

function sourceUrl(value: string): Result<string, AppError> {
  const trimmed = value.trim();
  let url: URL | undefined;
  try {
    url = new URL(trimmed);
  } catch {
    url = undefined;
  }
  if (
    url?.protocol !== 'https:' ||
    /\s/.test(trimmed) ||
    trimmed.length > MAX_PROMOTION_SOURCE_URL_LENGTH
  ) {
    return err(invalid('sourceUrl', 'sourceUrl must be an https link'));
  }
  return ok(trimmed);
}

function ordered(fields: PromotionFields): Result<PromotionFields, AppError> {
  if (fields.endsOn !== undefined && fields.endsOn < fields.startsOn) {
    return err(invalid('endsOn', 'endsOn cannot be before startsOn'));
  }
  return ok(fields);
}

/** Checks a new promotion; the first day is today unless given. */
export function preparePromotion(
  input: PromotionInput,
  today: string,
): Result<PromotionFields & { readonly origin: PromotionOrigin }, AppError> {
  const name = text('name', input.name, MAX_PROMOTION_NAME_LENGTH);
  if (!name.ok) return name;
  const offer = text('offer', input.offer, MAX_PROMOTION_OFFER_LENGTH);
  if (!offer.ok) return offer;
  const startsOn = calendarDate('startsOn', input.startsOn ?? today);
  if (!startsOn.ok) return startsOn;
  const endsOn =
    input.endsOn === undefined || input.endsOn === null
      ? undefined
      : calendarDate('endsOn', input.endsOn);
  if (endsOn !== undefined && !endsOn.ok) return endsOn;
  const origin = input.origin ?? 'team';
  if (!(PROMOTION_ORIGINS as readonly string[]).includes(origin)) {
    return err(invalid('origin', `origin must be one of ${PROMOTION_ORIGINS.join(', ')}`));
  }
  const link =
    input.sourceUrl === undefined || input.sourceUrl === null
      ? undefined
      : sourceUrl(input.sourceUrl);
  if (link !== undefined && !link.ok) return link;
  const fields = ordered({
    name: name.value,
    offer: offer.value,
    startsOn: startsOn.value,
    ...(endsOn !== undefined && { endsOn: endsOn.value }),
    ...(link !== undefined && { sourceUrl: link.value }),
  });
  if (!fields.ok) return fields;
  return ok({ ...fields.value, origin: origin as PromotionOrigin });
}

/** Applies checked changes to a promotion's fields; what is absent stays as it was. */
export function patchPromotion(
  current: PromotionFields,
  patch: PromotionPatch,
): Result<PromotionFields, AppError> {
  const name =
    patch.name === undefined
      ? ok(current.name)
      : text('name', patch.name, MAX_PROMOTION_NAME_LENGTH);
  if (!name.ok) return name;
  const offer =
    patch.offer === undefined
      ? ok(current.offer)
      : text('offer', patch.offer, MAX_PROMOTION_OFFER_LENGTH);
  if (!offer.ok) return offer;
  const startsOn =
    patch.startsOn === undefined ? ok(current.startsOn) : calendarDate('startsOn', patch.startsOn);
  if (!startsOn.ok) return startsOn;
  const endsOn =
    patch.endsOn === undefined
      ? ok(current.endsOn)
      : patch.endsOn === null
        ? ok(undefined)
        : calendarDate('endsOn', patch.endsOn);
  if (!endsOn.ok) return endsOn;
  const link =
    patch.sourceUrl === undefined
      ? ok(current.sourceUrl)
      : patch.sourceUrl === null
        ? ok(undefined)
        : sourceUrl(patch.sourceUrl);
  if (!link.ok) return link;
  return ordered({
    name: name.value,
    offer: offer.value,
    startsOn: startsOn.value,
    ...(endsOn.value !== undefined && { endsOn: endsOn.value }),
    ...(link.value !== undefined && { sourceUrl: link.value }),
  });
}

/** The fields a patch really changed, by name; for the audit trail (never the words themselves). */
export function changedFields(before: PromotionFields, after: PromotionFields): string[] {
  const keys = ['name', 'offer', 'startsOn', 'endsOn', 'sourceUrl'] as const;
  return keys.filter((key) => before[key] !== after[key]);
}

/** What a promotion is on a Bangkok date: the switch first, then the calendar. */
export function promotionState(
  promotion: { readonly active: boolean; readonly startsOn: string; readonly endsOn?: string },
  today: string,
): PromotionState {
  if (!promotion.active) return 'off';
  if (today < promotion.startsOn) return 'upcoming';
  if (promotion.endsOn !== undefined && today > promotion.endsOn) return 'ended';
  return 'running';
}

const STATE_ORDER: Readonly<Record<PromotionState, number>> = {
  running: 0,
  upcoming: 1,
  ended: 2,
  off: 3,
};

/** Running first, then upcoming, ended and off; the latest start first within each. */
export function comparePromotions(
  a: { readonly state: PromotionState; readonly startsOn: string; readonly id: string },
  b: { readonly state: PromotionState; readonly startsOn: string; readonly id: string },
): number {
  const byState = STATE_ORDER[a.state] - STATE_ORDER[b.state];
  if (byState !== 0) return byState;
  const byStart = b.startsOn.localeCompare(a.startsOn);
  return byStart === 0 ? b.id.localeCompare(a.id) : byStart;
}
