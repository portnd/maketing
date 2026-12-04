import { AppError, err, ok, type Result } from '@agency-os/kernel';
import { createHash } from 'node:crypto';
import { parseCsv } from './csv.js';
import { deidentifyReviewText } from './deidentify.js';
import type { ActorRef, BrandId, LocationId, ReviewId } from './ids.js';
import {
  bangkokDate,
  charLength,
  cleanText,
  conflict,
  invalid,
  isCalendarDate,
} from './validation.js';

/**
 * The brand's own Google reviews (ADR 0050). Imported from a CSV export of its listing (until
 * GBP API access, C5): the reviewer's name is read only to remove it from the text and is never
 * kept; the text is de-identified; a SHA-256 key dedupes re-imports. One to three stars are
 * escalated the moment they arrive (ACTION_PLAN §8.6: negative reviews go to a person at once).
 * Third-party reviews (competitors') are never stored (ADR 0035 row 8).
 */

export const MAX_REVIEW_CHARS = 4_000;
export const MAX_RESOLUTION_NOTE_CHARS = 1_000;
/** Google Business Profile has existed since 2014; nothing older is a real review. */
export const MAX_REVIEW_AGE_DAYS = 20 * 366;
/** One to three stars are negative and escalated (ACTION_PLAN §8.6). */
export const NEGATIVE_MAX_RATING = 3;

export const ESCALATIONS = ['none', 'open', 'resolved'] as const;
export type Escalation = (typeof ESCALATIONS)[number];

export interface Review {
  readonly id: ReviewId;
  readonly brandId: BrandId;
  readonly locationId: LocationId;
  readonly externalHash: string;
  readonly rating: number;
  readonly reviewedOn: string;
  /** De-identified text, or null for a rating without words. */
  readonly body: string | null;
  readonly redactedItems: number;
  /** The export said the owner had already replied on Google. */
  readonly ownerReplied: boolean;
  readonly escalation: Escalation;
  readonly escalatedAt: Date | null;
  readonly resolvedBy: string | null;
  readonly resolvedAt: Date | null;
  readonly resolutionNote: string | null;
  readonly importedBy: ActorRef;
  readonly createdAt: Date;
}

/** One review from the export, ready to store (without its id and timestamps). */
export interface ImportedReview {
  readonly externalHash: string;
  readonly rating: number;
  readonly reviewedOn: string;
  readonly body: string | null;
  readonly redactedItems: number;
  readonly ownerReplied: boolean;
  readonly escalation: Escalation;
}

/** Accepted header names per field (lower case), so common export tools work unchanged. */
export const CSV_COLUMNS = {
  reviewId: ['review_id', 'reviewid', 'review id', 'id'],
  reviewer: ['reviewer', 'reviewer_name', 'reviewer name', 'author', 'name'],
  rating: ['rating', 'stars', 'star_rating', 'star rating'],
  date: ['date', 'reviewed_on', 'create_time', 'created', 'review date'],
  text: ['text', 'comment', 'review', 'review text'],
  ownerReply: ['owner_reply', 'reply', 'response', 'owner response'],
} as const;

const STAR_WORDS: Readonly<Record<string, number>> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
};

/** "5", "5.0", "FIVE" (the GBP API's starRating) → 5; anything else is undefined. */
export function parseRating(value: string): number | undefined {
  const text = value.trim().toLowerCase();
  const word = STAR_WORDS[text];
  if (word !== undefined) return word;
  const number = text.endsWith('.0') ? text.slice(0, -2) : text;
  return ['1', '2', '3', '4', '5'].includes(number) ? Number(number) : undefined;
}

const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;

/** `YYYY-MM-DD`, or an ISO instant read as its Bangkok calendar date. */
export function parseReviewDate(value: string): string | undefined {
  const text = value.trim();
  if (isCalendarDate(text)) return text;
  if (!ISO_INSTANT.test(text)) return undefined;
  const instant = new Date(text);
  return Number.isNaN(instant.getTime()) ? undefined : bangkokDate(instant);
}

/**
 * The dedupe key of a Google review on one listing: from its review id when the export carries
 * one, else from the exported row itself (date, stars, raw text and reviewer). One-way: the key is
 * never shown and cannot give the name back without already knowing the exact review.
 */
