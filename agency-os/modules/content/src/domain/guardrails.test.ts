import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  checkGuardrails,
  findOccurrences,
  MAX_FINDINGS,
  normalizeForMatching,
  type CheckedContent,
  type GuardrailRules,
} from './guardrails.js';

const AT = new Date('2026-12-02T03:00:00.000Z');

const rules = (overrides: Partial<GuardrailRules> = {}): GuardrailRules => ({
  profileVersion: 3,
  prohibitedClaims: [],
  avoidTerms: [],
  requiredDisclaimers: [],
  ...overrides,
});

const content = (overrides: Partial<CheckedContent> = {}): CheckedContent => ({
  title: 'Sound bath',
  body: '',
  hashtags: [],
  mediaNotes: null,
  ...overrides,
});

/** The original text a span covers. */
const slice = (text: string, span: { start: number; end: number }) =>
  text.slice(span.start, span.end);

const find = (text: string, term: string) =>
  findOccurrences(normalizeForMatching(text), normalizeForMatching(term).text).map((span) =>
    slice(text, span),
  );

describe('normalizeForMatching', () => {
  it.each([
    ['folds case, full-width letters and Latin accents', 'ＣＵＲＥ Café', 'cure cafe'],
    ['turns punctuation and runs of whitespace into one space', '  heal!!\n\tnow…  ', 'heal now'],
    ['drops zero-width spaces Thai writers use as word breaks', 'รัก​ษา', 'รักษา'],
    ['drops soft hyphens and BOMs', 'cu­re﻿', 'cure'],
    ['drops spaces between Thai characters', 'รักษา  โรค นอน', 'รักษาโรคนอน'],
    ['keeps spaces between Thai and Latin words', 'sound bath ผ่อนคลาย', 'sound bath ผ่อนคลาย'],
    ['unifies SARA AM typed as NIKHAHIT + SARA AA', 'ทํา', 'ทำ'],
    ['unifies SARA AM with the tone mark typed before SARA AA', 'นํ้า', 'น้ำ'],
    ['keeps SARA AM typed after the tone mark', 'น้ํา', 'น้ำ'],
    ['unifies SARA AE typed as two SARA E', 'เเก้', 'แก้'],
    ['removes control characters', 'cu\u0007re', 'cure'],
  ])('%s', (_name, raw, expected) => {
    expect(normalizeForMatching(raw).text).toBe(expected);
  });

  it('maps every normalised character back to its span in the original', () => {
    const raw = 'A​ทํา';
    const normalized = normalizeForMatching(raw);
    expect(normalized.text).toBe('aทำ');
    expect(normalized.starts).toEqual([0, 2, 3]);
    expect(normalized.ends).toEqual([1, 3, 5]);
  });

  it('is empty for text with no letters or digits', () => {
    expect(normalizeForMatching(' !? ​ ').text).toBe('');
  });

  it('is idempotent and keeps spans ordered and inside the original (property)', () => {
    fc.assert(
      fc.property(fc.string({ unit: fc.constantFrom(...'aBc ทําเเ้น​!é1ํา \n'.split('')) }), (raw) => {
        const once = normalizeForMatching(raw);
        expect(normalizeForMatching(once.text).text).toBe(once.text);
        expect(once.starts).toHaveLength(once.text.length);
        for (let i = 0; i < once.text.length; i += 1) {
          const start = once.starts[i] ?? -1;
          const end = once.ends[i] ?? -1;
          expect(start).toBeGreaterThanOrEqual(0);
          expect(end).toBeLessThanOrEqual(raw.length);
          expect(start).toBeLessThan(end);
          expect(start).toBeGreaterThanOrEqual(once.starts[i - 1] ?? 0);
        }
      }),
    );
  });
});

