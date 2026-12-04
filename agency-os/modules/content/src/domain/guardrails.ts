/**
 * The deterministic guardrail check (ACTION_PLAN §3.3, ADR 0037): finds the brand's prohibited
 * claims and avoided terms in a content item and lists the required disclaimers it lacks. Pure
 * functions, no I/O.
 *
 * It is a safety net under the human review, not a claims checker: it only finds the literal
 * phrases the approved Brand Profile lists. Thai has no spaces between words, so Thai terms
 * match anywhere (รักษา inside การรักษา); Latin terms match whole words plus a plural or past
 * suffix (cure, cures, cured; never secure). A false alarm costs a reviewer a glance; a miss can
 * cost the client a fine or an ad account.
 *
 * The brand's claim packs (ADR 0049) add fixed phrases on top of the profile: with
 * `financial_return`, guaranteed payback, zero-bill and guaranteed-return phrases, and any
 * savings, payback or return statement in copy that never frames it as an estimate; with
 * `regulated_finance`, guaranteed and risk-free return phrases. Health has no fixed list here
 * (the profile's prohibited claims and the claims checker cover it).
 */

import { CLAIM_PACK_SEEDS, type ClaimPack } from '@agency-os/onboarding/contract';

/**
 * - `prohibited_claim` / `avoid_term`: a term from the approved profile
 * - `pack_claim`: a phrase the brand's claim pack never allows (ADR 0049)
 * - `unframed_estimate`: a savings, payback or return statement in copy that never says it is an
 *   estimate (`financial_return`)
 */
export const FINDING_KINDS = [
  'prohibited_claim',
  'avoid_term',
  'pack_claim',
  'unframed_estimate',
] as const;
export type FindingKind = (typeof FINDING_KINDS)[number];

export const CHECKED_FIELDS = ['title', 'body', 'hashtags', 'media_notes'] as const;
export type CheckedField = (typeof CHECKED_FIELDS)[number];

/** Findings kept per check; the rest are counted out by `truncated`. */
export const MAX_FINDINGS = 100;

/** One occurrence of a listed term, located in the original (unnormalised) text. */
export interface GuardrailFinding {
  readonly kind: FindingKind;
  /** The term exactly as the Brand Profile lists it. */
  readonly term: string;
  readonly field: CheckedField;
  /** Position in the hashtag list for `hashtags`; null for the other fields. */
  readonly index: number | null;
  /** UTF-16 offsets into the field's text (the hashtag without `#`): [start, end). */
  readonly start: number;
  readonly end: number;
}

/** What the approved Brand Profile says the content must not say, and must say. */
export interface GuardrailRules {
  readonly profileVersion: number;
  readonly prohibitedClaims: readonly string[];
  readonly avoidTerms: readonly string[];
  readonly requiredDisclaimers: readonly string[];
  /** The brand's resolved claim packs (ADR 0049); absent or empty adds nothing. */
  readonly claimPacks?: readonly ClaimPack[];
}

/** Phrases a claim pack never allows, matched in every field (ADR 0049). */
export const PACK_CLAIM_PHRASES: Readonly<Record<ClaimPack, readonly string[]>> = {
  health_wellness: [],
  financial_return: [
    ...CLAIM_PACK_SEEDS.financial_return,
    'รับประกันคืนทุน',
    'คืนทุนชัวร์',
    'ไม่ต้องจ่ายค่าไฟ',
    'ค่าไฟฟรี',
    'การันตีรับซื้อไฟ',
    'free electricity',
    'no electricity bill',
  ],
  regulated_finance: [...CLAIM_PACK_SEEDS.regulated_finance, 'ไม่มีขาดทุน', 'no risk'],
};

/** Savings, payback and return statements that must be framed as estimates (`financial_return`). */
export const ESTIMATE_TOPICS: readonly string[] = [
  'ประหยัด',
  'คืนทุน',
  'ผลตอบแทน',
  'ลดค่าไฟ',
  'savings',
  'payback',
  'roi',
  'return on investment',
  'break even',
];

