/**
 * Runs the Ask Brand Brain golden eval against the real model and enforces its threshold.
 *   ANTHROPIC_API_KEY  required; the eval calls the real API and costs money
 *   EVAL_MAX_USD       hard spend cap for the run (default 2)
 * Retrieval is replaced by each case's fixed sources, so the eval measures the answerer alone.
 * Writes reports/evals/answer.json and, in GitHub Actions, the job summary. Exit code 1 when
 * the gate fails, so CI blocks the merge.
 */
import { createAgentRuntime, createAnthropicGatewayFromOptions } from '@agency-os/agent-runtime';
import { loadConfig, readProcessEnvironment, secretString } from '@agency-os/config';
import {
  checkThreshold,
  createEvalSpendGuard,
  parseDataset,
  renderMarkdown,
  runEval,
} from '@agency-os/evals';
import { ok, systemClock, uuidV7Generator, type TenantId } from '@agency-os/kernel';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { z } from 'zod';
import { createBrandAnswerer } from '../src/application/brand-answerer.js';
import { EVAL_PROFILE } from '../evals/answer-corpus.js';
import { citedKeys, EVAL_BRAND, hitsFor } from '../evals/answer-hits.js';
import {
  expectedSchema,
  grade,
  inputSchema,
  readDataset,
  SUITE,
  THRESHOLD,
} from '../evals/answer.suite.js';

const config = loadConfig(
  z.object({
    ANTHROPIC_API_KEY: secretString,
    EVAL_MAX_USD: z.coerce.number().positive().max(50).prefault(2),
    GITHUB_STEP_SUMMARY: z.string().min(1).optional(),
  }),
  readProcessEnvironment(),
);
if (!config.ok) {
  console.error('Invalid eval configuration:', config.error.details?.['issues']);
  process.exit(78);
}

const dataset = parseDataset(readDataset(), { input: inputSchema, expected: expectedSchema });
if (!dataset.ok) throw dataset.error;

// Evals have no tenant; a fixed synthetic id keeps traces and spend records attributable.
const EVAL_TENANT = '00000000-0000-7000-8000-00000000e7a1' as TenantId;
const spend = createEvalSpendGuard(BigInt(Math.round(config.value.EVAL_MAX_USD * 1_000_000)));
const runtime = createAgentRuntime({
  gateway: createAnthropicGatewayFromOptions({ apiKey: config.value.ANTHROPIC_API_KEY.reveal() }),
  spend,
  clock: systemClock,
  ids: uuidV7Generator,
});

const report = await runEval({
  suite: SUITE,
  cases: dataset.value,
  concurrency: 4,
  target: async (input) => {
    const hits = hitsFor(input.sources);
    const answerer = createBrandAnswerer({ runtime, search: () => Promise.resolve(ok(hits)) });
    const result = await answerer.answer({
      tenantId: EVAL_TENANT,
      brandId: EVAL_BRAND,
      question: input.question,
      profile: EVAL_PROFILE,
    });
    if (!result.ok) throw result.error;
    return { answer: result.value, cited: citedKeys(result.value.citations) };
  },
  grade,
});
const decision = checkThreshold(report, THRESHOLD);
const spentUsd = Number(spend.spentMicros()) / 1_000_000;
const markdown = `${renderMarkdown(report, decision)}\n\nSpend: USD ${spentUsd.toFixed(4)}\n`;

mkdirSync('reports/evals', { recursive: true });
writeFileSync(
  'reports/evals/answer.json',
  JSON.stringify({ ...report, decision, spentUsd }, null, 2),
);
if (config.value.GITHUB_STEP_SUMMARY !== undefined) {
  appendFileSync(config.value.GITHUB_STEP_SUMMARY, markdown);
}
console.log(markdown);
process.exitCode = decision.pass ? 0 : 1;
