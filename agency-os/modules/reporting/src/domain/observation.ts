import { AppError, err, ok, type Result } from '@agency-os/kernel';
import { isManualMetric, MANUAL_METRICS, METRICS, type ManualMetric } from './catalogue.js';
import {
  daysBetween,
  parseLocalDate,
  rangeDays,
  type DateRange,
  type LocalDate,
} from './period.js';

/**
 * Counts people record where no connector reaches (ADR 0052 §3): followers and LINE friends read
 * on a day, inquiries counted over a range. Each says where the number came from.
 */

export const OBSERVATION_SOURCES = ['public_page', 'platform_insights', 'client', 'team'] as const;
export type ObservationSource = (typeof OBSERVATION_SOURCES)[number];

/** A recorded flow range is at most a quarter: longer counts are too coarse to report on. */
export const MAX_OBSERVATION_DAYS = 92;
/** Counts older than this are not worth recording: no report or baseline reaches them. */
export const MAX_OBSERVATION_AGE_DAYS = 730;
export const MAX_OBSERVATION_VALUE = 1_000_000_000_000;
export const MAX_OBSERVATION_NOTE_CHARS = 500;
export const MAX_SOURCE_URL_LENGTH = 2_048;

export interface ObservationInput {
  readonly metric: string;
  /** The day a level was read, or the first day a flow count covers. */
  readonly from: string;
  /** The last day a flow count covers (inclusive); for a level, absent or equal to `from`. */
  readonly to?: string | undefined;
  readonly value: number;
  readonly source: string;
  readonly sourceUrl?: string | undefined;
  readonly note?: string | undefined;
}

export interface Observation {
  readonly metric: ManualMetric;
  readonly range: DateRange;
  readonly value: number;
  readonly source: ObservationSource;
  readonly sourceUrl: string | null;
  readonly note: string | null;
}

const invalid = (message: string, field: string) =>
  err(new AppError('VALIDATION_FAILED', message, { details: { field } }));

const isSource = (value: string): value is ObservationSource =>
  (OBSERVATION_SOURCES as readonly string[]).includes(value);

const HTTPS_URL = /^https:\/\/[^\s]+$/;

/** Trimmed text, or null when nothing is left. */
function blankToNull(value: string | undefined): string | null {
  const trimmed = value?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
}
export function validateObservation(
  input: ObservationInput,
  today: LocalDate,
): Result<Observation, AppError> {
  if (!isManualMetric(input.metric)) {
    return invalid(`metric must be one of ${MANUAL_METRICS.join(', ')}`, 'metric');
  }
  const metric = input.metric;
  const from = parseLocalDate(input.from);
  if (from === undefined) return invalid('from must be a date (YYYY-MM-DD)', 'from');
  const to = input.to === undefined ? from : parseLocalDate(input.to);
  if (to === undefined) return invalid('to must be a date (YYYY-MM-DD)', 'to');
  if (METRICS[metric].kind === 'level' && to !== from) {
    return invalid(`${metric} is read on one day: leave out to, or make it equal to from`, 'to');
  }
  if (to < from) return invalid('to cannot be before from', 'to');
  if (to > today) return invalid('A count cannot cover days after today (Bangkok)', 'to');
  if (daysBetween(from, today) > MAX_OBSERVATION_AGE_DAYS) {
    return invalid(`from must be within the last ${String(MAX_OBSERVATION_AGE_DAYS)} days`, 'from');
  }
  const range = { from, to };
  if (rangeDays(range) > MAX_OBSERVATION_DAYS) {
    return invalid(`A count covers at most ${String(MAX_OBSERVATION_DAYS)} days`, 'to');
  }
  if (
    !Number.isSafeInteger(input.value) ||
    input.value < 0 ||
    input.value > MAX_OBSERVATION_VALUE
  ) {
    return invalid(
      `value must be a whole number from 0 to ${String(MAX_OBSERVATION_VALUE)}`,
      'value',
    );
  }
  if (!isSource(input.source)) {
    return invalid(`source must be one of ${OBSERVATION_SOURCES.join(', ')}`, 'source');
  }
  const sourceUrl = blankToNull(input.sourceUrl);
  if (
    sourceUrl !== null &&
    (!HTTPS_URL.test(sourceUrl) || sourceUrl.length > MAX_SOURCE_URL_LENGTH)
  ) {
    return invalid(
      `sourceUrl must be an https link of at most ${String(MAX_SOURCE_URL_LENGTH)} characters`,
      'sourceUrl',
    );
  }
  if (input.source === 'public_page' && sourceUrl === null) {
    // A count read off a public page is only checkable with the page's address.
    return invalid('A count read on a public page needs its sourceUrl', 'sourceUrl');
  }
  const note = blankToNull(input.note);
  if (note !== null && Array.from(note).length > MAX_OBSERVATION_NOTE_CHARS) {
    return invalid(`note must be at most ${String(MAX_OBSERVATION_NOTE_CHARS)} characters`, 'note');
  }
  return ok({ metric, range, value: input.value, source: input.source, sourceUrl, note });
}