/** Words that frame a figure as an estimate; one anywhere in the title or body frames the copy. */
export const ESTIMATE_MARKERS: readonly string[] = [
  'ประมาณ',
  'คาดการณ์',
  'คาดว่า',
  'ประเมิน',
  'ขึ้นอยู่กับ',
  'estimate',
  'approximately',
  'approx',
  'around',
  'projected',
  'may vary',
  'depends on',
];

export interface GuardrailCheck {
  readonly profileVersion: number;
  readonly checkedAt: Date;
  readonly findings: readonly GuardrailFinding[];
  /** Required disclaimers that neither the title nor the body contains (warnings). */
  readonly missingDisclaimers: readonly string[];
  /** True when more than {@link MAX_FINDINGS} occurrences were found. */
  readonly truncated: boolean;
}

export interface CheckedContent {
  readonly title: string;
  readonly body: string;
  readonly hashtags: readonly string[];
  readonly mediaNotes: string | null;
}

/** Text in its matching form, with each character's span in the original text. */
export interface NormalizedText {
  readonly text: string;
  /** `starts[i]`, `ends[i]`: UTF-16 span in the original of normalised character `i`. */
  readonly starts: readonly number[];
  readonly ends: readonly number[];
}

// Zero-width characters, soft hyphen and BOM survive copy-paste from PDFs, chats and design
// tools; Thai writers also use the zero-width space as an invisible word break.
const INVISIBLE: ReadonlySet<number> = new Set([
  0x00ad, 0x034f, 0x061c, 0x180e, 0x200b, 0x200c, 0x200d, 0x200e, 0x200f, 0x2060, 0xfeff,
]);
const LATIN_COMBINING = /[̀-ͯ]/g;
const WORD_CHARACTER = /^[\p{L}\p{M}\p{N}]$/u;
const SARA_AA = 'า';
const NIKHAHIT = 'ํ';
const SARA_AM = 'ำ';
const SARA_E = 'เ';
const SARA_AE = 'แ';
const LATIN_SUFFIXES = ['es', 'ed', 's', 'd'] as const;

const isInvisible = (codePoint: number): boolean =>
  INVISIBLE.has(codePoint) ||
  (codePoint < 0x20 && codePoint !== 0x09 && codePoint !== 0x0a && codePoint !== 0x0d) ||
  (codePoint >= 0x7f && codePoint <= 0x9f);
const isThai = (char: string | undefined): boolean =>
  char !== undefined && char >= '฀' && char <= '๿';
const isThaiToneMark = (char: string | undefined): boolean =>
  char !== undefined && char >= '่' && char <= '๋';
const isAsciiWordCharacter = (char: string | undefined): boolean =>
  char !== undefined && ((char >= 'a' && char <= 'z') || (char >= '0' && char <= '9'));

/**
 * The form both terms and text are compared in:
 * - compatibility decomposition (full-width letters, ligatures), Latin accents dropped, lower case
 * - zero-width characters and controls removed
 * - punctuation, symbols and whitespace become one space; spaces between two Thai characters
 *   are dropped (Thai writes phrases without spaces, so "รักษา โรค" reads as "รักษาโรค")
 * - Thai spellings that look identical are unified: SARA AM typed as NIKHAHIT + SARA AA (also
 *   with the tone mark typed in between), and SARA AE typed as two SARA E
 */
