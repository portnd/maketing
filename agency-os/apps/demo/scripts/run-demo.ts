/**
 * End-to-end Brand Brain demo on a fictional brand (src/mock-brand.ts), on a throwaway
 * PostgreSQL 17 + pgvector container with the real schema, RLS, budget guard, cost ledger and
 * audit chain. Writes reports/demo/brand-brain-demo.html.
 *
 *   ANTHROPIC_API_KEY  optional: without it, the steps that need Claude are reported as skipped
 *   VOYAGE_API_KEY     optional: without it, embeddings use the offline local-hash-v1 model
 *   DEMO_EMBEDDINGS    auto (default: Voyage when its key is set) | local (force local-hash-v1)
 *   DEMO_MAX_USD       hard monthly budget for the demo tenant (default 3)
 *
 * Keys are read from the environment or agency-os/.env.local (git-ignored); never printed.
 * Document embedding runs inline here; in production the worker runs it through Temporal.
 */
import {
  createAgentRuntime,
  createAnthropicGatewayFromOptions,
  createEmbedder,
  createLedgerSpendGuard,
  createLocalHashEmbeddingGateway,
  createVoyageGateway,
} from '@agency-os/agent-runtime';
import {
  createBrandAnswerer,
  createBrandBrainService,
  createClaimsChecker,
  createKyselyBrandBrainUnitOfWork,
  createProfileExtractor,
  type BrandProfile,
} from '@agency-os/brand-brain';
import { loadConfig, readProcessEnvironment, secretString } from '@agency-os/config';
import {
  CORE_MIGRATIONS_DIRECTORY,
  createDatabase,
  loadMigrations,
  runMigrations,
  type Database,
} from '@agency-os/db';
import {
  systemClock,
  uuidV7Generator,
  type AppError,
  type TenantId,
  type UserId,
} from '@agency-os/kernel';
import { createLoginRole, startPostgres, withClient } from '@agency-os/testing';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import {
  MOCK_BRAND_NAME,
  MOCK_CAPTIONS,
  MOCK_CUSTOMER_QUESTIONS,
  MOCK_DOCUMENTS,
} from '../src/mock-brand.js';
import { renderReport, type DemoAnswer, type DemoClaim, type DemoReport } from '../src/report.js';

const config = loadConfig(
  z.object({
    ANTHROPIC_API_KEY: secretString.optional(),
    VOYAGE_API_KEY: secretString.optional(),
    DEMO_MAX_USD: z.coerce.number().positive().max(20).prefault(3),
    DEMO_EMBEDDINGS: z.enum(['auto', 'local']).prefault('auto'),
  }),
  readProcessEnvironment(),
);
if (!config.ok) {
  console.error('Invalid demo configuration:', config.error.details?.['issues']);
  process.exit(78);
}
const { ANTHROPIC_API_KEY, DEMO_MAX_USD, DEMO_EMBEDDINGS } = config.value;
const VOYAGE_API_KEY = DEMO_EMBEDDINGS === 'local' ? undefined : config.value.VOYAGE_API_KEY;
const capMicros = BigInt(Math.round(DEMO_MAX_USD * 1_000_000));
const reportPath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../reports/demo/brand-brain-demo.html',
);
const step = (message: string) => {
  console.log(`▸ ${message}`);
};
const errors: { step: string; code: string }[] = [];
function unwrap<T>(
  name: string,
  result: { ok: true; value: T } | { ok: false; error: AppError },
): T | undefined {
  if (result.ok) return result.value;
  errors.push({ step: name, code: result.error.code });
  console.warn(`  ✗ ${name}: ${result.error.code} — ${result.error.message}`);
  return undefined;
}

