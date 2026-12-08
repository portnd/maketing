import { redactPersonalData } from '@agency-os/brand-brain/contract';

/**
 * De-identifies a review before it is stored (PDPA data minimisation, ADR 0050, data catalog):
 * structured identifiers (emails, phone, ID and card numbers, LINE IDs) through Brand Brain's
 * redactor, then what is recognisable as a person's name or handle:
 * - the reviewer's own name from the export (never stored itself): the whole name and each part
 *   of two or more characters; Latin parts only as whole words, Thai parts anywhere (Thai has no
 *   word breaks, and removing a little too much is the safe side);
 * - a name after a title: "คุณ สมชาย", "นางสาว มาลี", "Mr. John", "Khun Somchai";
 * - social handles: "@somchai.p".
 * Names nobody marked (a nickname alone, a staff member's first name) cannot be found by rule;
 * the text stays untrusted data wherever it is shown or quoted to a model.
 *
 * Every scanner is a left-to-right pass over the text without backtracking regular expressions:
 * linear time per name part, plus one more pass per identifier that was glued to another.
 */

export const NAME_PLACEHOLDER = '[redacted-name]';
export const HANDLE_PLACEHOLDER = '[redacted-handle]';

export interface DeidentifiedText {
  readonly text: string;
  /** How many items were removed; never the items themselves. */
  readonly redactedItems: number;
}

const isAsciiLetter = (char: string | undefined): boolean =>
  char !== undefined && ((char >= 'a' && char <= 'z') || (char >= 'A' && char <= 'Z'));
const isAsciiAlnum = (char: string | undefined): boolean =>
  isAsciiLetter(char) || (char !== undefined && char >= '0' && char <= '9');
/** Thai consonants, vowels and tone marks (U+0E01–U+0E4E): letters of a Thai word. */
const isThaiLetter = (char: string | undefined): boolean =>
  char !== undefined && char >= 'ก' && char <= '๎';
const isLetter = (char: string | undefined): boolean => isAsciiLetter(char) || isThaiLetter(char);

interface Replaced {
  readonly text: string;
  readonly count: number;
}

/** The parts of a reviewer's name worth looking for: the whole name, then each part of 2+ chars. */
export function nameParts(name: string): string[] {
  const whole = name.trim().split(/\s+/u).join(' ');
  if (whole === '') return [];
  const parts = whole
    .split(/[\s.,()]+/u)
    .filter((part) => Array.from(part).length >= 2 && part !== whole);
  // Longest first, so "Somchai Jaidee" goes before "Somchai".
  return [...new Set([whole, ...parts])].sort((a, b) => b.length - a.length);
}

/** Replaces every case-insensitive occurrence of `part`; a Latin part only as a whole word. */
function replacePart(text: string, part: string): Replaced {
  const needle = part.toLowerCase();
  const latin = isAsciiAlnum(part[0]) && isAsciiAlnum(part.at(-1));
  let out = '';
  let count = 0;
  let i = 0;
  while (i < text.length) {
    const candidate = text.slice(i, i + part.length);
    const atWord = !latin || (!isAsciiAlnum(text[i - 1]) && !isAsciiAlnum(text[i + part.length]));
    if (candidate.length === part.length && atWord && candidate.toLowerCase() === needle) {
      out += NAME_PLACEHOLDER;
      count += 1;
      i += part.length;
    } else {
      out += text.charAt(i);
      i += 1;
    }
  }
  return { text: out, count };
}

const THAI_TITLES = ['นางสาว', 'น.ส.', 'นาย', 'นาง', 'คุณ', 'ด.ช.', 'ด.ญ.'] as const;
const LATIN_TITLES = ['Mrs', 'Miss', 'Mr', 'Ms', 'Dr', 'Khun', 'khun'] as const;

/** Length of the run of spaces at `i` (at least one is needed after a title). */
function spacesAt(text: string, i: number): number {
  let j = i;
  while (text[j] === ' ') j += 1;
  return j - i;
}

/** End of a capitalised Latin word at `i` ("John"), or `i` when there is none. */
function capitalisedWordEnd(text: string, i: number): number {
  const first = text[i];
  if (first === undefined || first < 'A' || first > 'Z') return i;
  let j = i + 1;
  while (isAsciiLetter(text[j])) j += 1;
  return j - i >= 2 ? j : i;
}

