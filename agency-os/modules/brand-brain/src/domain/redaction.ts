/**
 * Removes customers' contact and identity numbers from testimonials before they are stored,
 * embedded or sent to a model (PDPA data minimisation; docs/data-catalog.md). Pure functions.
 *
 * Only structured identifiers are redacted: they can be recognised reliably and carry nothing a
 * brand needs. Names are not: Thai has no word boundaries, so "คุณ" + name cannot be told apart
 * from words like "คุณภาพ" by rule; testimonials keep initials only by policy, checked by people.
 *
 * Every scanner is a single left-to-right pass (no backtracking regular expressions), so a
 * hostile 1M-character document costs linear time.
 */

export const REDACTION_KINDS = ['email', 'phone', 'national_id', 'card_number', 'line_id'] as const;
export type RedactionKind = (typeof REDACTION_KINDS)[number];

export const REDACTION_PLACEHOLDERS: Readonly<Record<RedactionKind, string>> = {
  email: '[redacted-email]',
  phone: '[redacted-phone]',
  national_id: '[redacted-id-number]',
  card_number: '[redacted-card-number]',
  line_id: '[redacted-line-id]',
};

export interface RedactionResult {
  readonly text: string;
  /** How many items of each kind were removed; never the items themselves. */
  readonly counts: Readonly<Record<RedactionKind, number>>;
}

interface Span {
  readonly start: number;
  readonly end: number;
  readonly kind: RedactionKind;
}

const isDigit = (char: string | undefined) => char !== undefined && char >= '0' && char <= '9';
const isAsciiAlnum = (char: string | undefined) => char !== undefined && /^[A-Za-z0-9]$/.test(char);
const EMAIL_LOCAL = /^[A-Za-z0-9._%+-]$/;
const EMAIL_DOMAIN = /^[A-Za-z0-9.-]$/;

/** user@example.co.th: grows outwards from each "@" instead of matching from every position. */
function emailSpans(text: string): Span[] {
  const spans: Span[] = [];
  let at = text.indexOf('@');
  let floor = 0;
  while (at !== -1) {
    let start = at;
    while (start > floor && EMAIL_LOCAL.test(text[start - 1] ?? '')) start -= 1;
    let end = at + 1;
    while (end < text.length && EMAIL_DOMAIN.test(text[end] ?? '')) end += 1;
    while (end > at + 1 && (text[end - 1] === '.' || text[end - 1] === '-')) end -= 1;
    const domain = text.slice(at + 1, end);
    const dot = domain.lastIndexOf('.');
    const tld = dot === -1 ? '' : domain.slice(dot + 1);
    if (start < at && dot > 0 && tld.length >= 2 && /^[A-Za-z]+$/.test(tld)) {
      spans.push({ start, end, kind: 'email' });
      floor = end;
    }
    at = text.indexOf('@', Math.max(at + 1, floor));
  }
  return spans;
}

/** Thai national ID: 13 digits, the last a mod-11 check digit over the first 12. */
export function isThaiNationalId(digits: string): boolean {
  if (!/^\d{13}$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i += 1) sum += Number(digits[i]) * (13 - i);
  return (11 - (sum % 11)) % 10 === Number(digits[12]);
}

/** Payment card numbers pass the Luhn check. */
export function passesLuhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i += 1) {
    let digit = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return sum % 10 === 0;
}

function classifyNumber(digits: string, hasPlus: boolean): RedactionKind | undefined {
  // Thai numbers: 0X-XXX-XXXX (9 or 10 digits from a leading 0), or +66 / 66 without the 0.
  if (!hasPlus && digits.startsWith('0') && (digits.length === 9 || digits.length === 10)) {
    return 'phone';
  }
  if (digits.startsWith('66') && (digits.length === 10 || digits.length === 11)) return 'phone';
  if (digits.length === 13 && isThaiNationalId(digits)) return 'national_id';
  if (digits.length >= 13 && digits.length <= 19 && passesLuhn(digits)) return 'card_number';
  return undefined;
}

const NUMBER_SEPARATORS = new Set([' ', '-', '.', '(', ')']);

/**
 * Runs of digits joined by single separators ("081-234-5678", "+66 81 234 5678",
 * "1-2345-67890-12-3"), classified by their digit count. Prices such as "3,800" never qualify:
 * commas end a run and no price has nine or more digits.
 */