step('Starting PostgreSQL 17 + pgvector (throwaway container) and applying migrations');
const postgres = await startPostgres();
let db: Database | undefined;
try {
  const migrations = await loadMigrations(CORE_MIGRATIONS_DIRECTORY);
  if (!migrations.ok) throw migrations.error;
  await withClient(postgres.adminUrl, async (client) => {
    const report = await runMigrations(client, migrations.value);
    if (!report.ok) throw report.error;
  });
  const appUrl = await createLoginRole(postgres.adminUrl, {
    name: 'agency_app_demo',
    password: 'agency_app_demo',
    memberOf: 'agency_app',
  });

  const tenantId = uuidV7Generator.next<'TenantId'>() as TenantId;
  const creativeDirector = uuidV7Generator.next<'UserId'>() as UserId;
  await withClient(postgres.adminUrl, async (client) => {
    await client.query('INSERT INTO core.tenants (id, slug, name) VALUES ($1, $2, $3)', [
      tenantId,
      'sonora-demo',
      MOCK_BRAND_NAME,
    ]);
    await client.query(
      'INSERT INTO core.users (id, idp_subject, email, display_name) VALUES ($1, $2, $3, $4)',
      [creativeDirector, 'demo|creative-director', 'cd@agency.example', 'Creative Director (demo)'],
    );
    await client.query(
      'INSERT INTO core.memberships (id, tenant_id, user_id, role) VALUES ($1, $2, $3, $4)',
      [uuidV7Generator.next(), tenantId, creativeDirector, 'client_approver'],
    );
    await client.query(
      'INSERT INTO core.tenant_budgets (tenant_id, monthly_cap_micros, currency) VALUES ($1, $2, $3)',
      [tenantId, capMicros.toString(), 'USD'],
    );
  });

  db = createDatabase({
    connectionString: appUrl,
    applicationName: 'agency-os-demo',
    maxConnections: 4,
    connectionTimeoutMs: 5_000,
    idleTimeoutMs: 1_000,
    statementTimeoutMs: 30_000,
    lockTimeoutMs: 5_000,
    idleInTransactionTimeoutMs: 30_000,
    tls: 'disabled',
  });
  const spend = createLedgerSpendGuard(db, uuidV7Generator, systemClock);
  const embeddingModel = VOYAGE_API_KEY === undefined ? 'local-hash-v1' : 'voyage-4';
  const embedder = createEmbedder({
    gateway:
      VOYAGE_API_KEY === undefined
        ? createLocalHashEmbeddingGateway()
        : createVoyageGateway({ apiKey: VOYAGE_API_KEY.reveal() }),
    model: embeddingModel,
    spend,
    clock: systemClock,
    ids: uuidV7Generator,
  });
  const brandBrain = createBrandBrainService({
    uow: createKyselyBrandBrainUnitOfWork(db, uuidV7Generator),
    embedder,
    ids: uuidV7Generator,
    clock: systemClock,
  });
  const actor = { type: 'user' as const, id: creativeDirector };

  step(
    `Creating brand "${MOCK_BRAND_NAME}" and ingesting ${String(MOCK_DOCUMENTS.length)} documents (${embeddingModel})`,
  );
  const brand = await brandBrain.createBrand({ tenantId, actor, name: MOCK_BRAND_NAME });
  if (!brand.ok) throw brand.error;
  const brandId = brand.value.id;
  for (const document of MOCK_DOCUMENTS) {
    const added = unwrap(
      `ingest ${document.title}`,
      await brandBrain.addDocument({ tenantId, brandId, actor, document }),
    );
    if (added)
      unwrap(
        `embed ${document.title}`,
        await brandBrain.embedDocument({ tenantId, documentId: added.document.id }),
      );
  }
  const documents = await withClient(postgres.adminUrl, async (client) => {
    const result = await client.query<{
      title: string;
      kind: string;
      char_count: string;
      chunk_count: string;
      status: string;
      embedding_model: string | null;
    }>(
      `SELECT title, kind, char_count, chunk_count, status, embedding_model
         FROM brand_brain.documents WHERE tenant_id = $1 ORDER BY created_at, id`,
      [tenantId],
    );
    return result.rows.map((row) => ({
      title: row.title,
      kind: row.kind,
      charCount: Number(row.char_count),
      chunkCount: Number(row.chunk_count),
      status: row.status,
      ...(row.embedding_model !== null && { embeddingModel: row.embedding_model }),
    }));
  });

  step('Searching the brand knowledge for each customer question');
  const searches: DemoReport['searches'][number][] = [];
  for (const question of MOCK_CUSTOMER_QUESTIONS) {
    const result = await brandBrain.search({ tenantId, brandId, query: question, limit: 3 });
    const hits = unwrap(`search "${question}"`, result);
    searches.push({
      question,
      ...(!result.ok && { error: result.error.code }),
      hits: (hits ?? []).map((hit) => ({
        documentTitle: hit.documentTitle,
        score: hit.score,
        content: hit.content,
      })),
    });
  }

  let profileSection: DemoReport['profile'];
  let answers: DemoAnswer[] | undefined;
  let claims: DemoClaim[] | undefined;
  if (ANTHROPIC_API_KEY === undefined) {
    step('No ANTHROPIC_API_KEY: skipping profile extraction, answers and claims checks');
  } else {
    const runtime = createAgentRuntime({
      gateway: createAnthropicGatewayFromOptions({ apiKey: ANTHROPIC_API_KEY.reveal() }),
      spend,
      clock: systemClock,
      ids: uuidV7Generator,
    });

    step('Claude drafts the BrandProfile from the documents; the Creative Director approves it');
    let approvedProfile: BrandProfile | undefined;
    const extracted = unwrap(
      'profile extraction',
      await createProfileExtractor({ runtime }).extract({
        tenantId,
        brandName: MOCK_BRAND_NAME,
        documents: MOCK_DOCUMENTS.map((d) => ({ kind: d.kind, title: d.title, text: d.text })),
      }),
    );
    if (extracted) {
      const draft = unwrap(
        'save profile draft',
        await brandBrain.saveProfileDraft({
          tenantId,
          brandId,
          actor: { type: 'agent', id: 'brand_brain.profile_extract' },
          profile: extracted.profile,
        }),
      );
      const approved =
        draft &&
        unwrap(
          'approve profile',
          await brandBrain.approveProfile({
            tenantId,
            brandId,
            version: draft.version,
            approvedBy: creativeDirector,
          }),
        );
      if (approved) {
        approvedProfile = approved.profile;
        profileSection = {
          version: approved.version,
          status: approved.status,
          approvedBy: 'Creative Director (demo)',
          profile: approved.profile,
          costMicros: extracted.costMicros,
        };
      }
    }

    step('Claude answers each customer question from the retrieved brand content');
    const answerer = createBrandAnswerer({ runtime, search: (query) => brandBrain.search(query) });
    answers = [];
    for (const question of MOCK_CUSTOMER_QUESTIONS) {
      const answer = unwrap(
        `answer "${question}"`,
        await answerer.answer({
          tenantId,
          brandId,
          question,
          ...(approvedProfile && { profile: approvedProfile }),
        }),
      );
      if (answer) {
        answers.push({
          question,
          answer: answer.answer,
          needsHuman: answer.needsHuman,
          handoffReason: answer.handoffReason,
          citations: [...new Set(answer.citations.map((hit) => hit.documentTitle))],
          costMicros: answer.call?.costMicros ?? 0n,
        });
      }
    }

    step('Claude checks draft captions against the wellness policy and the brand guardrails');
    const checker = createClaimsChecker({ runtime });
    claims = [];
    for (const copy of MOCK_CAPTIONS) {
      const checked = unwrap(
        'claims check',
        await checker.check({
          tenantId,
          copy,
          ...(approvedProfile && {
            brandProhibitedClaims: approvedProfile.guardrails.prohibitedClaims,
          }),
        }),
      );
      if (checked) {
        claims.push({
          copy,
          verdict: checked.verdict,
          violations: checked.violations,
          costMicros: checked.costMicros,
        });
      }
    }
  }

  step('Reading the cost ledger and audit trail');
  const { costs, audit } = await withClient(postgres.adminUrl, async (client) => {
    const costRows = await client.query<{
      provider: string;
      model: string | null;
      reference_type: string | null;
      requests: number;
      tokens: string;
      amount: string;
    }>(
      `SELECT provider, model, reference_type, count(*)::int AS requests,
              sum(quantity)::bigint::text AS tokens, sum(amount_micros)::text AS amount
         FROM core.cost_entries WHERE tenant_id = $1
        GROUP BY provider, model, reference_type ORDER BY sum(amount_micros) DESC, provider`,
      [tenantId],
    );
    const auditRows = await client.query<{ action: string; count: number }>(
      `SELECT action, count(*)::int AS count FROM core.audit_events WHERE tenant_id = $1
        GROUP BY action ORDER BY min(seq)`,
      [tenantId],
    );
    return {
      costs: costRows.rows.map((row) => ({
        provider: row.provider,
        model: row.model ?? '—',
        referenceType: row.reference_type ?? '—',
        requests: row.requests,
        tokens: Number(row.tokens),
        amountMicros: BigInt(row.amount),
      })),
      audit: auditRows.rows,
    };
  });

  const report: DemoReport = {
    brandName: MOCK_BRAND_NAME,
    generatedAt: new Date(),
    mode: {
      claude: ANTHROPIC_API_KEY === undefined ? 'skipped' : 'live',
      embeddingModel,
      embeddingProvider: VOYAGE_API_KEY === undefined ? 'local' : 'voyage',
    },
    documents,
    searches,
    ...(profileSection && { profile: profileSection }),
    ...(answers && { answers }),
    ...(claims && { claims }),
    costs,
    audit,
    budget: { capMicros, spentMicros: costs.reduce((sum, cost) => sum + cost.amountMicros, 0n) },
    errors,
  };
  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, renderReport(report));
  step(`Report written to ${reportPath}`);
  if (errors.length > 0) process.exitCode = 1;
} finally {
  await db?.destroy();
  await postgres.stop();
}