/** "คุณ สมชาย", "Mr. John Smith": the name after a title (the title itself stays). */
function replaceTitledNames(text: string): Replaced {
  let out = '';
  let count = 0;
  let i = 0;
  while (i < text.length) {
    const startsWord = !isLetter(text[i - 1]) && text[i - 1] !== '.';
    const thai = startsWord ? THAI_TITLES.find((t) => text.startsWith(t, i)) : undefined;
    const latin =
      startsWord && thai === undefined
        ? LATIN_TITLES.find((t) => text.startsWith(t, i) && !isAsciiLetter(text[i + t.length]))
        : undefined;
    const title = thai ?? latin;
    if (title === undefined) {
      out += text.charAt(i);
      i += 1;
      continue;
    }
    let j = i + title.length;
    if (latin !== undefined && text[j] === '.') j += 1;
    const gap = spacesAt(text, j);
    let end = j + gap;
    if (gap > 0 && thai !== undefined) {
      while (isThaiLetter(text[end])) end += 1;
    } else if (gap > 0) {
      end = capitalisedWordEnd(text, end);
      // A second capitalised word is the surname: "Mr. John Smith".
      const next = end + spacesAt(text, end);
      if (end > j + gap && text[end] === ' ') {
        const surname = capitalisedWordEnd(text, next);
        if (surname > next) end = surname;
      }
    }
    if (gap === 0 || end === j + gap) {
      out += text.slice(i, j);
      i = j;
      continue;
    }
    out += `${text.slice(i, j + gap)}${NAME_PLACEHOLDER}`;
    count += 1;
    i = end;
  }
  return { text: out, count };
}

const HANDLE_CHAR = (char: string | undefined): boolean =>
  isAsciiAlnum(char) || char === '.' || char === '_';

/** "@somchai.p" (not part of a longer token such as an address). */
function replaceHandles(text: string): Replaced {
  let out = '';
  let count = 0;
  let i = 0;
  while (i < text.length) {
    // The previous character as written out: a handle right after a removed one is still one.
    if (text[i] === '@' && !HANDLE_CHAR(out.at(-1))) {
      let j = i + 1;
      while (HANDLE_CHAR(text[j])) j += 1;
      if (j - i - 1 >= 2) {
        out += HANDLE_PLACEHOLDER;
        count += 1;
        i = j;
        continue;
      }
    }
    out += text.charAt(i);
    i += 1;
  }
  return { text: out, count };
}

/**
 * Brand Brain's redactor and the handle scanner, repeated together until neither finds more. An
 * identifier glued to another ("0812345678ไลน์ somchai", "@ployไลน์ somchai") is only recognised
 * once its neighbour became a placeholder, and a chain of them can be any length. Every pass that
 * continues removed at least one item of three or more characters, so the passes are bounded by
 * the text's length; the guard only makes that bound explicit.
 */
function redactIdentifiers(text: string): Replaced {
  let current = text;
  let count = 0;
  const maxPasses = text.length + 1;
  for (let pass = 0; pass < maxPasses; pass += 1) {
    const structured = redactPersonalData(current);
    const structuredFound = Object.values(structured.counts).reduce((sum, n) => sum + n, 0);
    const handles = replaceHandles(structured.text);
    if (structuredFound + handles.count === 0) break;
    current = handles.text;
    count += structuredFound + handles.count;
  }
  return { text: current, count };
}

/**
 * The review text as it may be stored and shown: identifiers, the reviewer's name, titled names
 * and handles replaced by placeholders, with how many were removed.
 */
export function deidentifyReviewText(text: string, reviewerName = ''): DeidentifiedText {
  let current = text;
  let redactedItems = 0;
  // Handles before names: a name inside one ("@pim.official") must not leave the rest behind.
  const steps = [
    redactIdentifiers,
    ...nameParts(reviewerName).map((part) => (value: string) => replacePart(value, part)),
    replaceTitledNames,
  ];
  for (const step of steps) {
    const replaced = step(current);
    current = replaced.text;
    redactedItems += replaced.count;
  }
  return { text: current, redactedItems };
}

/**
 * Whether text carries something that looks personal: a structured identifier or a handle.
 * Replies and requests drafted for the brand must hold none (the brand's own channels are named,
 * never numbered).
 */
export function looksPersonal(text: string): boolean {
  const structured = redactPersonalData(text);
  if (Object.values(structured.counts).some((count) => count > 0)) return true;
  return replaceHandles(text).count > 0;
}