export function normalizeForMatching(raw: string): NormalizedText {
  const chars: string[] = [];
  const starts: number[] = [];
  const ends: number[] = [];
  const last = (back = 1): string | undefined => chars[chars.length - back];

  let offset = 0;
  for (const codePoint of raw) {
    const start = offset;
    const end = offset + codePoint.length;
    offset = end;
    if (isInvisible(codePoint.codePointAt(0) ?? 0)) continue;
    const mapped = codePoint.normalize('NFKD').replace(LATIN_COMBINING, '').toLowerCase();
    for (const decomposed of mapped) {
      const char = WORD_CHARACTER.test(decomposed) ? decomposed : ' ';
      if (char === ' ') {
        if (chars.length > 0 && last() !== ' ') {
          chars.push(' ');
          starts.push(start);
          ends.push(end);
        }
        continue;
      }
      // Before the spelling fixes, so text that only lost a space still unifies (idempotence).
      if (isThai(char) && last() === ' ' && isThai(last(2))) {
        chars.pop();
        starts.pop();
        ends.pop();
      }
      if (char === SARA_AA && last() === NIKHAHIT) {
        chars[chars.length - 1] = SARA_AM;
        ends[ends.length - 1] = end;
        continue;
      }
      if (char === SARA_AA && isThaiToneMark(last()) && last(2) === NIKHAHIT) {
        const tone = last() ?? '';
        chars[chars.length - 2] = tone;
        chars[chars.length - 1] = SARA_AM;
        ends[ends.length - 1] = end;
        continue;
      }
      if (char === SARA_E && last() === SARA_E) {
        chars[chars.length - 1] = SARA_AE;
        ends[ends.length - 1] = end;
        continue;
      }
      chars.push(char);
      starts.push(start);
      ends.push(end);
    }
  }
  if (last() === ' ') {
    chars.pop();
    starts.pop();
    ends.pop();
  }
  return { text: chars.join(''), starts, ends };
}

/**
 * Where `needle` (already normalised) occurs in `haystack`, as original-text spans. A needle
 * that starts or ends with a Latin letter or digit must sit on a word boundary there; at the end
 * an English plural or past suffix may follow (s, es, d, ed).
 */
export function findOccurrences(
  haystack: NormalizedText,
  needle: string,
): { readonly start: number; readonly end: number }[] {
  const found: { start: number; end: number }[] = [];
  if (needle.length === 0) return found;
  const text = haystack.text;
  const latinStart = isAsciiWordCharacter(needle[0]);
  const latinEnd = isAsciiWordCharacter(needle[needle.length - 1]);
  for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + 1)) {
    if (latinStart && isAsciiWordCharacter(text[at - 1])) continue;
    let end = at + needle.length;
    if (latinEnd && isAsciiWordCharacter(text[end])) {
      const suffix = LATIN_SUFFIXES.find(
        (candidate) =>
          text.startsWith(candidate, end) && !isAsciiWordCharacter(text[end + candidate.length]),
      );
      if (suffix === undefined) continue;
      end += suffix.length;
    }
    found.push({ start: haystack.starts[at] ?? 0, end: haystack.ends[end - 1] ?? 0 });
  }
  return found;
}

interface Term {
  readonly kind: FindingKind;
  readonly term: string;
  readonly normalized: string;
}

/** Terms in matching form, once per kind; terms that normalise to nothing are skipped. */
function termsOf(rules: GuardrailRules): Term[] {
  const terms: Term[] = [];
  const seen = new Set<string>();
  const add = (kind: FindingKind, list: readonly string[]) => {
    for (const term of list) {
      const normalized = normalizeForMatching(term).text;
      const key = `${kind}:${normalized}`;
      if (normalized.length === 0 || seen.has(key)) continue;
      seen.add(key);
      terms.push({ kind, term, normalized });
    }
  };
  add('prohibited_claim', rules.prohibitedClaims);
  add('avoid_term', rules.avoidTerms);
  for (const pack of rules.claimPacks ?? []) add('pack_claim', PACK_CLAIM_PHRASES[pack]);
  return terms;
}

/** True when the text frames what it says as an estimate somewhere. */
function framedAsEstimate(text: NormalizedText): boolean {
  return ESTIMATE_MARKERS.some(
    (marker) => findOccurrences(text, normalizeForMatching(marker).text).length > 0,
  );
}

interface Located {
  readonly field: CheckedField;
  readonly index: number | null;
  readonly text: string;
}