function numberSpans(text: string): Span[] {
  const spans: Span[] = [];
  let i = 0;
  while (i < text.length) {
    const startsWithPlus = text[i] === '+' && isDigit(text[i + 1]);
    if (!startsWithPlus && !isDigit(text[i])) {
      i += 1;
      continue;
    }
    // Part of a longer token (an order code, a URL path, a handle like "pim_99"): leave it.
    // A preceding "." is allowed, as in "โทร.081-234-5678".
    if (isAsciiAlnum(text[i - 1]) || text[i - 1] === '_') {
      i += 1;
      continue;
    }
    const start = i;
    if (startsWithPlus) i += 1;
    let digits = '';
    let end = i;
    while (i < text.length) {
      if (isDigit(text[i])) {
        digits += text.charAt(i);
        i += 1;
        end = i;
      } else {
        // Up to two separators between digit groups: "081-234-5678", "(02) 123 4567".
        let gap = 0;
        while (gap < 2 && NUMBER_SEPARATORS.has(text[i + gap] ?? '')) gap += 1;
        if (gap === 0 || !isDigit(text[i + gap])) break;
        i += gap;
      }
    }
    const kind = isAsciiAlnum(text[end]) ? undefined : classifyNumber(digits, startsWithPlus);
    if (kind !== undefined) spans.push({ start, end, kind });
    i = Math.max(end, start + 1);
  }
  return spans;
}

const LINE_LABELS = ['line id', 'lineid', 'line', 'ไอดีไลน์', 'ไลน์ไอดี', 'ไลน์'] as const;
const LINE_ID_CHAR = /^[A-Za-z0-9._-]$/;

/**
 * "LINE: @somchai.p", "ไลน์ somchai_99", "line id somchai": the handle after a LINE label.
 * Only the handle is replaced, so the sentence still reads naturally.
 */
function lineIdSpans(text: string): Span[] {
  const spans: Span[] = [];
  let i = 0;
  while (i < text.length) {
    // Compare slice by slice: lower-casing the whole text can change its length and indexes.
    const label = LINE_LABELS.find(
      (candidate) => text.slice(i, i + candidate.length).toLowerCase() === candidate,
    );
    // A label inside a longer token ("redacted-line-id", "online") is not a label.
    if (label === undefined || LINE_ID_CHAR.test(text.charAt(i - 1))) {
      i += 1;
      continue;
    }
    let j = i + label.length;
    while (j < text.length && (text[j] === ' ' || text[j] === ':' || text[j] === '：')) j += 1;
    const start = j;
    if (text[j] === '@') j += 1;
    const handleStart = j;
    while (j < text.length && j - handleStart < 30 && LINE_ID_CHAR.test(text[j] ?? '')) j += 1;
    const handle = text.slice(handleStart, j);
    const startsWell = isAsciiAlnum(handle[0]);
    // At least 3 characters and not just a word like "official" in "LINE Official Account".
    if (
      startsWell &&
      handle.length >= 3 &&
      !/^(official|oa|account)$/i.test(handle) &&
      !LINE_ID_CHAR.test(text.charAt(j))
    ) {
      spans.push({ start, end: j, kind: 'line_id' });
    }
    i = Math.max(j, i + label.length);
  }
  return spans;
}

/**
 * Replaces every recognised identifier with a placeholder naming its kind. Overlapping matches
 * keep the earliest, longest span (an email's digits are not also a phone number).
 */
export function redactPersonalData(text: string): RedactionResult {
  const spans = [...emailSpans(text), ...lineIdSpans(text), ...numberSpans(text)].sort((a, b) =>
    a.start === b.start ? b.end - a.end : a.start - b.start,
  );
  const counts: Record<RedactionKind, number> = {
    email: 0,
    phone: 0,
    national_id: 0,
    card_number: 0,
    line_id: 0,
  };
  let result = '';
  let cursor = 0;
  for (const span of spans) {
    if (span.start < cursor) continue;
    result += text.slice(cursor, span.start) + REDACTION_PLACEHOLDERS[span.kind];
    counts[span.kind] += 1;
    cursor = span.end;
  }
  return { text: result + text.slice(cursor), counts };
}
