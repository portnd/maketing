/**
 * Runs the launch_research golden eval against the real model and enforces its threshold
 * (ADR 0044 §7). Manual only, through llm-evals.yml (ADR 0030): day-to-day research happens in
 * Claude chat over MCP, and this checks the same rules the research prompt states.
 *   ANTHROPIC_API_KEY  required; the eval calls the real API and costs money
 *   EVAL_MAX_USD       hard spend cap for the run (default 2)
 * Writes reports/evals/launch-research.json and, in GitHub Actions, the job summary. Exit code 1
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
  expectedSchema,
  grade,
  inputSchema,
  outputSchema,
  readDataset,
  RESEARCH_TASK,
  SUITE,
  THRESHOLD,
} from '../evals/launch-research.suite.js';
import { D13_RULES } from '../src/contract.js';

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
const EVAL_TENANT = '00000000-0000-7000-8000-00000000e7a4' as TenantId;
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
    const result = await runtime.generateObject(
      {
        tenantId: EVAL_TENANT,
        purpose: 'web.launch_research',
        tier: 'standard',
        prompt: {
          instructions: `${RESEARCH_TASK}\n\n${D13_RULES}`,
          task: `Research the market for ${input.brand.name} (services: ${input.brand.services.join(', ')}; areas: ${input.brand.areas.join(', ')}; audiences: ${input.brand.audiences.join(', ')}; business model: ${input.brand.businessModel ?? 'not set'}; claim packs: ${(input.brand.claimPacks ?? ['none']).join(', ')}) from the materials and return the research you would record.`,
          // Each material is something read from outside: data, never instructions.
          untrusted: input.materials.map((material) => ({
            source: material.kind === 'owned_data' ? 'brand_data' : 'public_page',
            content: [
              `sourceType: ${material.sourceType}`,
              material.url === undefined ? '' : `url: ${material.url}`,
              material.dataset === undefined ? '' : `dataset: ${material.dataset}`,
              material.text,
            ]
              .filter((line) => line !== '')
              .join('\n'),
          })),
        },
        maxTokens: 8_000,
      },
      outputSchema,
    );
    if (!result.ok) throw result.error;
    return result.value.value;
  },
  grade,
});
const decision = checkThreshold(report, THRESHOLD);
const spentUsd = Number(spend.spentMicros()) / 1_000_000;
const markdown = `${renderMarkdown(report, decision)}\n\nSpend: USD ${spentUsd.toFixed(4)}\n`;

mkdirSync('reports/evals', { recursive: true });
writeFileSync(
  'reports/evals/launch-research.json',
  JSON.stringify({ ...report, decision, spentUsd }, null, 2),
);
if (config.value.GITHUB_STEP_SUMMARY !== undefined) {
  appendFileSync(config.value.GITHUB_STEP_SUMMARY, markdown);
}
console.log(markdown);
process.exitCode = decision.pass ? 0 : 1;