function locations(content: CheckedContent): Located[] {
  return [
    { field: 'title', index: null, text: content.title },
    { field: 'body', index: null, text: content.body },
    ...content.hashtags.map((tag, index) => ({ field: 'hashtags' as const, index, text: tag })),
    ...(content.mediaNotes === null
      ? []
      : [{ field: 'media_notes' as const, index: null, text: content.mediaNotes }]),
  ];
}

/**
 * Checks a content item against the approved profile's guardrails. Hashtags have no spaces, so
 * a multi-word term is also looked for there without its spaces (#curesinsomnia). Words inside a
 * required disclaimer are not findings. Findings come
 * in reading order (field, hashtag, position); the same term is reported once per occurrence.
 */
export function checkGuardrails(
  content: CheckedContent,
  rules: GuardrailRules,
  checkedAt: Date,
): GuardrailCheck {
  const terms = termsOf(rules);
  const disclaimers = rules.requiredDisclaimers
    .map((disclaimer) => normalizeForMatching(disclaimer).text)
    .filter((normalized) => normalized.length > 0);
  const findings: GuardrailFinding[] = [];
  const checkEstimates =
    (rules.claimPacks ?? []).includes('financial_return') &&
    !framedAsEstimate(normalizeForMatching(`${content.title}\n${content.body}`));
  for (const location of locations(content)) {
    const haystack = normalizeForMatching(location.text);
    // A required disclaimer may itself contain an avoided word ("ไม่ใช่การรักษาทางการแพทย์"
    // contains "รักษา"); inside the disclaimer the brand requires it, so it is not a finding.
    const required = disclaimers.flatMap((disclaimer) => findOccurrences(haystack, disclaimer));
    const insideDisclaimer = (span: { start: number; end: number }) =>
      required.some((outer) => outer.start <= span.start && span.end <= outer.end);
    for (const term of terms) {
      const needle =
        location.field === 'hashtags' ? term.normalized.replaceAll(' ', '') : term.normalized;
      for (const span of findOccurrences(haystack, needle)) {
        if (insideDisclaimer(span)) continue;
        findings.push({
          kind: term.kind,
          term: term.term,
          field: location.field,
          index: location.index,
          ...span,
        });
      }
    }
    if (checkEstimates && (location.field === 'title' || location.field === 'body')) {
      // A topic inside a pack phrase ("การันตีผลตอบแทน") is already reported as that phrase.
      const packSpans = findings.filter(
        (finding) => finding.kind === 'pack_claim' && finding.field === location.field,
      );
      for (const topic of ESTIMATE_TOPICS) {
        for (const span of findOccurrences(haystack, normalizeForMatching(topic).text)) {
          if (insideDisclaimer(span)) continue;
          if (packSpans.some((outer) => outer.start <= span.start && span.end <= outer.end)) {
            continue;
          }
          findings.push({
            kind: 'unframed_estimate',
            term: topic,
            field: location.field,
            index: null,
            ...span,
          });
        }
      }
    }
  }
  const fieldOrder = (field: CheckedField) => CHECKED_FIELDS.indexOf(field);
  findings.sort((a, b) => {
    const differences = [
      fieldOrder(a.field) - fieldOrder(b.field),
      (a.index ?? 0) - (b.index ?? 0),
      a.start - b.start,
      a.end - b.end,
    ];
    return differences.find((difference) => difference !== 0) ?? a.kind.localeCompare(b.kind);
  });

  const published = normalizeForMatching(`${content.title}\n${content.body}`).text;
  const missingDisclaimers = rules.requiredDisclaimers.filter((disclaimer) => {
    const normalized = normalizeForMatching(disclaimer).text;
    return normalized.length > 0 && !published.includes(normalized);
  });

  return {
    profileVersion: rules.profileVersion,
    checkedAt,
    findings: findings.slice(0, MAX_FINDINGS),
    missingDisclaimers,
    truncated: findings.length > MAX_FINDINGS,
  };
}