describe('findOccurrences', () => {
  it('finds Thai terms anywhere, since Thai has no word boundaries', () => {
    expect(find('การรักษาด้วยเสียง', 'รักษา')).toEqual(['รักษา']);
  });

  it('finds a Thai phrase split by spaces, line breaks or zero-width spaces', () => {
    expect(find('ช่วยรักษา โรค\nนอนไม่หลับ', 'รักษาโรคนอนไม่หลับ')).toEqual(['รักษา โรค\nนอนไม่หลับ']);
    expect(find('รักษา​โรค', 'รักษาโรค')).toEqual(['รักษา​โรค']);
  });

  it('matches Thai spellings that look identical', () => {
    expect(find('หายขาดทํางานได้', 'ทำงาน')).toEqual(['ทํางาน']);
    expect(find('เเก้ปวดหลัง', 'แก้ปวด')).toEqual(['เเก้ปวด']);
  });

  it('matches Latin terms as whole words, ignoring case and accents', () => {
    expect(find('It CURES you. Secure, curettage, cure-all.', 'cure')).toEqual(['CURES', 'cure']);
    expect(find('Guaranteed résults', 'guaranteed results')).toEqual(['Guaranteed résults']);
  });

  it('accepts a plural or past suffix but not other endings', () => {
    expect(find('heals healed healing healer', 'heal')).toEqual(['heals', 'healed']);
    expect(find('cures cured curing', 'cure')).toEqual(['cures', 'cured']);
    expect(find('treat treats treated treatment', 'treat')).toEqual(['treat', 'treats', 'treated']);
  });

  it('requires the boundary only on the Latin side of a mixed term', () => {
    expect(find('xเสียงบำบัดy', 'เสียงบำบัด')).toEqual(['เสียงบำบัด']);
    expect(find('ลด stress ได้', 'ลด stress')).toEqual(['ลด stress']);
    expect(find('ลด stressful', 'ลด stress')).toEqual([]);
  });

  it('finds overlapping Thai occurrences, never a Latin word inside a longer one', () => {
    expect(find('aaa', 'aa').length).toBe(0);
    expect(find('นอนนอนนอน', 'นอนนอน')).toEqual(['นอนนอน', 'นอนนอน']);
  });

  it('finds nothing for an empty needle', () => {
    expect(findOccurrences(normalizeForMatching('anything'), '')).toEqual([]);
  });

  it('locates every occurrence of a Thai term inserted anywhere (property)', () => {
    const filler = fc.string({ unit: fc.constantFrom(...'ก ข​ab.'.split('')) });
    fc.assert(
      fc.property(filler, filler, (before, after) => {
        const text = `${before}รักษา${after}`;
        const spans = findOccurrences(normalizeForMatching(text), 'รักษา');
        expect(spans.map((span) => slice(text, span))).toContain('รักษา');
        for (const span of spans) {
          expect(normalizeForMatching(slice(text, span)).text).toBe('รักษา');
        }
      }),
    );
  });
});

