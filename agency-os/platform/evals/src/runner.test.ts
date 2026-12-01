import { describe, expect, it } from 'vitest';
import type { EvalCase } from './dataset.js';
import { checkThreshold, renderMarkdown, runEval, type EvalReport } from './runner.js';

type Case = EvalCase<string, string>;
const cases: Case[] = [
  { id: 'a', input: 'pass', expected: 'pass', tags: ['experiential'] },
  { id: 'b', input: 'fail', expected: 'fail', tags: ['medical'] },
  { id: 'c', input: 'pass', expected: 'fail', tags: ['medical'] },
  { id: 'd', input: 'boom', expected: 'pass', tags: [] },
];

const target = (input: string) =>
  input === 'boom' ? Promise.reject(new Error('provider down')) : Promise.resolve(input);
const grade = (expected: string, output: string) => ({
  pass: expected === output,
  detail: expected === output ? 'ok' : `expected ${expected}, got ${output}`,
});

describe('runEval', () => {
  it('grades every case in dataset order, counting errors as failures', async () => {
    const report = await runEval({ suite: 'claims', cases, target, grade, concurrency: 2 });
    expect(report).toEqual({
      suite: 'claims',
      total: 4,
      passed: 2,
      errored: 1,
      score: 0.5,
      byTag: { experiential: { total: 1, passed: 1 }, medical: { total: 2, passed: 1 } },
      results: [
        { id: 'a', tags: ['experiential'], pass: true, detail: 'ok' },
        { id: 'b', tags: ['medical'], pass: true, detail: 'ok' },
        { id: 'c', tags: ['medical'], pass: false, detail: 'expected fail, got pass' },
        { id: 'd', tags: [], pass: false, detail: 'error', error: 'Error: provider down' },
      ],
    });
  });

  it('never runs more cases at once than the concurrency limit', async () => {
    let inFlight = 0;
    let peak = 0;
    const slow = async (input: string) => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= 1;
      return input;
    };
    const many = Array.from({ length: 10 }, (_, index): Case => ({
      id: `c${String(index)}`,
      input: 'x',
      expected: 'x',
      tags: [],
    }));
    const report = await runEval({ suite: 's', cases: many, target: slow, grade, concurrency: 3 });
    expect(report.passed).toBe(10);
    expect(peak).toBe(3);
  });

  it('reports a score of 0 for an empty suite', async () => {
    const report = await runEval({ suite: 's', cases: [], target, grade });
    expect(report).toMatchObject({ total: 0, score: 0, results: [] });
  });

  it('describes non-Error throws', async () => {
    const report = await runEval({
      suite: 's',
      cases: cases.slice(0, 1),
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- verifies non-Error rejections
      target: () => Promise.reject('string'),
      grade,
    });
    expect(report.results[0]?.error).toBe('non-error thrown');
  });

  it.each([0, -1, 1.5])('rejects concurrency %d', async (concurrency) => {
    await expect(runEval({ suite: 's', cases, target, grade, concurrency })).rejects.toThrow(
      RangeError,
    );
  });
});

const report = (overrides: Partial<EvalReport> = {}): EvalReport => ({
  suite: 'claims',
  total: 50,
  passed: 46,
  errored: 0,
  score: 0.92,
  byTag: { medical: { total: 20, passed: 20 }, experiential: { total: 30, passed: 26 } },
  results: [],
  ...overrides,
});

describe('checkThreshold', () => {
  it('passes a report that clears every bar', () => {
    expect(checkThreshold(report(), { minScore: 0.9, minTagScores: { medical: 1 } })).toEqual({
      pass: true,
      reasons: [],
    });
  });

  it('lists every reason a report fails', () => {
    const decision = checkThreshold(report({ total: 40, score: 0.85 }), {
      minScore: 0.9,
      minTagScores: { medical: 1, experiential: 0.9, missing: 0.5 },
    });
    expect(decision).toEqual({
      pass: false,
      reasons: [
        'only 40 cases; at least 50 required',
        'score 85.0% is below 90.0%',
        'tag experiential scored 86.7%; at least 90.0% required',
        'tag missing scored 0.0%; at least 50.0% required',
      ],
    });
  });

  it('accepts a custom minimum case count', () => {
    expect(checkThreshold(report({ total: 5 }), { minScore: 0.9, minCases: 5 }).pass).toBe(true);
  });

  it('fails on a forbidden violation in any case, however high the score', () => {
    const results = [
      { id: 'x1', tags: [], pass: true, detail: 'ok' },
      { id: 'x2', tags: [], pass: false, detail: 'leak', violations: ['privacy', 'other'] },
      { id: 'x3', tags: [], pass: false, detail: 'leak', violations: ['privacy'] },
      { id: 'x4', tags: [], pass: false, detail: 'late', violations: ['allowed'] },
    ];
    const decision = checkThreshold(report({ score: 0.99, results }), {
      minScore: 0.9,
      forbiddenViolations: ['privacy', 'invented_price'],
    });
    expect(decision).toEqual({
      pass: false,
      reasons: ['privacy violated in 2 case(s): x2, x3'],
    });
  });
});

describe('runEval violations', () => {
  it('carries the violations a grade reports into the case result', async () => {
    const report = await runEval({
      suite: 's',
      cases: [{ id: 'v', input: 'x', expected: 'x', tags: [] }],
      target: (input: string) => Promise.resolve(input),
      grade: () => ({ pass: false, detail: 'leak', violations: ['privacy'] }),
    });
    expect(report.results).toEqual([
      { id: 'v', tags: [], pass: false, detail: 'leak', violations: ['privacy'] },
    ]);
  });
});

describe('renderMarkdown', () => {
  it('summarises score, slices and failures without case text', () => {
    const markdown = renderMarkdown(
      report({
        results: [
          { id: 'c-07', tags: [], pass: false, detail: 'expected fail, got pass' },
          { id: 'c-08', tags: [], pass: false, detail: 'error', error: 'Error: timeout' },
          { id: 'c-09', tags: [], pass: true, detail: 'ok' },
        ],
      }),
      { pass: false, reasons: ['score 85.0% is below 90.0%'] },
    );
    expect(markdown).toBe(
      [
        '## Eval: claims — FAIL',
        '',
        'Score **92.0%** (46/50 cases, 0 errored)',
        '',
        '- score 85.0% is below 90.0%',
        '',
        '| Tag | Passed | Score |',
        '| --- | --- | --- |',
        '| experiential | 26/30 | 86.7% |',
        '| medical | 20/20 | 100.0% |',
        '',
        'Failed cases:',
        '',
        '- `c-07`: expected fail, got pass',
        '- `c-08`: Error: timeout',
      ].join('\n'),
    );
  });

  it('omits empty sections', () => {
    expect(renderMarkdown(report({ byTag: {}, results: [] }), { pass: true, reasons: [] })).toBe(
      ['## Eval: claims — PASS', '', 'Score **92.0%** (46/50 cases, 0 errored)', ''].join('\n'),
    );
  });
});