export function reviewHash(
  locationId: string,
  row: {
    readonly reviewId: string;
    readonly reviewedOn: string;
    readonly rating: number;
    readonly text: string;
    readonly reviewer: string;
  },
): string {
  const key =
    row.reviewId === ''
      ? `row:${row.reviewedOn}|${String(row.rating)}|${row.text}|${row.reviewer}`
      : `id:${row.reviewId}`;
  return createHash('sha256')
    .update(`local_search.review.v1\n${locationId}\n${key}`, 'utf8')
    .digest('hex');
}

function columnIndex(header: readonly string[], names: readonly string[]): number {
  return header.findIndex((name) => names.includes(name));
}

const NO_REPLY = ['no', 'n', 'false', '0', '-', 'ไม่มี'];

/**
 * Reads a review export for one listing. The whole file is refused when any row is invalid (the
 * error names the row), so an import is all or nothing; the same review twice in a file counts
 * once. Needs a rating and a date column; the review id, reviewer, text and owner-reply columns
 * are optional.
 */
export function readReviewExport(
  csv: string,
  locationId: string,
  now: Date,
): Result<readonly ImportedReview[], AppError> {
  const table = parseCsv(csv);
  if (!table.ok) return table;
  const { header, rows } = table.value;
  const at = {
    reviewId: columnIndex(header, CSV_COLUMNS.reviewId),
    reviewer: columnIndex(header, CSV_COLUMNS.reviewer),
    rating: columnIndex(header, CSV_COLUMNS.rating),
    date: columnIndex(header, CSV_COLUMNS.date),
    text: columnIndex(header, CSV_COLUMNS.text),
    ownerReply: columnIndex(header, CSV_COLUMNS.ownerReply),
  };
  if (at.rating === -1 || at.date === -1) {
    return err(invalid('review import', 'csv', 'the export needs a rating and a date column'));
  }
  const today = bangkokDate(now);
  const oldest = bangkokDate(new Date(now.getTime() - MAX_REVIEW_AGE_DAYS * 86_400_000));
  const cell = (row: readonly string[], index: number): string =>
    index === -1 ? '' : (row[index] ?? '');
  const seen = new Set<string>();
  const reviews: ImportedReview[] = [];
  for (const [index, row] of rows.entries()) {
    const line = index + 2;
    const rowError = (message: string): AppError =>
      new AppError('VALIDATION_FAILED', `Invalid review import: row ${String(line)} ${message}`, {
        details: { field: 'csv', row: line },
      });
    const rating = parseRating(cell(row, at.rating));
    if (rating === undefined) return err(rowError('has no 1–5 star rating'));
    const reviewedOn = parseReviewDate(cell(row, at.date));
    if (reviewedOn === undefined || reviewedOn > today || reviewedOn < oldest) {
      return err(rowError('has no valid review date'));
    }
    const reviewId = cell(row, at.reviewId).trim();
    const reviewer = cell(row, at.reviewer).trim();
    const raw = cleanText(cell(row, at.text));
    const deidentified = deidentifyReviewText(raw, reviewer);
    const body = deidentified.text.trim();
    if (charLength(body) > MAX_REVIEW_CHARS) {
      return err(rowError(`has text longer than ${String(MAX_REVIEW_CHARS)} characters`));
    }
    const externalHash = reviewHash(locationId, {
      reviewId,
      reviewedOn,
      rating,
      text: raw,
      reviewer,
    });
    if (seen.has(externalHash)) continue;
    seen.add(externalHash);
    const reply = cell(row, at.ownerReply).trim();
    reviews.push({
      externalHash,
      rating,
      reviewedOn,
      body: body === '' ? null : body,
      redactedItems: deidentified.redactedItems,
      ownerReplied: reply !== '' && !NO_REPLY.includes(reply.toLowerCase()),
      escalation: rating <= NEGATIVE_MAX_RATING ? 'open' : 'none',
    });
  }
  return ok(reviews);
}

/** open → resolved: a person dealt with the negative review offline and says how. */
export function resolveEscalation(
  review: Pick<Review, 'escalation'>,
  note: string,
): Result<string | null, AppError> {
  if (review.escalation !== 'open') {
    return err(
      conflict(`Cannot resolve an escalation that is ${review.escalation}`, {
        escalation: review.escalation,
      }),
    );
  }
  const text = cleanText(note);
  if (charLength(text) > MAX_RESOLUTION_NOTE_CHARS) {
    return err(
      invalid(
        'escalation',
        'note',
        `note must be at most ${String(MAX_RESOLUTION_NOTE_CHARS)} characters`,
      ),
    );
  }
  return ok(text === '' ? null : text);
}
