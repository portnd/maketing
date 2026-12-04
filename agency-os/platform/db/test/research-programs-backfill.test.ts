/**
 * Migration 0032 (ADR 0046) against real data: a database at 0031 with launches in every
 * interesting state, migrated to the latest schema. Each launch becomes a research program with
 * the same id, its briefs become scopes, every research row gains program_id, launch-level gates
 * still pending are cancelled, and a launch past research records the dossier it consumed.
 */
import { uuidV7Generator } from '@agency-os/kernel';
import { startPostgres, withClient, type StartedPostgres } from '@agency-os/testing';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CORE_MIGRATIONS_DIRECTORY, loadMigrations } from '../src/migrations/loader.js';
import type { Migration } from '../src/migrations/migration.js';
import { runMigrations } from '../src/migrations/runner.js';

const LAST_BEFORE_PROGRAMS = 31;
const RESEARCH_TABLES = [
  'keywords',
  'competitors',
  'competitor_gaps',
  'content_opportunities',
  'geo_questions',
  'geo_observations',
  'geo_baselines',
  'performance_runs',
  'research_dossiers',
] as const;

const id = () => uuidV7Generator.next();

interface Seeded {
  readonly tenantId: string;
  /** Launch in research with every artefact and a pending research gate. */
  readonly researching: string;
  readonly pendingApproval: string;
  /** Launch in strategy (research approved with dossier 2). */
  readonly strategy: string;
  /** Launch at research_approved waiting for the client's persona confirmation. */
  readonly personas: string;
  readonly personasApproval: string;
  /** Launch at intake with no brief. */
  readonly intake: string;
}

