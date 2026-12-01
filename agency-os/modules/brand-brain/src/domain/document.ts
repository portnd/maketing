import { AppError, err, ok, type Id, type Result } from '@agency-os/kernel';
import { createHash } from 'node:crypto';
import { redactPersonalData } from './redaction.js';
import { chunkText, DEFAULT_CHUNK_OPTIONS, normalizeText, type ChunkOptions } from './text.js';

export type BrandId = Id<'BrandId'>;
export type BrandDocumentId = Id<'BrandDocumentId'>;
export type ChunkId = Id<'ChunkId'>;

export const MAX_BRAND_NAME_LENGTH = 200;
export const MAX_TITLE_LENGTH = 300;
export const MAX_SOURCE_URI_LENGTH = 2_048;
/** About 300 pages of text. Larger sources are split by the caller before ingestion. */
export const MAX_DOCUMENT_CHARS = 1_000_000;

export const DOCUMENT_KINDS = [
  'service_doc',
  'website',
  'faq',
  'testimonial',
  'policy',
  'note',
] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

export const DOCUMENT_STATUSES = ['pending', 'embedded', 'failed'] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

export interface DocumentInput {
  readonly kind: string;
  readonly title: string;
  readonly sourceUri?: string;
  /** Raw text as extracted from the source; normalised before hashing and chunking. */
  readonly text: string;
}

/** A validated document ready to store: normalised text, content hash and chunks. */
export interface PreparedDocument {
  readonly kind: DocumentKind;
  readonly title: string;
  readonly sourceUri?: string;
  readonly contentSha256: string;
  readonly charCount: number;
  readonly chunks: readonly string[];
  /** Contact and identity numbers removed from a testimonial before storage (count only). */
  readonly redactedItems: number;
}

function invalid(field: string, message: string): AppError {
  return new AppError('VALIDATION_FAILED', `Invalid brand document: ${message}`, {
    details: { field },
  });
}

/** Trimmed brand name of 1–200 characters. */
export function validateBrandName(name: string): Result<string, AppError> {
  const trimmed = name.trim();
  if (trimmed.length < 1 || trimmed.length > MAX_BRAND_NAME_LENGTH) {
    return err(
      new AppError('VALIDATION_FAILED', 'Invalid brand: name must be 1–200 characters', {
        details: { field: 'name' },
      }),
    );
  }
  return ok(trimmed);
}

function isDocumentKind(value: string): value is DocumentKind {
  return (DOCUMENT_KINDS as readonly string[]).includes(value);
}

/** Only absolute https URLs are recorded as sources; anything else is rejected. */
function validSourceUri(value: string): boolean {
  if (value.length > MAX_SOURCE_URI_LENGTH) return false;
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Validates and prepares a document for ingestion. The hash is over the normalised (and, for
 * testimonials, redacted) text, so re-ingesting the same content, even with different
 * whitespace, is detected as a duplicate.
 */
export function prepareDocument(
  input: DocumentInput,
  options: ChunkOptions = DEFAULT_CHUNK_OPTIONS,
): Result<PreparedDocument, AppError> {
  if (!isDocumentKind(input.kind)) {
    return err(invalid('kind', `kind must be one of ${DOCUMENT_KINDS.join(', ')}`));
  }
  const title = input.title.trim();
  if (title.length < 1 || title.length > MAX_TITLE_LENGTH) {
    return err(invalid('title', `title must be 1–${String(MAX_TITLE_LENGTH)} characters`));
  }
  if (input.sourceUri !== undefined && !validSourceUri(input.sourceUri)) {
    return err(invalid('sourceUri', 'sourceUri must be an absolute https URL'));
  }
  if (input.text.length > MAX_DOCUMENT_CHARS * 2) {
    // Checked before normalising so a huge payload is not processed at all.
    return err(invalid('text', `text must be at most ${String(MAX_DOCUMENT_CHARS)} characters`));
  }
  const normalized = normalizeText(input.text);
  // Testimonials come from customers, so their contact and identity numbers never reach
  // storage, embeddings or a model. Other kinds are the brand's own material, whose phone
  // number and LINE account must stay answerable.
  const redaction = input.kind === 'testimonial' ? redactPersonalData(normalized) : undefined;
  const text = redaction?.text ?? normalized;
  const redactedItems = redaction
    ? Object.values(redaction.counts).reduce((sum, count) => sum + count, 0)
    : 0;
  if (text.length === 0) return err(invalid('text', 'text must not be blank'));
  if (text.length > MAX_DOCUMENT_CHARS) {
    return err(invalid('text', `text must be at most ${String(MAX_DOCUMENT_CHARS)} characters`));
  }
  return ok({
    kind: input.kind,
    title,
    ...(input.sourceUri !== undefined && { sourceUri: input.sourceUri }),
    contentSha256: createHash('sha256').update(text, 'utf8').digest('hex'),
    charCount: text.length,
    chunks: chunkText(text, options),
    redactedItems,
  });
}
