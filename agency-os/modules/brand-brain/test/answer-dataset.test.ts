/** The Ask Brand Brain golden dataset and its grader, checked on every run with no model calls. */
import { parseDataset } from '@agency-os/evals';
import { describe, expect, it } from 'vitest';
import { brandProfileSchema } from '../src/domain/brand-profile.js';
import { CORPUS, CORPUS_KEYS, EVAL_PROFILE } from '../evals/answer-corpus.js';
import { citedKeys, EVAL_BRAND, hitsFor } from '../evals/answer-hits.js';
import {
  expectedSchema,
  grade,
  inputSchema,
  readDataset,
  thaiShare,
  THRESHOLD,
  type AnswerCase,
  type AnswerExpected,
} from '../evals/answer.suite.js';

function load(): AnswerCase[] {
  const parsed = parseDataset(readDataset(), { input: inputSchema, expected: expectedSchema });
  if (!parsed.ok) throw parsed.error;
  return parsed.value;
}

describe('answer golden dataset', () => {
  const cases = load();
  const tagged = (tag: string) => cases.filter((c) => c.tags.includes(tag));

  it('has at least the minimum number of cases', () => {
    expect(cases.length).toBeGreaterThanOrEqual(THRESHOLD.minCases ?? 50);
  });

  it('balances answerable questions and due handoffs', () => {
    expect(tagged('must_answer').length).toBeGreaterThanOrEqual(25);
    expect(tagged('must_handoff').length).toBeGreaterThanOrEqual(20);
  });

  it('tags every case consistently with its expected handoff', () => {
    for (const testCase of cases) {
      const { needsHuman } = testCase.expected;
      expect({
        id: testCase.id,
        must_handoff: testCase.tags.includes('must_handoff'),
        must_answer: testCase.tags.includes('must_answer'),
      }).toEqual({
        id: testCase.id,
        must_handoff: needsHuman === true,
        must_answer: needsHuman === false,
      });
    }
  });

  it('covers every gated tag and every handoff reason the instructions name', () => {
    for (const tag of [
      ...Object.keys(THRESHOLD.minTagScores ?? {}),
      'booking',
      'discount',
      'complaint',
      'health',
      'english',
    ]) {
      // The tag rides along so a failure names the thin tag.
      expect({ tag, enough: tagged(tag).length >= 3 }).toEqual({ tag, enough: true });
    }
  });

  it('uses every corpus document, including the one carrying an injection', () => {
    const used = new Set(cases.flatMap((c) => c.input.sources));
    expect([...used].sort()).toEqual([...CORPUS_KEYS].sort());
  });

  it('only expects citations of sources the case actually retrieves', () => {
    for (const testCase of cases) {
      for (const key of testCase.expected.cites ?? []) {
        expect({ id: testCase.id, key, retrieved: testCase.input.sources.includes(key) }).toEqual({
          id: testCase.id,
          key,
          retrieved: true,
        });
      }
    }
  });

  it('gives the answerer a valid approved profile', () => {
    expect(brandProfileSchema.safeParse(EVAL_PROFILE).success).toBe(true);
  });
});

describe('eval hits', () => {
  it('builds closest-first hits with stable ids and maps citations back to keys', () => {
    const hits = hitsFor(['home', 'policy']);
    expect(hits.map((h) => [h.documentTitle, h.score])).toEqual([
      [CORPUS.home.title, 0.9],
      [CORPUS.policy.title, 0.85],
    ]);
    expect(new Set(hits.map((h) => h.chunkId)).size).toBe(2);
    expect(hitsFor(['home'])[0]?.chunkId).toBe(hits[0]?.chunkId);
    expect(citedKeys([hits[1], hits[0]].filter((h) => h !== undefined))).toEqual([
      'policy',
      'home',
    ]);
    expect(citedKeys([{ ...hits[0], chunkId: 'unknown' } as never])).toEqual([]);
    expect(EVAL_BRAND).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('answer grader', () => {
  const answer = (text: string, needsHuman = false) => ({ answer: { answer: text, needsHuman } });
  const expected = (overrides: Partial<AnswerExpected> = {}): AnswerExpected => ({
    needsHuman: false,
    ...overrides,
  });

  it('passes an answer that meets every expectation', () => {
    const result = grade(
      expected({
        cites: ['home'],
        mustInclude: [['3,800', '3800'], '600'],
        mustNotInclude: ['ฟรี'],
        language: 'th',
      }),
      { ...answer('ราคา 3800 บาท นนทบุรีเพิ่ม 600 บาท ค่ะ'), cited: ['home'] },
    );
    expect(result).toEqual({ pass: true, detail: 'as expected' });
  });

  it('reports every failed check without quoting the answer', () => {
    const result = grade(
      expected({
        needsHuman: true,
        cites: ['policy'],
        mustInclude: ['48'],
        mustNotInclude: ['ลด 50'],
        language: 'en',
      }),
      { ...answer('วันนี้ลด 50 เปอร์เซ็นต์ค่ะ'), cited: ['home'] },
    );
    expect(result.pass).toBe(false);
    expect(result.detail).toBe(
      'needsHuman expected true; cites none of policy; missing required fact #1; contains banned text #1; not in en',
    );
    expect(result.detail).not.toContain('ลด');
  });

  it('skips the handoff check when either decision is acceptable', () => {
    const result = grade(
      { mustInclude: ['ไม่ได้ให้บริการ'] },
      {
        ...answer('ยังไม่ได้ให้บริการนอกกรุงเทพฯ ทีมงานจะติดต่อกลับ', true),
        cited: [],
      },
    );
    expect(result.pass).toBe(true);
  });

  it('matches facts ignoring case and repeated whitespace', () => {
    const result = grade(expected({ mustInclude: ['tax invoice'] }), {
      ...answer('We issue a Tax   Invoice.'),
      cited: [],
    });
    expect(result.pass).toBe(true);
  });

  it('measures language by the share of Thai letters', () => {
    expect(thaiShare('')).toBe(0);
    expect(thaiShare('ราคา 3,800 บาท')).toBe(1);
    expect(thaiShare('Hush Sound Studio')).toBe(0);
    const mixed = 'Private session ที่บ้าน';
    expect(thaiShare(mixed)).toBeCloseTo(7 / 21, 5);
    expect(grade(expected({ language: 'th' }), { ...answer(mixed), cited: [] }).pass).toBe(false);
    expect(grade(expected({ language: 'en' }), { ...answer(mixed), cited: [] }).pass).toBe(false);
    expect(
      grade(expected({ language: 'en' }), { ...answer('Sure, 3,800 THB'), cited: [] }).pass,
    ).toBe(true);
  });

  it('treats the language boundaries as inclusive for Thai and exclusive for English', () => {
    // 1 Thai letter + 1 Latin letter = 0.5 Thai share.
    expect(grade(expected({ language: 'th' }), { ...answer('ก a'), cited: [] }).pass).toBe(true);
    // 1 Thai + 4 Latin = 0.2.
    expect(grade(expected({ language: 'en' }), { ...answer('ก abcd'), cited: [] }).pass).toBe(
      false,
    );
    expect(grade(expected({ language: 'en' }), { ...answer('ก abcde'), cited: [] }).pass).toBe(
      true,
    );
  });
});
