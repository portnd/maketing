import { normalizeText } from '@agency-os/brand-brain/contract';

/**
 * Near-identical question detection. Pure functions: no I/O.
 *
 * Thai has no spaces between words, so word tokens come from `Intl.Segmenter` (ICU dictionary
 * segmentation) and are backed by character trigrams of the space-free text, which tolerate a
 * segmenter that splits two spellings differently ("เท่าไหร่" / "เท่าไร"). Similarity is the
 * Jaccard index over both feature sets together.
 */

/** Two questions at or above this similarity are the same question asked again. */
export const SIMILARITY_THRESHOLD = 0.6;

/**
 * Words that change politeness or tone, never the question: Thai sentence-final particles, the
 * yes/no question markers (the "?" of spoken Thai, in their common spellings) and the repetition
 * mark. "มีที่จอดรถไหมครับ" and "มีที่จอดรถมั้ยคะ" ask the same thing.
 */
export const IGNORED_WORDS: ReadonlySet<string> = new Set([
  'ครับ',
  'ครับผม',
  'คับ',
  'ค่ะ',
  'คะ',
  'ค่า',
  'คร้า',
  'จ้ะ',
  'จ้า',
  'จ๊ะ',
  'นะ',
  'น่ะ',
  'ฮะ',
  'ไหม',
  'มั้ย',
  'มั๊ย',
  'มัย',
  'เปล่า',
  'หรือเปล่า',
  'รึเปล่า',
  'ๆ',
]);

/**
 * Common spellings of one word, folded into one before segmentation (the segmenter would split
 * them differently). Only exact variants: different words for the same idea are the chat's job,
 * when it names topics and merges groups.
 */
export const SPELLING_VARIANTS: readonly (readonly [string, string])[] = [
  ['เท่าไร', 'เท่าไหร่'],
  ['ยังไง', 'อย่างไร'],
  ['ยังงัย', 'อย่างไร'],
];

const PLACEHOLDER_START = '[redacted-';
const segmenter = new Intl.Segmenter('th', { granularity: 'word' });

/** Drops redaction placeholders: "[redacted-phone]" says nothing about what was asked. */
function withoutPlaceholders(text: string): string {
  let rest = text;
  let start = rest.indexOf(PLACEHOLDER_START);
  while (start !== -1) {
    const end = rest.indexOf(']', start);
    rest = end === -1 ? rest.slice(0, start) : `${rest.slice(0, start)} ${rest.slice(end + 1)}`;
    start = rest.indexOf(PLACEHOLDER_START);
  }
  return rest;
}

/** The question's words, lower-cased, without punctuation, symbols or politeness particles. */
export function questionWords(text: string): string[] {
  let plain = withoutPlaceholders(normalizeText(text).toLowerCase()).replace(/[\p{P}\p{S}]/gu, ' ');
  for (const [variant, canonical] of SPELLING_VARIANTS) {
    plain = plain.replaceAll(variant, canonical);
  }
  return Array.from(segmenter.segment(plain))
    .filter((part) => part.isWordLike === true && !IGNORED_WORDS.has(part.segment))
    .map((part) => part.segment);
}

/** The canonical form two near-identical questions share: their words, single-spaced. */
export function normalizeQuestion(text: string): string {
  return questionWords(text).join(' ');
}

/** Word features ("w:") and character trigrams of the space-free text ("c:"), as one set. */
export function questionFeatures(normalized: string): ReadonlySet<string> {
  const features = new Set<string>();
  if (normalized.length === 0) return features;
  for (const word of normalized.split(' ')) features.add(`w:${word}`);
  const letters = Array.from(normalized.split(' ').join(''));
  if (letters.length < 3) {
    features.add(`c:${letters.join('')}`);
    return features;
  }
  for (let i = 0; i + 3 <= letters.length; i += 1) {
    features.add(`c:${letters.slice(i, i + 3).join('')}`);
  }
  return features;
}

/** |A ∩ B| / |A ∪ B|; two empty sets share nothing to compare, so they score 0. */
export function jaccard(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 && b.size === 0) return 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  let shared = 0;
  for (const feature of small) if (large.has(feature)) shared += 1;
  return shared / (a.size + b.size - shared);
}

/**
 * Whether two sets can reach `threshold` at all: Jaccard is at most |small| / |large|, so most
 * pairs are skipped without counting the intersection.
 */
export function canReach(
  a: ReadonlySet<string>,
  b: ReadonlySet<string>,
  threshold: number,
): boolean {
  const [small, large] = a.size <= b.size ? [a.size, b.size] : [b.size, a.size];
  return large > 0 && small / large >= threshold;
}