async function seed(client: pg.ClientBase): Promise<Seeded> {
  const tenantId = id();
  await client.query(`INSERT INTO core.tenants (id, slug, name) VALUES ($1, $2, 'Tenant')`, [
    tenantId,
    `tenant-${tenantId.slice(-8)}`,
  ]);
  const brand = async () => {
    const brandId = id();
    await client.query(`INSERT INTO brand_brain.brands (id, tenant_id, name) VALUES ($1, $2, $3)`, [
      brandId,
      tenantId,
      `Brand ${brandId}`,
    ]);
    return brandId;
  };
  const approval = async (kind: string, subject: string) => {
    const approvalId = id();
    await client.query(
      `INSERT INTO core.approval_requests (id, tenant_id, kind, subject_type, subject_id, requested_by_type, requested_by_id)
       VALUES ($1, $2, $3, 'launch_project', $4, 'agent', 'seed')`,
      [approvalId, tenantId, kind, subject],
    );
    return approvalId;
  };
  const launch = async (
    projectId: string,
    brandId: string,
    stage: string,
    versions: { brief: number; submitted?: number; approved?: number },
  ) => {
    await client.query(
      `INSERT INTO web.launch_projects (id, tenant_id, brand_id, stage, brief_version, approved_brief_version, performance_waiver, created_by_type, created_by_id)
       VALUES ($1, $2, $3, 'intake', $4, NULL, $5, 'user', 'u-1')`,
      [
        projectId,
        tenantId,
        brandId,
        versions.brief,
        stage === 'strategy' ? 'The client forbids measuring its site' : null,
      ],
    );
    for (let version = 1; version <= versions.brief; version += 1) {
      await client.query(
        `INSERT INTO web.launch_briefs (id, tenant_id, project_id, version, goals, audiences, current_site_url, constraints, baseline, created_by_type, created_by_id)
         VALUES ($1, $2, $3, $4, $5, '[{"audience":"b2c","primaryConversion":"booking_request","description":"d"}]', 'https://brand.example/', '{No discounts}', '{"through":"2026-12-01"}', 'user', 'u-1')`,
        [id(), tenantId, projectId, version, [`Goal v${String(version)}`]],
      );
    }
    for (let version = 1; version <= (versions.submitted ?? 0); version += 1) {
      await client.query(
        `INSERT INTO web.research_dossiers (id, tenant_id, project_id, version, content, sha256, created_by_type, created_by_id)
         VALUES ($1, $2, $3, $4, '{}', repeat('b', 64), 'user', 'u-1')`,
        [id(), tenantId, projectId, version],
      );
    }
    await client.query(
      `UPDATE web.launch_projects
          SET stage = $2, approved_brief_version = $3, submitted_dossier_version = $4,
              approved_dossier_version = $5
        WHERE id = $1`,
      [
        projectId,
        stage,
        stage === 'intake' ? null : versions.brief,
        versions.submitted ?? null,
        versions.approved ?? null,
      ],
    );
  };

  const researching = id();
  const researchingBrand = await brand();
  await launch(researching, researchingBrand, 'research', { brief: 2, submitted: 1 });
  const pendingApproval = await approval('web.launch.research_approved', researching);
  await client.query(
    `UPDATE web.launch_projects SET open_gate = 'research_approved', open_approval_id = $2 WHERE id = $1`,
    [researching, pendingApproval],
  );
  // Every research artefact of the researching launch.
  const evidenceId = id();
  await client.query(
    `INSERT INTO insight.evidence (id, tenant_id, brand_id, source_type, method, dataset, excerpt, observed_on, recorded_by_type, recorded_by_id)
     VALUES ($1, $2, $3, 'search_console', 'first_party', 'Search Console 90 days', 'Price queries lead', '2026-12-01', 'system', 'seed')`,
    [evidenceId, tenantId, researchingBrand],
  );
  const competitorId = id();
  const questionId = id();
  const rows: [string, unknown[]][] = [
    [
      `INSERT INTO web.keywords (id, tenant_id, project_id, query, language, intent, cluster, source, recorded_by_type, recorded_by_id)
       VALUES ($1, $2, $3, 'sound bath', 'en', 'local', 'sound bath', 'search_console', 'system', 'seed')`,
      [id(), tenantId, researching],
    ],
    [
      `INSERT INTO web.competitors (id, tenant_id, project_id, name, site_url, host, recorded_by_type, recorded_by_id)
       VALUES ($1, $2, $3, 'Rival', 'https://rival.example/', 'rival.example', 'system', 'seed')`,
      [competitorId, tenantId, researching],
    ],
    [
      `INSERT INTO web.competitor_gaps (id, tenant_id, project_id, competitor_id, topic, page_url, evidence_id, recorded_by_type, recorded_by_id)
       VALUES ($1, $2, $3, $4, 'Prices', 'https://rival.example/prices', $5, 'system', 'seed')`,
      [id(), tenantId, researching, competitorId, evidenceId],
    ],
    [
      `INSERT INTO web.content_opportunities (id, tenant_id, project_id, title, cluster, intent, audience, status, recorded_by_type, recorded_by_id)
       VALUES ($1, $2, $3, 'Prices explained', 'sound bath', 'commercial', 'b2c', 'active', 'system', 'seed')`,
      [id(), tenantId, researching],
    ],
    [
      `INSERT INTO web.geo_questions (id, tenant_id, project_id, question, question_key, language, recorded_by_type, recorded_by_id)
       VALUES ($1, $2, $3, 'Best sound bath?', 'best sound bath?', 'en', 'system', 'seed')`,
      [questionId, tenantId, researching],
    ],
    [
      `INSERT INTO web.geo_observations (id, tenant_id, project_id, question_id, assistant, observed_on, brand_mentioned, recorded_by_type, recorded_by_id)
       VALUES ($1, $2, $3, $4, 'gemini', '2026-12-01', false, 'system', 'seed')`,
      [id(), tenantId, researching, questionId],
    ],
    [
      `INSERT INTO web.geo_baselines (id, tenant_id, project_id, captured_on, summary, recorded_by_type, recorded_by_id)
       VALUES ($1, $2, $3, '2026-12-01', '{}', 'system', 'seed')`,
      [id(), tenantId, researching],
    ],
    [
      `INSERT INTO web.performance_runs (id, tenant_id, project_id, url, strategy, status, requested_by_type, requested_by_id, requested_at)
       VALUES ($1, $2, $3, 'https://brand.example/', 'mobile', 'requested', 'system', 'seed', now())`,
      [id(), tenantId, researching],
    ],
  ];
  for (const [statement, params] of rows) await client.query(statement, params);

  const strategy = id();
  await launch(strategy, await brand(), 'strategy', { brief: 1, submitted: 2, approved: 2 });

  const personas = id();
  await launch(personas, await brand(), 'research_approved', {
    brief: 1,
    submitted: 1,
    approved: 1,
  });
  const personasApproval = await approval('web.launch.personas_confirmed', personas);
  await client.query(
    `UPDATE web.launch_projects SET open_gate = 'personas_confirmed', open_approval_id = $2 WHERE id = $1`,
    [personas, personasApproval],
  );

  const intake = id();
  await launch(intake, await brand(), 'intake', { brief: 0 });

  return { tenantId, researching, pendingApproval, strategy, personas, personasApproval, intake };
}

