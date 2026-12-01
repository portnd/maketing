/**
 * Runs the profile extraction golden eval against the real model (the reasoning tier, as in
 * production) and enforces its threshold.
 *   ANTHROPIC_API_KEY  required; the eval calls the real API and costs money
 *   EVAL_MAX_USD       hard spend cap for the run (default 6: fifty reasoning calls)
 * Writes reports/evals/profile-extract.json and, in GitHub Actions, the job summary.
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
import { systemClock, uuidV7Generator, type TenantId } from '@agency-os/kernel';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { z } from 'zod';
import { createProfileExtractor } from '../src/application/profile-extractor.js';
import {
  expectedSchema,
  grade,
  inputSchema,
  readDataset,
  SUITE,
  THRESHOLD,
} from '../evals/profile-extract.suite.js';

const config = loadConfig(
  z.object({
    ANTHROPIC_API_KEY: secretString,
    EVAL_PROFILE_MAX_USD: z.coerce.number().positive().max(50).prefault(6),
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
const spend = createEvalSpendGuard(
  BigInt(Math.round(config.value.EVAL_PROFILE_MAX_USD * 1_000_000)),
);
const extractor = createProfileExtractor({
  runtime: createAgentRuntime({
    gateway: createAnthropicGatewayFromOptions({ apiKey: config.value.ANTHROPIC_API_KEY.reveal() }),
    spend,
    clock: systemClock,
    ids: uuidV7Generator,
  }),
});

const report = await runEval({
  suite: SUITE,
  cases: dataset.value,
  concurrency: 6,
  target: async (input) => {
    const result = await extractor.extract({ tenantId: EVAL_TENANT, ...input });
    if (!result.ok) throw result.error;
    return result.value.profile;
  },
  grade,
});
const decision = checkThreshold(report, THRESHOLD);
const spentUsd = Number(spend.spentMicros()) / 1_000_000;
const markdown = `${renderMarkdown(report, decision)}\n\nSpend: USD ${spentUsd.toFixed(4)}\n`;

mkdirSync('reports/evals', { recursive: true });
writeFileSync(
  'reports/evals/profile-extract.json',
  JSON.stringify({ ...report, decision, spentUsd }, null, 2),
);
if (config.value.GITHUB_STEP_SUMMARY !== undefined) {
  appendFileSync(config.value.GITHUB_STEP_SUMMARY, markdown);
}
console.log(markdown);
process.exitCode = decision.pass ? 0 : 1;
