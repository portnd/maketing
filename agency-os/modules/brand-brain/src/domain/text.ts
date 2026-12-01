/**
 * Text normalisation and chunking for retrieval. Pure functions: no I/O.
 *
 * Thai has no spaces between words, so splitting on whitespace would cut words in half.
 * Long paragraphs are split on word boundaries from `Intl.Segmenter` (ICU dictionary
 * segmentation, which covers Thai), never inside a word unless a single "word" (e.g. a URL)
 * is itself longer than a chunk.
 */

// Control characters other than whitespace (tab, line feed, vertical tab, form feed, carriage
// return), plus zero-width and BOM characters that survive copy-paste from PDFs and websites.
// Whitespace controls are kept here and turned into spaces below, so words stay separated.
// eslint-disable-next-line no-control-regex -- matching control characters is the point.
const INVISIBLE = /[\u0000-\u0008\u000E-\u001F\u007F\u200B\u2060\uFEFF]/g;

/**
 * Canonical form used for hashing (idempotent ingestion) and chunking: NFC, LF line endings,
 * no invisible characters, single spaces, at most one blank line between paragraphs.
 */
export function normalizeText(raw: string): string {
  return raw
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(INVISIBLE, '')
    .replace(/[\t\f\v\u00A0\u3000 ]+/g, ' ')
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export interface ChunkOptions {
  /** Upper bound on every chunk's length, in UTF-16 code units. */
  readonly maxChars: number;
  /** Words carried over from the end of one chunk to the start of the next, at most this long. */
  readonly overlapChars: number;
}

export const DEFAULT_CHUNK_OPTIONS: ChunkOptions = { maxChars: 1_500, overlapChars: 200 };

const PARAGRAPH_SEPARATOR = '\n\n';
const segmenter = new Intl.Segmenter('th', { granularity: 'word' });

function words(text: string): string[] {
  return Array.from(segmenter.segment(text), (part) => part.segment);
}

/** Splits text longer than `maxChars` into pieces at word boundaries. */
function splitOnWords(text: string, maxChars: number): string[] {
  const pieces: string[] = [];
  let current = '';
  for (const word of words(text)) {
    if (current.length + word.length <= maxChars) {
      current += word;
      continue;
    }
    if (current.trim().length > 0) pieces.push(current.trim());
    // A single word longer than a chunk (a URL, a run of symbols) is cut by length.
    let rest = word;
    while (rest.length > maxChars) {
      pieces.push(rest.slice(0, maxChars));
      rest = rest.slice(maxChars);
    }
    current = rest;
  }
  if (current.trim().length > 0) pieces.push(current.trim());
  return pieces;
}

/** The longest run of whole words at the end of `text` that fits in `maxChars`. */
function tailWords(text: string, maxChars: number): string {
  let tail = '';
  for (const word of words(text).reverse()) {
    const candidate = word + tail;
    if (candidate.trim().length > maxChars) break;
    tail = candidate;
  }
  return tail.trim();
}

/**
 * Splits normalised text into retrieval chunks. Paragraphs are kept together where they fit;
 * consecutive chunks share up to `overlapChars` of trailing words so an answer that spans a
 * boundary is still retrievable. Deterministic: the same text always yields the same chunks.
 */
export function chunkText(text: string, options: ChunkOptions = DEFAULT_CHUNK_OPTIONS): string[] {
  const { maxChars, overlapChars } = options;
  if (!Number.isInteger(maxChars) || maxChars < 1) {
    throw new RangeError('maxChars must be a positive integer');
  }
  if (!Number.isInteger(overlapChars) || overlapChars < 0 || overlapChars >= maxChars) {
    throw new RangeError('overlapChars must be an integer in [0, maxChars)');
  }

  const units = text
    .split(PARAGRAPH_SEPARATOR)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph.length > 0)
    .flatMap((paragraph) =>
      paragraph.length <= maxChars ? [paragraph] : splitOnWords(paragraph, maxChars),
    );

  const chunks: string[] = [];
  let current = '';
  for (const unit of units) {
    const joined = current.length === 0 ? unit : current + PARAGRAPH_SEPARATOR + unit;
    if (joined.length <= maxChars) {
      current = joined;
      continue;
    }
    chunks.push(current);
    const overlap = overlapChars > 0 ? tailWords(current, overlapChars) : '';
    const withOverlap = overlap + PARAGRAPH_SEPARATOR + unit;
    current = overlap.length > 0 && withOverlap.length <= maxChars ? withOverlap : unit;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

/**
 * Rebuilds a document's text from its stored chunks, dropping the overlap `chunkText` carried
 * from one chunk into the next (whole trailing words, then a paragraph break). Used to give an
 * agent the full document without storing the text twice. Long paragraphs that `chunkText` had
 * to split come back with a paragraph break at each split, which changes no words.
 */
export function joinChunks(
  chunks: readonly string[],
  overlapChars: number = DEFAULT_CHUNK_OPTIONS.overlapChars,
): string {
  const parts: string[] = [];
  let previous: string | undefined;
  for (const chunk of chunks) {
    const overlap = previous === undefined ? 0 : overlapLength(previous, chunk, overlapChars);
    parts.push(overlap === 0 ? chunk : chunk.slice(overlap + PARAGRAPH_SEPARATOR.length));
    previous = chunk;
  }
  return parts.join(PARAGRAPH_SEPARATOR);
}

/**
 * Length of the overlap at the start of `chunk`: the longest lead, ending right before a
 * paragraph break and at most `overlapChars` long, that the previous chunk ends with. The
 * overlap can itself span paragraphs, so every break within reach is considered.
 */
function overlapLength(previous: string, chunk: string, overlapChars: number): number {
  let found = 0;
  let breakAt = chunk.indexOf(PARAGRAPH_SEPARATOR);
  while (breakAt > 0 && breakAt <= overlapChars) {
    if (previous.endsWith(chunk.slice(0, breakAt))) found = breakAt;
    breakAt = chunk.indexOf(PARAGRAPH_SEPARATOR, breakAt + PARAGRAPH_SEPARATOR.length);
  }
  return found;
}