describe('migration 0032: launch research becomes brand research programs', () => {
  let postgres: StartedPostgres;
  let seeded: Seeded;
  let all: readonly Migration[];

  const query = <T extends object>(sql: string, params: unknown[] = []) =>
    withClient(postgres.adminUrl, async (client) => (await client.query<T>(sql, params)).rows);

  beforeAll(async () => {
    postgres = await startPostgres();
    const loaded = await loadMigrations(CORE_MIGRATIONS_DIRECTORY);
    if (!loaded.ok) throw loaded.error;
    all = loaded.value;
    seeded = await withClient(postgres.adminUrl, async (client) => {
      const before = await runMigrations(
        client,
        all.filter((migration) => migration.version <= LAST_BEFORE_PROGRAMS),
      );
      if (!before.ok) throw before.error;
      const rows = await seed(client);
      const after = await runMigrations(client, all);
      if (!after.ok) throw after.error;
      return rows;
    });
  }, 120_000);

  afterAll(async () => {
    await postgres.stop();
  });

  it('creates one program per launch with the launch id, its stage and dossier versions', async () => {
    const programs = await query<{
      id: string;
      brand_id: string;
      stage: string;
      open_gate: string | null;
      scope_version: string;
      submitted_dossier_version: string | null;
      approved_dossier_version: string | null;
      performance_waiver: string | null;
    }>(
      `SELECT id, brand_id, stage, open_gate, scope_version, submitted_dossier_version,
              approved_dossier_version, performance_waiver
         FROM web.research_programs WHERE tenant_id = $1 ORDER BY id`,
      [seeded.tenantId],
    );
    const launches = await query<{ id: string; brand_id: string }>(
      'SELECT id, brand_id FROM web.launch_projects WHERE tenant_id = $1 ORDER BY id',
      [seeded.tenantId],
    );
    expect(programs.map((row) => [row.id, row.brand_id])).toEqual(
      launches.map((row) => [row.id, row.brand_id]),
    );
    const byId = new Map(programs.map((row) => [row.id, row]));
    expect(byId.get(seeded.researching)).toMatchObject({
      stage: 'collecting',
      open_gate: null,
      scope_version: '2',
      submitted_dossier_version: '1',
      approved_dossier_version: null,
    });
    expect(byId.get(seeded.strategy)).toMatchObject({
      stage: 'approved',
      scope_version: '1',
      approved_dossier_version: '2',
      performance_waiver: 'The client forbids measuring its site',
    });
    expect(byId.get(seeded.personas)).toMatchObject({
      stage: 'approved',
      approved_dossier_version: '1',
    });
    expect(byId.get(seeded.intake)).toMatchObject({ stage: 'collecting', scope_version: '0' });
  });

  it('copies every brief version into the program scopes unchanged', async () => {
    const scopes = await query<{ program_id: string; version: string; goals: string[] }>(
      `SELECT program_id, version, goals FROM web.research_scopes WHERE tenant_id = $1
        ORDER BY program_id, version`,
      [seeded.tenantId],
    );
    const briefs = await query<{ project_id: string; version: string; goals: string[] }>(
      `SELECT project_id, version, goals FROM web.launch_briefs WHERE tenant_id = $1
        ORDER BY project_id, version`,
      [seeded.tenantId],
    );
    expect(scopes.map((row) => [row.program_id, row.version, row.goals])).toEqual(
      briefs.map((row) => [row.project_id, row.version, row.goals]),
    );
    expect(scopes.filter((row) => row.program_id === seeded.researching)).toHaveLength(2);
  });

  it.each(RESEARCH_TABLES)('%s: every row carries program_id = project_id', async (table) => {
    const rows = await query<{ program_id: string | null; project_id: string }>(
      `SELECT program_id, project_id FROM web.${table} WHERE tenant_id = $1`,
      [seeded.tenantId],
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row.program_id).toBe(row.project_id);
  });

  it('cancels pending launch gates and clears them from the launch', async () => {
    const approvals = await query<{ id: string; status: string }>(
      'SELECT id, status FROM core.approval_requests WHERE tenant_id = $1 ORDER BY id',
      [seeded.tenantId],
    );
    expect(Object.fromEntries(approvals.map((row) => [row.id, row.status]))).toEqual({
      [seeded.pendingApproval]: 'cancelled',
      [seeded.personasApproval]: 'cancelled',
    });
    const open = await query<{ count: string }>(
      `SELECT count(*) FROM web.launch_projects WHERE tenant_id = $1 AND open_gate IS NOT NULL`,
      [seeded.tenantId],
    );
    expect(open[0]?.count).toBe('0');
  });

  it('records the consumed dossier on launches past research only', async () => {
    const launches = await query<{
      id: string;
      stage: string;
      research_program_id: string | null;
      research_dossier_version: string | null;
    }>(
      `SELECT id, stage, research_program_id, research_dossier_version
         FROM web.launch_projects WHERE tenant_id = $1`,
      [seeded.tenantId],
    );
    const byId = new Map(launches.map((row) => [row.id, row]));
    expect(byId.get(seeded.strategy)).toMatchObject({
      stage: 'strategy',
      research_program_id: seeded.strategy,
      research_dossier_version: '2',
    });
    expect(byId.get(seeded.personas)).toMatchObject({
      stage: 'research_approved',
      research_program_id: seeded.personas,
      research_dossier_version: '1',
    });
    for (const projectId of [seeded.researching, seeded.intake]) {
      expect(byId.get(projectId)).toMatchObject({
        research_program_id: null,
        research_dossier_version: null,
      });
    }
  });

  it('leaves every new constraint validated', async () => {
    const pending = await query<{ conname: string }>(
      `SELECT conname FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace
        WHERE n.nspname = 'web' AND NOT c.convalidated`,
    );
    expect(pending).toEqual([]);
  });

  it('refuses a research row whose program does not exist', async () => {
    await expect(
      query(
        `INSERT INTO web.keywords (id, tenant_id, program_id, query, language, intent, cluster, source, recorded_by_type, recorded_by_id)
         VALUES ($1, $2, $3, 'x', 'en', 'local', 'x', 'search_console', 'system', 'seed')`,
        [id(), seeded.tenantId, id()],
      ),
    ).rejects.toThrow(/keywords_program_fk/);
  });
});
