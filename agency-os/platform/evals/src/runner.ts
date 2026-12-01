import type { EvalCase } from './dataset.js';

export interface Grade {
  readonly pass: boolean;
  /** Short, content-free explanation for the report, e.g. `expected fail, got pass`. */
  readonly detail: string;
  /**
   * Named hard rules this output broke (e.g. `privacy`), whatever the case's tags. A threshold
   * can forbid them outright, so one leak fails the gate even when the score is high.
   */
  readonly violations?: readonly string[];
}

export interface CaseResult {
  readonly id: string;
  readonly tags: readonly string[];
  readonly pass: boolean;
  readonly detail: string;
  readonly violations?: readonly string[];
  /** Set when the target threw or returned an error; such a case counts as failed. */
  readonly error?: string;
}

export interface SliceScore {
  readonly total: number;
  readonly passed: number;
}

export interface EvalReport {
  readonly suite: string;
  readonly total: number;
  readonly passed: number;
  readonly errored: number;
  /** passed / total, in [0, 1]. */
  readonly score: number;
  readonly byTag: Readonly<Record<string, SliceScore>>;
  /** In dataset order, so two runs can be diffed line by line. */
  readonly results: readonly CaseResult[];
}

export interface RunEvalOptions<I, E, O> {
  readonly suite: string;
  readonly cases: readonly EvalCase<I, E>[];
  /** The system under test. A thrown error fails the case; it does not stop the run. */
  readonly target: (input: I) => Promise<O>;
  readonly grade: (expected: E, output: O) => Grade;
  /** Cases in flight at once; keeps provider rate limits and cost predictable. */
  readonly concurrency?: number;
}

const describeError = (error: unknown): string =>
  error instanceof Error ? `${error.name}: ${error.message}` : 'non-error thrown';

/** Runs every case against the target and grades it. */
export async function runEval<I, E, O>(options: RunEvalOptions<I, E, O>): Promise<EvalReport> {
  const concurrency = options.concurrency ?? 4;
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new RangeError('concurrency must be a positive integer');
  }
  const results: CaseResult[] = Array.from({ length: options.cases.length });
  // One iterator shared by every lane: each case is taken exactly once.
  const queue = options.cases.entries();

  async function lane(): Promise<void> {
    for (const [index, testCase] of queue) {
      const base = { id: testCase.id, tags: testCase.tags };
      try {
        const output = await options.target(testCase.input);
        results[index] = { ...base, ...options.grade(testCase.expected, output) };
      } catch (error) {
        results[index] = { ...base, pass: false, detail: 'error', error: describeError(error) };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, options.cases.length) }, lane));

  const byTag: Record<string, { total: number; passed: number }> = {};
  for (const result of results) {
    for (const tag of result.tags) {
      const slice = (byTag[tag] ??= { total: 0, passed: 0 });
      slice.total += 1;
      if (result.pass) slice.passed += 1;
    }
  }
  const passed = results.filter((result) => result.pass).length;
  return {
    suite: options.suite,
    total: results.length,
    passed,
    errored: results.filter((result) => result.error !== undefined).length,
    score: results.length === 0 ? 0 : passed / results.length,
    byTag,
    results,
  };
}

export interface Threshold {
  /** Minimum overall score in [0, 1], e.g. 0.9 for the claims checker DoD. */
  readonly minScore: number;
  /** ENGINEERING_STANDARDS §6: every agent has at least 50 golden cases. */
  readonly minCases?: number;
  /** Optional per-tag minimum scores, e.g. never miss a medical claim. */
  readonly minTagScores?: Readonly<Record<string, number>>;
  /** Violations no case may report at all, e.g. `privacy`. */
  readonly forbiddenViolations?: readonly string[];
}

export interface GateDecision {
  readonly pass: boolean;
  readonly reasons: readonly string[];
}

const percent = (value: number) => `${(value * 100).toFixed(1)}%`;

/** Decides whether a report clears its threshold, listing every reason it does not. */
export function checkThreshold(report: EvalReport, threshold: Threshold): GateDecision {
  const reasons: string[] = [];
  const minCases = threshold.minCases ?? 50;
  if (report.total < minCases) {
    reasons.push(`only ${String(report.total)} cases; at least ${String(minCases)} required`);
  }
  if (report.score < threshold.minScore) {
    reasons.push(`score ${percent(report.score)} is below ${percent(threshold.minScore)}`);
  }
  for (const [tag, minimum] of Object.entries(threshold.minTagScores ?? {})) {
    const slice = report.byTag[tag];
    const score = slice === undefined || slice.total === 0 ? 0 : slice.passed / slice.total;
    if (score < minimum) {
      reasons.push(`tag ${tag} scored ${percent(score)}; at least ${percent(minimum)} required`);
    }
  }
  for (const violation of threshold.forbiddenViolations ?? []) {
    const cases = report.results
      .filter((result) => result.violations?.includes(violation) === true)
      .map((result) => result.id);
    if (cases.length > 0) {
      reasons.push(`${violation} violated in ${String(cases.length)} case(s): ${cases.join(', ')}`);
    }
  }
  return { pass: reasons.length === 0, reasons };
}

/** A Markdown summary for CI job summaries and PR comments. Contains ids, never case text. */
export function renderMarkdown(report: EvalReport, decision: GateDecision): string {
  const lines = [
    `## Eval: ${report.suite} — ${decision.pass ? 'PASS' : 'FAIL'}`,
    '',
    `Score **${percent(report.score)}** (${String(report.passed)}/${String(report.total)} cases, ${String(report.errored)} errored)`,
    '',
  ];
  if (decision.reasons.length > 0) {
    lines.push(...decision.reasons.map((reason) => `- ${reason}`), '');
  }
  const tags = Object.entries(report.byTag).sort(([a], [b]) => a.localeCompare(b));
  if (tags.length > 0) {
    lines.push('| Tag | Passed | Score |', '| --- | --- | --- |');
    for (const [tag, slice] of tags) {
      lines.push(
        `| ${tag} | ${String(slice.passed)}/${String(slice.total)} | ${percent(slice.passed / slice.total)} |`,
      );
    }
    lines.push('');
  }
  const failures = report.results.filter((result) => !result.pass);
  if (failures.length > 0) {
    lines.push('Failed cases:', '');
    for (const failure of failures) {
      lines.push(`- \`${failure.id}\`: ${failure.error ?? failure.detail}`);
    }
  }
  return lines.join('\n');
}
