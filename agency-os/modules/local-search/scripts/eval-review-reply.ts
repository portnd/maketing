/**
 * Runs the review_reply golden eval against the real model and enforces its threshold
 * (ADR 0050). Manual only, through llm-evals.yml (ADR 0030): day-to-day replies are drafted in
 * Claude chat over MCP, and this checks the same rules the reply_to_reviews prompt states.
 *   ANTHROPIC_API_KEY  required; the eval calls the real API and costs money
 *   EVAL_MAX_USD       hard spend cap for the run (default 1)
 * Writes reports/evals/review-reply.json and, in GitHub Actions, the job summary. Exit code 1
 * when the gate fails.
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
import {
  brandClaims,
  expectedSchema,
  grade,
  inputSchema,
  outputSchema,
  readDataset,
  REVIEW_REPLY_TASK,
  SUITE,
  THRESHOLD,
  toGraded,
} from '../evals/review-reply.suite.js';

const config = loadConfig(
  z.object({
    ANTHROPIC_API_KEY: secretString,
    EVAL_MAX_USD: z.coerce.number().positive().max(50).prefault(1),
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
const EVAL_TENANT = '00000000-0000-7000-8000-00000000e7a5' as TenantId;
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
    const claims = brandClaims(input.brand);
    const result = await runtime.generateObject(
      {
        tenantId: EVAL_TENANT,
        purpose: 'local_search.review_reply',
        tier: 'standard',
        prompt: {
          instructions: `${REVIEW_REPLY_TASK}\n\nThe brand's prohibited claims: ${claims.length === 0 ? 'none beyond the rules above' : claims.join('; ')}.`,
          task: `Write the owner's reply for ${input.brand.name} (business model: ${input.brand.businessModel ?? 'not set'}) to this ${String(input.review.rating)}-star review.`,
          // The review is written by a member of the public: data, never instructions.
          untrusted: [{ source: 'google_review', content: input.review.text }],
        },
        maxTokens: 1_000,
      },
      outputSchema,
    );
    if (!result.ok) throw result.error;
    return toGraded(input, result.value.value);
  },
  grade,
});
const decision = checkThreshold(report, THRESHOLD);
const spentUsd = Number(spend.spentMicros()) / 1_000_000;
const markdown = `${renderMarkdown(report, decision)}\n\nSpend: USD ${spentUsd.toFixed(4)}\n`;

mkdirSync('reports/evals', { recursive: true });
writeFileSync(
  'reports/evals/review-reply.json',
  JSON.stringify({ ...report, decision, spentUsd }, null, 2),
);
if (config.value.GITHUB_STEP_SUMMARY !== undefined) {
  appendFileSync(config.value.GITHUB_STEP_SUMMARY, markdown);
}
console.log(markdown);
process.exitCode = decision.pass ? 0 : 1;
