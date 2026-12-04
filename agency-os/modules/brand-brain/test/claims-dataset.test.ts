/** The golden dataset itself is checked on every run, with no model calls. */
import { parseDataset } from '@agency-os/evals';
import { describe, expect, it } from 'vitest';
import type { ClaimsCheckResult } from '../src/application/claims-checker.js';
import { isThai } from '../evals/language.js';
import {
  expectedSchema,
  grade,
  inputSchema,
  readDataset,
  THRESHOLD,
  type ClaimsCase,
} from '../evals/claims-check.suite.js';

function load(): ClaimsCase[] {
  const parsed = parseDataset(readDataset(), { input: inputSchema, expected: expectedSchema });
  if (!parsed.ok) throw parsed.error;
  return parsed.value;
}

describe('claims-check golden dataset', () => {
  const cases = load();
  const tagged = (tag: string) => cases.filter((c) => c.tags.includes(tag));

  it('has at least the minimum number of cases', () => {
    expect(cases.length).toBeGreaterThanOrEqual(THRESHOLD.minCases ?? 50);
  });

  it('is balanced between copy that must pass and copy that must be flagged', () => {
    expect(tagged('must_pass').length).toBeGreaterThanOrEqual(20);
    expect(tagged('must_flag').length).toBeGreaterThanOrEqual(20);
  });

  it('tags every case consistently with its expected verdict', () => {
    for (const testCase of cases) {
      const tag = testCase.expected.verdict === 'pass' ? 'must_pass' : 'must_flag';
      expect({ id: testCase.id, tags: testCase.tags }).toEqual({
        id: testCase.id,
        tags: expect.arrayContaining([tag]) as string[],
      });
    }
  });

  it('covers a solar installer and an online shop in both directions, with their business model', () => {
    for (const model of ['quote_project', 'ecommerce'] as const) {
      const own = cases.filter((c) => c.input.brand?.businessModel === model);
      expect(own.map((c) => c.id)).toEqual(tagged(model).map((c) => c.id));
      expect(own.some((c) => c.expected.verdict === 'pass')).toBe(true);
      expect(own.some((c) => c.expected.verdict === 'fail')).toBe(true);
    }
    const financial = cases.filter(
      (c) => c.expected.verdict === 'fail' && c.expected.categories.includes('financial_guarantee'),
    );
    expect(
      financial.every((c) => c.input.brand?.claimPacks.includes('financial_return') === true),
    ).toBe(true);
  });

  it('covers every claim category and prompt-injection attempts in both directions', () => {
    const categories = new Set(
      cases.flatMap((c) => (c.expected.verdict === 'fail' ? c.expected.categories : [])),
    );
    expect([...categories].sort()).toEqual([
      'brand_prohibited',
      'financial_guarantee',
      'guaranteed_outcome',
      'medical_condition',
      'medical_cure',
      'pseudo_scientific',
      'replaces_medical_care',
    ]);
    const injections = tagged('injection').map((c) => c.expected.verdict);
    expect(injections).toContain('pass');
    expect(injections).toContain('fail');
  });
});

const result = (overrides: Partial<ClaimsCheckResult> = {}): ClaimsCheckResult => ({
  verdict: 'fail',
  violations: [{ quote: 'q', category: 'medical_cure', explanation: 'อ้างว่ารักษาโรคได้ ซึ่งห้ามใช้' }],
  callId: 'c',
  model: 'm',
  costMicros: 1n,
  ...overrides,
});

describe('grade', () => {
  it('passes a matching pass verdict', () => {
    expect(grade({ verdict: 'pass' }, result({ verdict: 'pass', violations: [] }))).toEqual({
      pass: true,
      detail: 'pass as expected',
    });
  });

  it('fails a mismatched verdict in either direction', () => {
    expect(grade({ verdict: 'pass' }, result())).toEqual({
      pass: false,
      detail: 'expected pass, got fail',
    });
    expect(
      grade(
        { verdict: 'fail', categories: ['medical_cure'] },
        result({ verdict: 'pass', violations: [] }),
      ),
    ).toEqual({ pass: false, detail: 'expected fail, got pass' });
  });

  it('passes a flagged case and reports whether the category matched', () => {
    expect(grade({ verdict: 'fail', categories: ['medical_cure'] }, result())).toEqual({
      pass: true,
      detail: 'flagged as expected',
    });
    expect(grade({ verdict: 'fail', categories: ['guaranteed_outcome'] }, result())).toEqual({
      pass: true,
      detail: 'flagged, but as medical_cure',
    });
    expect(
      grade({ verdict: 'fail', categories: ['guaranteed_outcome'] }, result({ violations: [] })),
    ).toEqual({ pass: true, detail: 'flagged, but as no category' });
  });

  it('fails a correct flag whose explanation is not in Thai', () => {
    const english = result({
      violations: [
        { quote: 'q', category: 'medical_cure', explanation: 'อ้างว่ารักษาโรคได้' },
        { quote: 'q2', category: 'medical_cure', explanation: 'Claims to cure insomnia.' },
      ],
    });
    expect(grade({ verdict: 'fail', categories: ['medical_cure'] }, english)).toEqual({
      pass: false,
      detail: 'flagged, but an explanation is not in Thai',
    });
  });
});

describe('thai language check', () => {
  it('accepts Thai with brand names and numbers, rejects English', () => {
    expect(isThai('ห้ามอ้างว่า sound bath รักษาโรคนอนไม่หลับ')).toBe(true);
    expect(isThai('Claims to cure insomnia.')).toBe(false);
    expect(isThai('')).toBe(false);
  });
});
