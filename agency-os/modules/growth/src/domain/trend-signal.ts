import { AppError, err, ok, type Id, type Result, type TenantId } from '@agency-os/kernel';
import { addDays, parseDate } from './time.js';

export type TrendSignalId = Id<'TrendSignalId'>;
export type BrandId = Id<'BrandId'>;

/**
 * Where a signal came from (D13): the brand's own Search Console data, collected by the server,
 * or a public page the chat read one at a time and cited. No crawling, no personal data.
 */
export const SOURCE_TYPES = [
  'search_console_rising',
  'youtube',
  'tiktok_public_page',
  'meta_ad_library',
  'news',
  'pantip',
  'google_trends_page',
  'competitor_site',
  'other',
] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];

/** What the chat may record: every public source; Search Console signals are collected. */
export const RECORDABLE_SOURCE_TYPES = SOURCE_TYPES.filter(
  (type): type is Exclude<SourceType, 'search_console_rising'> => type !== 'search_console_rising',
);

/** What the team did with a signal. */
export const TREND_STATUSES = ['new', 'used', 'dismissed'] as const;
export type TrendStatus = (typeof TREND_STATUSES)[number];

/** Where a trend is in its life, derived from momentum over time (see lifecycle.ts). */
export const TREND_STATES = ['rising', 'peak', 'declining', 'faded'] as const;
export type TrendState = (typeof TREND_STATES)[number];

export const MAX_TOPIC_CHARS = 200;
export const MAX_SUMMARY_CHARS = 1_000;
export const MAX_METRIC_TEXT_CHARS = 200;
export const MAX_RELATION_CHARS = 200;
export const MAX_URL_LENGTH = 2_048;
/** A chat may record what it saw in the last 90 days, never in the future. */
export const MAX_OBSERVATION_AGE_DAYS = 90;
export const MIN_GROWTH_PCT = -100;
export const MAX_GROWTH_PCT = 100_000;

export interface Actor {
  readonly type: 'user' | 'agent' | 'system';
  readonly id: string;
}