describe('checkGuardrails', () => {
  it('reports each occurrence with its kind, term as listed, field and offsets', () => {
    const check = checkGuardrails(
      content({
        title: 'รักษาโรคนอนไม่หลับ',
        body: 'Sound bath ที่ช่วยการรักษา',
        hashtags: ['ผ่อนคลาย', 'รักษาโรค'],
        mediaNotes: 'ภาพชามร้องเพื่อรักษา',
      }),
      rules({ prohibitedClaims: ['รักษาโรค'], avoidTerms: ['รักษา'] }),
      AT,
    );
    expect(check.findings).toEqual([
      { kind: 'avoid_term', term: 'รักษา', field: 'title', index: null, start: 0, end: 5 },
      { kind: 'prohibited_claim', term: 'รักษาโรค', field: 'title', index: null, start: 0, end: 8 },
      { kind: 'avoid_term', term: 'รักษา', field: 'body', index: null, start: 21, end: 26 },
      { kind: 'avoid_term', term: 'รักษา', field: 'hashtags', index: 1, start: 0, end: 5 },
      { kind: 'prohibited_claim', term: 'รักษาโรค', field: 'hashtags', index: 1, start: 0, end: 8 },
      { kind: 'avoid_term', term: 'รักษา', field: 'media_notes', index: null, start: 15, end: 20 },
    ]);
    expect(check).toMatchObject({
      profileVersion: 3,
      checkedAt: AT,
      missingDisclaimers: [],
      truncated: false,
    });
  });

  it('looks for multi-word terms in hashtags without their spaces', () => {
    const check = checkGuardrails(
      content({ hashtags: ['CuresInsomnia', 'cures'] }),
      rules({ prohibitedClaims: ['cures insomnia'] }),
      AT,
    );
    expect(check.findings).toEqual([
      {
        kind: 'prohibited_claim',
        term: 'cures insomnia',
        field: 'hashtags',
        index: 0,
        start: 0,
        end: 13,
      },
    ]);
  });

  it('lists the term once per kind and skips terms with nothing to match', () => {
    const check = checkGuardrails(
      content({ body: 'หายขาด' }),
      rules({ prohibitedClaims: ['หายขาด', ' หายขาด ', '!!!'], avoidTerms: ['หายขาด'] }),
      AT,
    );
    expect(check.findings.map((finding) => [finding.kind, finding.term])).toEqual([
      ['avoid_term', 'หายขาด'],
      ['prohibited_claim', 'หายขาด'],
    ]);
  });

  it('warns about required disclaimers the title and body lack, matched loosely', () => {
    const disclaimers = ['ไม่ใช่การรักษาทางการแพทย์', 'Not medical advice.', '***'];
    const missing = checkGuardrails(
      content({ body: 'not  MEDICAL advice', mediaNotes: 'ไม่ใช่การรักษาทางการแพทย์' }),
      rules({ requiredDisclaimers: disclaimers }),
      AT,
    );
    expect(missing.missingDisclaimers).toEqual(['ไม่ใช่การรักษาทางการแพทย์']);
    const present = checkGuardrails(
      content({ title: 'ไม่ใช่ การรักษาทางการแพทย์', body: 'Not medical advice' }),
      rules({ requiredDisclaimers: disclaimers }),
      AT,
    );
    expect(present.missingDisclaimers).toEqual([]);
  });

  it('does not flag an avoided word inside a required disclaimer, only outside it', () => {
    const body = 'ผ่อนคลาย (ไม่ใช่ การรักษาทางการแพทย์) แต่ช่วยรักษาสมดุล';
    const check = checkGuardrails(
      content({ body }),
      rules({ avoidTerms: ['รักษา'], requiredDisclaimers: ['ไม่ใช่การรักษาทางการแพทย์'] }),
      AT,
    );
    expect(check.missingDisclaimers).toEqual([]);
    expect(check.findings.map((finding) => body.slice(finding.start, finding.end))).toEqual([
      'รักษา',
    ]);
    expect(check.findings[0]?.start).toBe(body.lastIndexOf('รักษา'));
  });

  it(`keeps the first ${String(MAX_FINDINGS)} findings and says the rest were cut`, () => {
    const check = checkGuardrails(
      content({ body: 'รักษา '.repeat(MAX_FINDINGS + 5) }),
      rules({ avoidTerms: ['รักษา'] }),
      AT,
    );
    expect(check.findings).toHaveLength(MAX_FINDINGS);
    expect(check.truncated).toBe(true);
  });

  it('passes clean copy with nothing found', () => {
    const check = checkGuardrails(
      content({ body: 'ผ่อนคลายไปกับเสียงชามร้อง 60 นาที' }),
      rules({ prohibitedClaims: ['รักษาโรค'], avoidTerms: ['หายขาด'] }),
      AT,
    );
    expect(check.findings).toEqual([]);
  });

  it('never reports a span whose text does not normalise to the term (property)', () => {
    const term = fc.constantFrom('รักษา', 'cure', 'หายขาด', 'detox');
    const piece = fc.constantFrom('รักษา', 'cures', 'หาย ขาด', 'secure', ' ', 'ผ่อนคลาย', 'Detox!');
    fc.assert(
      fc.property(
        fc.array(piece, { maxLength: 12 }),
        fc.array(term, { maxLength: 4 }),
        (parts, terms) => {
          const body = parts.join('');
          const check = checkGuardrails(content({ body }), rules({ avoidTerms: terms }), AT);
          for (const finding of check.findings) {
            const found = normalizeForMatching(body.slice(finding.start, finding.end)).text;
            expect(found.startsWith(normalizeForMatching(finding.term).text)).toBe(true);
          }
        },
      ),
    );
  });
});
