/**
 * Runs the marketing analyst golden eval against the real model and a real database, and
 * enforces its threshold.
 *   ANTHROPIC_API_KEY  required; the eval calls the real API and costs money
 *   EVAL_MAX_USD       hard spend cap for the run (default 3)
 * Starts PostgreSQL 17 in a container (Docker), applies the real migrations, seeds the fixture
 * (evals/analyst-fixture.ts) and queries it as agency_agent_reader, exactly like production.
 * Writes reports/evals/analyst.json and, in GitHub Actions, the job summary. Exit code 1 when the
 * gate fails, so CI blocks the merge.
 */
import { createAgentRuntime, createAnthropicGatewayFromOptions } from '@agency-os/agent-runtime';
import { loadConfig, readProcessEnvironment, secretString } from '@agency-os/config';
import {
  CORE_MIGRATIONS_DIRECTORY,
  createDatabase,
  loadMigrations,
  runMigrations,
} from '@agency-os/db';
import {
  checkThreshold,
  createEvalSpendGuard,
  parseDataset,
  renderMarkdown,
  runEval,
} from '@agency-os/evals';
import { systemClock, uuidV7Generator, type TenantId } from '@agency-os/kernel';
import { createLoginRole, startPostgres, withClient } from '@agency-os/testing';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { z } from 'zod';
import { EVAL_BRAND, EVAL_TENANT, seedFixture } from '../evals/analyst-fixture.js';
import {
  expectedSchema,
  grade,
  inputSchema,
  readDataset,
  SUITE,
  THRESHOLD,
} from '../evals/analyst.suite.js';
import { createMarketingAnalyst } from '../src/application/marketing-analyst.js';
import type { BrandId } from '../src/domain/connection.js';
import { runAgentQuery } from '../src/infrastructure/agent-query-runner.js';

const config = loadConfig(
  z.object({
    ANTHROPIC_API_KEY: secretString,
    EVAL_MAX_USD: z.coerce.number().positive().max(50).prefault(3),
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

const postgres = await startPostgres();
try {
  const migrations = await loadMigrations(CORE_MIGRATIONS_DIRECTORY);
  if (!migrations.ok) throw migrations.error;
  await withClient(postgres.adminUrl, async (client) => {
    const report = await runMigrations(client, migrations.value);
    if (!report.ok) throw report.error;
    await seedFixture(client);
  });
  const readerUrl = await createLoginRole(postgres.adminUrl, {
    name: 'analyst_eval_reader',
    password: 'analyst_eval_reader_only',
    memberOf: 'agency_agent_reader',
  });
  const reader = createDatabase({
    connectionString: readerUrl,
    applicationName: 'analyst-eval',
    maxConnections: 4,
    connectionTimeoutMs: 5_000,
    idleTimeoutMs: 1_000,
    statementTimeoutMs: 10_000,
    lockTimeoutMs: 2_000,
    idleInTransactionTimeoutMs: 10_000,
    tls: 'disabled',
  });

  const spend = createEvalSpendGuard(BigInt(Math.round(config.value.EVAL_MAX_USD * 1_000_000)));
  const analyst = createMarketingAnalyst({
    runtime: createAgentRuntime({
      gateway: createAnthropicGatewayFromOptions({
        apiKey: config.value.ANTHROPIC_API_KEY.reveal(),
      }),
      spend,
      clock: systemClock,
      ids: uuidV7Generator,
    }),
    query: (tenantId, sql, options) => runAgentQuery(reader, tenantId, sql, options),
  });

  const report = await runEval({
    suite: SUITE,
    cases: dataset.value,
    concurrency: 4,
    target: async (input) => {
      const result = await analyst.answer({
        tenantId: EVAL_TENANT as TenantId,
        brandId: EVAL_BRAND as BrandId,
        question: input.question,
      });
      if (!result.ok) throw result.error;
      return result.value;
    },
    grade,
  });
  await reader.destroy();

  const decision = checkThreshold(report, THRESHOLD);
  const spentUsd = Number(spend.spentMicros()) / 1_000_000;
  const markdown = `${renderMarkdown(report, decision)}\n\nSpend: USD ${spentUsd.toFixed(4)}\n`;
  mkdirSync('reports/evals', { recursive: true });
  writeFileSync(
    'reports/evals/analyst.json',
    JSON.stringify({ ...report, decision, spentUsd }, null, 2),
  );
  if (config.value.GITHUB_STEP_SUMMARY !== undefined) {
    appendFileSync(config.value.GITHUB_STEP_SUMMARY, markdown);
  }
  console.log(markdown);
  process.exitCode = decision.pass ? 0 : 1;
} finally {
  await postgres.stop();
}