export interface TrendSignal {
  readonly id: TrendSignalId;
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
  readonly sourceType: SourceType;
  readonly topic: string;
  readonly topicKey: string;
  readonly summary: string;
  readonly sourceUrl: string | null;
  readonly relatedOffer: string | null;
  readonly relatedAudience: string | null;
  readonly status: TrendStatus;
  readonly state: TrendState;
  readonly momentum: number;
  readonly peakMomentum: number;
  readonly stateChangedAt: Date;
  readonly firstObservedOn: string;
  readonly lastObservedOn: string;
  readonly observationCount: number;
  readonly createdBy: Actor;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** One sighting of a signal: on a day, with our own short metric text. */
export interface TrendObservation {
  readonly observedOn: string;
  readonly metricText: string;
  /** Search Console: impressions in the 7 recent days and in the 28 days before. */
  readonly recentImpressions: number | null;
  readonly baselineImpressions: number | null;
  /** Change the source showed, in percent, when it showed one. */
  readonly growthPct: number | null;
  readonly sourceUrl: string | null;
}

/** A signal as the chat reports it: untrusted input. */
export interface SignalInput {
  readonly topic: string;
  readonly summary: string;
  readonly sourceType: string;
  readonly sourceUrl: string;
  readonly metricText: string;
  readonly observedOn: string;
  readonly growthPct?: number | undefined;
  readonly relatedOffer?: string | undefined;
  readonly relatedAudience?: string | undefined;
}

export interface ValidSignalInput {
  readonly topic: string;
  readonly topicKey: string;
  readonly summary: string;
  readonly sourceType: Exclude<SourceType, 'search_console_rising'>;
  readonly sourceUrl: string;
  readonly metricText: string;
  readonly observedOn: string;
  readonly growthPct: number | null;
  readonly relatedOffer: string | null;
  readonly relatedAudience: string | null;
}

function invalid(field: string, message: string): AppError {
  return new AppError('VALIDATION_FAILED', `Invalid trend signal: ${message}`, {
    details: { field },
  });
}

const charLength = (value: string): number => Array.from(value).length;

/** Zero-width characters and controls never carry meaning in a topic. */
const INVISIBLE = /[\p{Cc}\u200B-\u200D\u2060\uFEFF]/gu;

/** One line (whitespace runs become one space), invisible characters removed, NFC. */
export function cleanLine(value: string): string {
  return value.normalize('NFC').replace(/\s+/g, ' ').replace(INVISIBLE, '').trim();
}

/**
 * The topic as a de-duplication key: NFKC, lower case, one space between words. "Sound  Bath"
 * and "sound bath" are one topic per source type.
 */
export function topicKeyOf(topic: string): string {
  return cleanLine(topic.normalize('NFKC')).toLowerCase();
}

/**
 * A cited public page: an absolute https URL without credentials, fragment dropped (it never
 * reaches the server). Undefined when it is not one.
 */
export function citedUrl(value: string): string | undefined {
  const trimmed = value.trim();
  if (trimmed === '' || /\s/.test(trimmed)) return undefined;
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

function boundedLine(
  value: string | undefined,
  field: string,
  max: number,
  required: boolean,
): Result<string | null, AppError> {
  const line = cleanLine(value ?? '');
  if (line === '') {
    return required ? err(invalid(field, `${field} is required`)) : ok(null);
  }
  if (charLength(line) > max) {
    return err(invalid(field, `${field} is at most ${String(max)} characters`));
  }
  return ok(line);
}

/**
 * Validates what the chat recorded: closed source type (not Search Console, which the server
 * collects), an https source URL, bounded text, a day in the last 90 and a link to an offer or
 * an audience of the brand.
 */
export function validateSignalInput(
  input: SignalInput,
  today: string,
): Result<ValidSignalInput, AppError> {
  const topic = boundedLine(input.topic, 'topic', MAX_TOPIC_CHARS, true);
  if (!topic.ok) return topic;
  const summary = boundedLine(input.summary, 'summary', MAX_SUMMARY_CHARS, true);
  if (!summary.ok) return summary;
  const metricText = boundedLine(input.metricText, 'metricText', MAX_METRIC_TEXT_CHARS, true);
  if (!metricText.ok) return metricText;
  const sourceType = RECORDABLE_SOURCE_TYPES.find((type) => type === input.sourceType);
  if (sourceType === undefined) return err(invalid('sourceType', 'unknown source type'));
  const sourceUrl = citedUrl(input.sourceUrl);
  if (sourceUrl === undefined) return err(invalid('sourceUrl', 'cite an https page'));
  const observedOn = parseDate(input.observedOn);
  if (
    observedOn === undefined ||
    observedOn > today ||
    observedOn < addDays(today, -MAX_OBSERVATION_AGE_DAYS)
  ) {
    return err(invalid('observedOn', 'a day in the last 90 days'));
  }
  const growthPct = input.growthPct ?? null;
  if (
    growthPct !== null &&
    (!Number.isInteger(growthPct) || growthPct < MIN_GROWTH_PCT || growthPct > MAX_GROWTH_PCT)
  ) {
    return err(invalid('growthPct', 'a whole percentage from -100'));
  }
  const relatedOffer = boundedLine(input.relatedOffer, 'relatedOffer', MAX_RELATION_CHARS, false);
  if (!relatedOffer.ok) return relatedOffer;
  const relatedAudience = boundedLine(
    input.relatedAudience,
    'relatedAudience',
    MAX_RELATION_CHARS,
    false,
  );
  if (!relatedAudience.ok) return relatedAudience;
  if (relatedOffer.value === null && relatedAudience.value === null) {
    return err(invalid('relatedOffer', 'link the signal to an offer or an audience of the brand'));
  }
  const topicValue = topic.value ?? '';
  return ok({
    topic: topicValue,
    topicKey: topicKeyOf(topicValue),
    summary: summary.value ?? '',
    sourceType,
    sourceUrl,
    metricText: metricText.value ?? '',
    observedOn,
    growthPct,
    relatedOffer: relatedOffer.value,
    relatedAudience: relatedAudience.value,
  });
}

/**
 * The offer and audience names of the approved profile the signal points at, as listed there
 * (matched ignoring case and spacing). `VALIDATION_FAILED` names the field that matches none.
 */
export function matchRelations(
  input: Pick<ValidSignalInput, 'relatedOffer' | 'relatedAudience'>,
  profile: { readonly offers: readonly string[]; readonly audiences: readonly string[] },
): Result<
  { readonly relatedOffer: string | null; readonly relatedAudience: string | null },
  AppError
> {
  const find = (value: string | null, names: readonly string[]) =>
    value === null ? null : (names.find((name) => topicKeyOf(name) === topicKeyOf(value)) ?? '');
  const relatedOffer = find(input.relatedOffer, profile.offers);
  if (relatedOffer === '') {
    return err(invalid('relatedOffer', 'not an offer of the approved profile'));
  }
  const relatedAudience = find(input.relatedAudience, profile.audiences);
  if (relatedAudience === '') {
    return err(invalid('relatedAudience', 'not an audience of the approved profile'));
  }
  return ok({ relatedOffer, relatedAudience });
}
