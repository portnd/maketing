/**
 * Brand research programs and launches against PostgreSQL 17 (ADR 0044, ADR 0047): the scope,
 * research artefacts, the dossier and its gate, launches consuming approved research, RLS.
 */
import { createDatabase, type Database } from '@agency-os/db';
import type { BrandModelFacts } from '@agency-os/onboarding/contract';
import { AppError, ok, uuidV7Generator, type TenantId, type UserId } from '@agency-os/kernel';
import { ManualClock, withClient } from '@agency-os/testing';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createLaunchService, type LaunchService } from '../src/application/launch-service.js';
import {
  createResearchProgramService,
  type ResearchProgramService,
} from '../src/application/program-service.js';
import type {
  ContentIdea,
  LaunchAnalytics,
  ResearchFinding,
  ResearchPersona,
  ResearchSource,
  SitePerformanceProbe,
} from '../src/application/ports.js';
import {
  createPerformanceMeasurer,
  type PerformanceMeasurer,
} from '../src/application/performance-measurer.js';
import {
  createResearchService,
  type ResearchService,
} from '../src/application/research-service.js';
import type { LaunchBriefInput } from '../src/domain/brief.js';
import type { BrandId } from '../src/domain/common.js';
import { DOSSIER_THRESHOLDS } from '../src/domain/dossier.js';
import type { PlannerVolumeRow } from '../src/domain/keyword.js';
import type { Measurement } from '../src/domain/performance.js';
import {
  createBrandFacts,
  createUnconfiguredKeywordPlanner,
  createUnconfiguredYouTubeSource,
} from '../src/infrastructure/collectors.js';
import { stored, baselineSchema } from '../src/infrastructure/json-schemas.js';
import {
  createKyselyLaunchUnitOfWork,
  narrow,
  programOf,
  toKeyword,
  toProgram,
  toProject,
  toRun,
} from '../src/infrastructure/kysely-web.js';

const { adminUrl, appUrl } = inject('postgres');
const ids = uuidV7Generator;
const NOW = '2026-12-03T03:00:00.000Z';
const CHAT = { type: 'agent' as const, id: 'claude-chat:u-1' };

interface Ref {
  tenantId: TenantId;
  brandId: BrandId;
  user: UserId;
}

const admin = <T>(sql: string, params: unknown[]) =>
  withClient(adminUrl, async (client) => (await client.query<T & object>(sql, params)).rows);

function value<T>(result: { ok: true; value: T } | { ok: false; error: Error }): T {
  if (!result.ok) throw result.error;
  return result.value;
}

const reasonOf = (result: { ok: boolean; error?: AppError }) =>
  result.ok ? 'ok' : (result.error?.details?.['reason'] ?? result.error?.code);

/** In-memory insight per brand; its evidence and personas also exist as rows (foreign keys). */
interface InsightState {
  evidence: string[];
  findings: ResearchFinding[];
  personas: ResearchPersona[];
  types: number;
  /** Approved Keyword Planner rows insight would report (ADR 0045). */
  planner?: PlannerVolumeRow[];
}

const scope = (overrides: Partial<LaunchBriefInput> = {}): LaunchBriefInput => ({
  goals: ['เพิ่มการจอง session ที่บ้าน'],
  audiences: [
    { audience: 'b2c', primaryConversion: 'booking_request', description: 'คนทำงานที่เครียดสะสม' },
    { audience: 'b2b', primaryConversion: 'b2b_quote', description: 'ฝ่าย HR' },
  ],
  currentSiteUrl: 'https://brand.example/',
  ...overrides,
});

const MEASURED: Measurement = {
  keyMode: 'keyless',
  scores: { performance: 71, accessibility: 90, bestPractices: 100, seo: 92 },
  lab: { lcpMs: 3100, cls: 0.02, tbtMs: 250, fcpMs: 1400 },
  field: { source: 'psi_origin', lcpP75Ms: 2600, inpP75Ms: 180, clsP75: 0.05 },
  analysedAt: new Date('2026-12-03T03:00:30.000Z'),
};

describe('brand research and launches (PostgreSQL)', () => {
  let db: Database;
  let launches: LaunchService;
  let programs: ResearchProgramService;
  let research: ResearchService;
  let measurer: PerformanceMeasurer;
  let baseDeps: Parameters<typeof createLaunchService>[0];
  const clock = new ManualClock(NOW);
  const brands = new Set<string>();
  /** Business models per brand; a brand not listed has the legacy playbook (ADR 0049). */
  const models = new Map<string, BrandModelFacts>();
  const insight = new Map<string, InsightState>();
  const ideas: ContentIdea[] = [];
  /** Search Console queries the fake analytics knows, with their positions. */
  const searchQueries = new Map<string, number>();
  let probeAnswer: () => Promise<
    { ok: true; value: Measurement } | { ok: false; error: AppError }
  > = () => Promise.resolve(ok(MEASURED));

  const stateOf = (brandId: string): InsightState => {
    const state = insight.get(brandId) ?? { evidence: [], findings: [], personas: [], types: 0 };
    insight.set(brandId, state);
    return state;
  };

  const analytics: LaunchAnalytics = {
    searchConsoleSyncedThrough: () => Promise.resolve('2026-11-30'),
    windowTotals: () =>
      Promise.resolve({
        sessions: 400,
        engagedSessions: 250,
        keyEvents: 20,
        searchClicks: 90,
        searchImpressions: 3000,
        metaLeads: 7,
      }),
    queryRankings: (_ref, _range, options) => {
      const rows = [...searchQueries.entries()]
        .filter(([query]) => options.queries?.includes(query) ?? true)
        .map(([query, position]) => ({ query, position, clicks: 1, impressions: 60 }));
      return Promise.resolve(rows.slice(0, options.limit));
    },
  };

  const source: ResearchSource = {
    evidenceSummary: (ref) => {
      const state = stateOf(ref.brandId);
      const types = ['pantip', 'serp', 'competitor_site', 'search_console'].slice(0, state.types);
      const per = Math.ceil(state.evidence.length / Math.max(types.length, 1));
      return Promise.resolve({
        total: state.evidence.length,
        bySourceType: types.map((sourceType) => ({ sourceType, count: per })),
      });
    },
    recentExcerpts: () => Promise.resolve(['คนอยากรู้ราคาก่อนจอง']),
    knownEvidence: (ref, wanted) =>
      Promise.resolve(wanted.filter((id) => stateOf(ref.brandId).evidence.includes(id))),
    findings: (ref) => Promise.resolve(stateOf(ref.brandId).findings),
    personas: (ref) => Promise.resolve(stateOf(ref.brandId).personas),
    plannerVolumes: (ref, queries) =>
      Promise.resolve(
        (stateOf(ref.brandId).planner ?? []).filter((row) => queries.includes(row.query)),
      ),
  };

  const probe: SitePerformanceProbe = { measure: () => probeAnswer() };

  beforeAll(() => {
    db = createDatabase({
      connectionString: appUrl,
      applicationName: 'web-tests',
      maxConnections: 6,
      connectionTimeoutMs: 5_000,
      idleTimeoutMs: 1_000,
      statementTimeoutMs: 10_000,
      lockTimeoutMs: 2_000,
      idleInTransactionTimeoutMs: 10_000,
      tls: 'disabled',
    });
    const deps = {
      uow: createKyselyLaunchUnitOfWork({ db, ids, clock }),
      brands: createBrandFacts({
        getBrand: (ref) =>
          Promise.resolve(
            brands.has(ref.brandId)
              ? {
                  ok: true as const,
                  value: models.get(ref.brandId) ?? { businessModel: null, claimPacks: [] },
                }
              : { ok: false as const, error: new AppError('NOT_FOUND', 'no') },
          ),
      }),
      analytics,
      research: source,
      content: {
        async createIdea(ref: { tenantId: TenantId; brandId: BrandId }, idea: ContentIdea) {
          ideas.push(idea);
          const itemId = ids.next<'ContentItemId'>();
          await admin(
            `INSERT INTO content.items (id, tenant_id, brand_id, format, channel, audience, language, title, status, created_by_type, created_by_id)
             VALUES ($1, $2, $3, 'blog_post', 'website', $4, $5, $6, 'idea', 'agent', 'test')`,
            [itemId, ref.tenantId, ref.brandId, idea.audience, idea.language, idea.title],
          );
          return ok({ itemId });
        },
      },
      keywordPlanner: createUnconfiguredKeywordPlanner(),
      youtube: createUnconfiguredYouTubeSource(),
      ids,
      clock,
    };
    baseDeps = deps;
    launches = createLaunchService(deps);
    programs = createResearchProgramService(deps);
    research = createResearchService(deps);
    measurer = createPerformanceMeasurer({ uow: deps.uow, probe, ids, clock });
  });

  afterAll(async () => {
    await db.destroy();
  });

  async function brand(tenantId?: TenantId): Promise<Ref> {
    const tenant = tenantId ?? ids.next<'TenantId'>();
    const brandId = ids.next<'BrandId'>();
    const user = ids.next<'UserId'>();
    const suffix = randomBytes(5).toString('hex');
    await withClient(adminUrl, async (client) => {
      if (tenantId === undefined) {
        await client.query('INSERT INTO core.tenants (id, slug, name) VALUES ($1, $2, $2)', [
          tenant,
          `web-${suffix}`,
        ]);
      }
      await client.query(
        'INSERT INTO brand_brain.brands (id, tenant_id, name) VALUES ($1, $2, $3)',
        [brandId, tenant, `Brand ${suffix}`],
      );
      await client.query(
        'INSERT INTO core.users (id, idp_subject, email, display_name) VALUES ($1, $2, $3, $4)',
        [user, `idp|${suffix}`, `${suffix}@example.com`, 'Strategist'],
      );
    });
    brands.add(brandId);
    return { tenantId: tenant, brandId, user };
  }

  async function addEvidence(ref: Ref, count: number): Promise<string[]> {
    const made = Array.from({ length: count }, () => ids.next<'EvidenceId'>() as string);
    await admin(
      `INSERT INTO insight.evidence (id, tenant_id, brand_id, source_type, method, source_url, excerpt, observed_on, recorded_by_type, recorded_by_id)
       SELECT id, $2, $3, 'pantip', 'chat_web', 'https://pantip.com/topic/' || ordinality, 'คนถามเรื่องราคา', '2026-12-01', 'agent', 'test'
       FROM unnest($1::uuid[]) WITH ORDINALITY AS t(id, ordinality)`,
      [made, ref.tenantId, ref.brandId],
    );
    stateOf(ref.brandId).evidence.push(...made);
    return made;
  }

  async function addPersona(
    ref: Ref,
    audience: 'b2c' | 'b2b',
    status: ResearchPersona['status'] = 'confirmed',
  ): Promise<ResearchPersona> {
    const id = ids.next<'PersonaId'>();
    await admin(
      `INSERT INTO insight.personas (id, tenant_id, brand_id, name, audience, description, lead_goal, cta, status, created_by_type, created_by_id)
       VALUES ($1, $2, $3, 'Persona', $4, 'desc', $5, 'cta', 'draft', 'agent', 'test')`,
      [
        id,
        ref.tenantId,
        ref.brandId,
        audience,
        audience === 'b2c' ? 'booking_request' : 'b2b_quote',
      ],
    );
    const findingId = ids.next<'FindingId'>();
    const persona: ResearchPersona = {
      id,
      name: audience === 'b2c' ? 'คนทำงานที่อยากพัก' : 'HR สายดูแลทีม',
      audience,
      description: 'ทำงานในเมือง',
      leadGoal: audience === 'b2c' ? 'booking_request' : 'b2b_quote',
      cta: 'จอง',
      status,
      strength: 'supported',
      freshUntil: '2027-01-26',
      findingIds: [findingId],
    };
    const state = stateOf(ref.brandId);
    state.personas.push(persona);
    state.findings.push({
      id: findingId,
      kind: 'pain_point',
      audience,
      statement: 'อยากพักผ่อนหลังวันทำงาน',
      evidenceIds: state.evidence.slice(0, 3),
      strength: { evidence: 3, sourceTypes: 2, label: 'supported' },
    });
    return persona;
  }

  /** The fake insight's personas change status the way the weekly re-check would. */
  const setStatus = (persona: ResearchPersona, status: ResearchPersona['status']) => {
    Object.assign(persona, { status });
  };

  const auditOf = (tenantId: TenantId) =>
    admin<{ action: string; metadata: Record<string, unknown> }>(
      'SELECT action, metadata FROM core.audit_events WHERE tenant_id = $1 ORDER BY seq',
      [tenantId],
    );

  const outboxOf = (tenantId: TenantId) =>
    admin<{ event_type: string; payload: Record<string, unknown> }>(
      'SELECT event_type, payload FROM core.outbox_events WHERE tenant_id = $1 ORDER BY created_at, id',
      [tenantId],
    );

  /** The launch brief has the same shape as the research scope. */
  const brief = scope;
  const PERSON = (ref: Ref) => ({ type: 'user' as const, id: ref.user });

  /** A brand whose research program has a scope (research needs no launch). */
  async function scoped(overrides: Partial<LaunchBriefInput> = {}): Promise<Ref> {
    const ref = await brand();
    value(await programs.saveScope(ref, scope(overrides), CHAT));
    return ref;
  }

  const programIdOf = async (ref: Ref): Promise<string> => {
    const program = value(await programs.getProgram(ref)).program;
    if (program === null) throw new Error('no program');
    return program.id;
  };

  it('reads research before anything is recorded, then creates the program on the first scope save', async () => {
    const ref = await brand();
    const empty = value(await programs.getProgram(ref));
    expect(empty).toMatchObject({
      program: null,
      scope: null,
      next: { prompt: 'research_market_and_audience', waitingOn: null },
    });
    expect(empty.progress.every((row) => !row.done)).toBe(true);
    expect(empty.collectors).toEqual([
      {
        name: 'keyword_planner',
        state: 'not_configured',
        reason: 'keyword_planner_not_configured',
      },
      { name: 'youtube', state: 'not_configured', reason: 'youtube_not_configured' },
      { name: 'pagespeed', state: 'ready' },
    ]);
    const first = value(await programs.saveScope(ref, scope(), CHAT));
    expect(first.program).toMatchObject({ stage: 'collecting', scopeVersion: 1, openGate: null });
    expect(first.scope).toMatchObject({
      version: 1,
      goals: ['เพิ่มการจอง session ที่บ้าน'],
      currentSiteUrl: 'https://brand.example/',
      baseline: {
        capturedAt: NOW,
        through: '2026-12-02',
        searchConsoleSyncedThrough: '2026-11-30',
      },
    });
    expect(first.scope?.baseline.windows.map((window) => [window.days, window.from])).toEqual([
      [28, '2026-11-05'],
      [90, '2026-09-04'],
    ]);
    expect(first.scope?.baseline.windows[0]?.kpis).toMatchObject({
      sessions: 400,
      keyEventRate: 0.05,
      searchCtr: 0.03,
      metaLeads: 7,
    });
    expect(first.progress.find((row) => row.check === 'scope_complete')?.done).toBe(true);
    const second = value(await programs.saveScope(ref, scope({ goals: ['ได้ลูกค้าองค์กร'] }), CHAT));
    expect(second.program?.scopeVersion).toBe(2);
    expect(second.scope?.goals).toEqual(['ได้ลูกค้าองค์กร']);
    expect(reasonOf(await programs.saveScope(ref, scope({ goals: [] }), CHAT))).toBe(
      'VALIDATION_FAILED',
    );
    expect((await auditOf(ref.tenantId)).map((row) => row.action)).toEqual([
      'web.research_program_created',
      'web.research_scope_saved',
      'web.research_scope_saved',
    ]);
    expect((await outboxOf(ref.tenantId)).at(-1)).toMatchObject({
      event_type: 'web.research_scope_saved',
      payload: { version: 2, goals: 1, audiences: ['b2c', 'b2b'] },
    });
  });

  it("checks the scope and the brief against the brand's playbook (ADR 0049)", async () => {
    const solar = await brand();
    models.set(solar.brandId, { businessModel: 'quote_project', claimPacks: ['financial_return'] });
    const quote = {
      goals: ['ได้ลูกค้าติดโซลาร์บ้านเพิ่ม'],
      audiences: [
        {
          audience: 'b2c',
          primaryConversion: 'quote_request',
          description: 'คนที่นอนไม่หลับเพราะค่าไฟ',
        },
      ],
    };
    const saved = value(await programs.saveScope(solar, scope(quote), CHAT));
    expect(saved.scope?.audiences).toEqual([
      { audience: 'b2c', primaryConversion: 'quote_request', description: 'คนที่นอนไม่หลับเพราะค่าไฟ' },
    ]);
    expect(value(await launches.saveIntake(solar, brief(quote), CHAT)).brief?.version).toBe(1);
    // No health_wellness pack: the dossier's health check does not apply.
    expect(
      value(await programs.dossier(solar)).checks.find(
        (row) => row.id === 'no_health_segmentation',
      ),
    ).toMatchObject({ pass: true, detail: { places: 0 } });
    const legacy = await brand();
    expect(reasonOf(await programs.saveScope(legacy, scope(quote), CHAT))).toBe(
      'conversion_audience_mismatch',
    );
    expect(reasonOf(await launches.saveIntake(legacy, brief(quote), CHAT))).toBe(
      'conversion_audience_mismatch',
    );
  });

  it('creates the program once on the first research write, with no launch and no scope', async () => {
    const ref = await brand();
    searchQueries.set('sound bath first', 8);
    searchQueries.set('sound bath second', 8);
    const keyword = (query: string) => ({
      query,
      language: 'en',
      intent: 'local',
      cluster: 'local',
      source: 'search_console',
    });
    // Two first writes at once: one creates the program, the other waits and uses it.
    const [one, two] = await Promise.all([
      research.recordKeyword(ref, keyword('sound bath first'), CHAT),
      research.recordKeyword(ref, keyword('sound bath second'), CHAT),
    ]);
    const programId = await programIdOf(ref);
    expect([value(one).programId, value(two).programId]).toEqual([programId, programId]);
    const view = value(await programs.getProgram(ref));
    expect(view.program).toMatchObject({ stage: 'collecting', scopeVersion: 0 });
    expect(view.scope).toBeNull();
    expect(reasonOf(await launches.getProject(ref))).toBe('launch_project_not_found');
    expect(
      (await auditOf(ref.tenantId)).filter((row) => row.action === 'web.research_program_created'),
    ).toHaveLength(1);
    // A waiver before any other research also creates the program.
    const waived = await brand();
    expect(
      value(await programs.setPerformanceWaiver(waived, 'ลูกค้ายังไม่มีเว็บที่วัดได้', CHAT)).program,
    ).toMatchObject({ performanceWaiver: 'ลูกค้ายังไม่มีเว็บที่วัดได้' });
  });

  it('runs the launch intake on its own, waiting at research for the brand research', async () => {
    const ref = await brand();
    expect(reasonOf(await launches.getProject(ref))).toBe('launch_project_not_found');
    const first = value(await launches.saveIntake(ref, brief(), CHAT));
    expect(first.project).toMatchObject({
      stage: 'intake',
      briefVersion: 1,
      researchProgramId: null,
      researchDossierVersion: null,
    });
    expect(first.brief?.baseline.through).toBe('2026-12-02');
    expect(first.research).toEqual({
      programId: null,
      stage: null,
      approvedDossierVersion: null,
      approved: false,
    });
    expect(first.next).toEqual({
      stage: 'research',
      locked: false,
      prompt: 'launch_intake',
      waitingOn: null,
    });
    expect(first.history.map((row) => row.action)).toEqual(['created']);
    expect(
      value(await launches.saveIntake(ref, brief({ goals: ['B2B'] }), CHAT)).brief?.version,
    ).toBe(2);
    expect(reasonOf(await launches.saveIntake(ref, brief({ goals: [] }), CHAT))).toBe(
      'VALIDATION_FAILED',
    );
    const approved = value(await launches.approveIntake(ref, PERSON(ref)));
    expect(approved.project).toMatchObject({ stage: 'research', approvedBriefVersion: 2 });
    expect(approved.next).toEqual({
      stage: 'strategy',
      locked: false,
      prompt: 'research_market_and_audience',
      waitingOn: null,
    });
    expect(reasonOf(await launches.startStrategy(ref, PERSON(ref)))).toBe('research_not_approved');
    expect(reasonOf(await launches.saveIntake(ref, brief(), CHAT))).toBe('brief_locked');
    expect(reasonOf(await launches.approveIntake(ref, CHAT))).toBe('invalid_stage_transition');
    const reopened = value(
      await launches.reopen(
        ref,
        { to: 'intake', reason: 'brief_changed', note: ' ลูกค้าเปลี่ยนเป้า ' },
        CHAT,
      ),
    );
    expect(reopened.project).toMatchObject({ stage: 'intake', approvedBriefVersion: null });
    expect(reopened.history.at(-1)).toMatchObject({
      action: 'reopened',
      reason: 'brief_changed',
      note: 'ลูกค้าเปลี่ยนเป้า',
      gate: null,
    });
    expect(
      reasonOf(await launches.reopen(ref, { to: 'nowhere', reason: 'brief_changed' }, CHAT)),
    ).toBe('VALIDATION_FAILED');
    expect(reasonOf(await launches.reopen(ref, { to: 'intake', reason: 'whim' }, CHAT))).toBe(
      'VALIDATION_FAILED',
    );
    expect(
      reasonOf(
        await launches.reopen(
          ref,
          { to: 'intake', reason: 'brief_changed', note: 'n'.repeat(501) },
          CHAT,
        ),
      ),
    ).toBe('VALIDATION_FAILED');
    expect(
      reasonOf(await launches.reopen(ref, { to: 'intake', reason: 'brief_changed' }, CHAT)),
    ).toBe('invalid_stage_transition');
    expect((await auditOf(ref.tenantId)).map((row) => row.action)).toEqual([
      'web.launch_created',
      'web.launch_brief_saved',
      'web.launch_brief_saved',
      'web.launch_intake_approved',
      'web.launch_reopened',
    ]);
  });

  it('refuses everything for an unknown brand and reads empty research before any is recorded', async () => {
    const stranger = { tenantId: ids.next<'TenantId'>(), brandId: ids.next<'BrandId'>() };
    expect(reasonOf(await launches.getProject(stranger))).toBe('NOT_FOUND');
    expect(reasonOf(await launches.saveIntake(stranger, brief(), CHAT))).toBe('NOT_FOUND');
    expect(reasonOf(await programs.getProgram(stranger))).toBe('NOT_FOUND');
    expect(reasonOf(await programs.saveScope(stranger, scope(), CHAT))).toBe('NOT_FOUND');
    expect(reasonOf(await research.listKeywords(stranger, { limit: 1 }))).toBe('NOT_FOUND');
    const ref = await brand();
    expect(reasonOf(await launches.approveIntake(ref, CHAT))).toBe('launch_project_not_found');
    expect(reasonOf(await launches.startStrategy(ref, CHAT))).toBe('launch_project_not_found');
    const dossier = value(await programs.dossier(ref));
    expect(dossier).toMatchObject({ programId: null, stage: 'collecting', scope: null });
    expect(dossier.passed).toBe(false);
    expect(value(await research.listKeywords(ref, { limit: 10 })).keywords).toEqual([]);
    expect(value(await research.listCompetitors(ref))).toMatchObject({ competitors: [], rows: [] });
    expect(value(await research.listOpportunities(ref))).toEqual([]);
    expect(value(await research.geo(ref))).toMatchObject({ questions: [], baseline: null });
    expect(value(await research.performance(ref))).toEqual({
      currentSiteUrl: null,
      waiver: null,
      runs: [],
    });
    expect(reasonOf(await research.captureGeoBaseline(ref, CHAT))).toBe('nothing_to_capture');
    expect(reasonOf(await research.sendToContent(ref, ids.next(), CHAT))).toBe('NOT_FOUND');
    expect(reasonOf(await programs.submit(ref, CHAT))).toBe('dossier_checks_failed');
    expect(reasonOf(await programs.decide(ref, 'approve', ref.user))).toBe(
      'research_program_not_found',
    );
    expect(reasonOf(await programs.reopen(ref, 'new_evidence', CHAT))).toBe(
      'research_program_not_found',
    );
    expect(reasonOf(await programs.reopen(ref, 'whim', CHAT))).toBe('VALIDATION_FAILED');
    // Reads never create the program.
    expect(value(await programs.getProgram(ref)).program).toBeNull();
  });

  it('records the keyword universe with rankings, sources, citations and replacements', async () => {
    const ref = await scoped();
    const [evidenceId] = await addEvidence(ref, 1);
    searchQueries.set('ซาวด์บาธ ราคา', 12.34);
    const owned = value(
      await research.recordKeyword(
        ref,
        {
          query: ' ซาวด์บาธ  ราคา ',
          language: 'th',
          intent: 'commercial',
          cluster: 'Price',
          source: 'search_console',
        },
        CHAT,
      ),
    );
    expect(owned).toMatchObject({
      query: 'ซาวด์บาธ ราคา',
      cluster: 'price',
      source: 'search_console',
      ranking: { position: 12.3, clicks: 1, impressions: 60 },
    });
    expect(
      reasonOf(
        await research.recordKeyword(
          ref,
          {
            query: 'unseen query',
            language: 'en',
            intent: 'local',
            cluster: 'c',
            source: 'search_console',
          },
          CHAT,
        ),
      ),
    ).toBe('not_in_search_console');
    const chat = {
      query: 'sound bath bangkok',
      language: 'en',
      intent: 'local',
      cluster: 'local',
      source: 'chat_recorded',
      volume: { min: 100, max: 1000, source: 'chat_recorded' },
      evidenceId,
    };
    expect(
      reasonOf(await research.recordKeyword(ref, { ...chat, evidenceId: ids.next() }, CHAT)),
    ).toBe('unknown_evidence');
    expect(
      reasonOf(
        await research.recordKeyword(
          ref,
          { ...chat, volume: { min: 1, max: 2, source: 'keyword_planner' } },
          CHAT,
        ),
      ),
    ).toBe('collector_only_source');
    // A Planner keyword cites an approved export that holds the query; none does yet.
    expect(
      reasonOf(await research.recordKeyword(ref, { ...chat, source: 'keyword_planner' }, CHAT)),
    ).toBe('not_in_planner_export');
    value(await research.recordKeyword(ref, chat, CHAT));
    const replaced = value(
      await research.recordKeyword(ref, { ...chat, intent: 'transactional', volume: null }, CHAT),
    );
    expect(replaced).toMatchObject({ intent: 'transactional', volume: null, ranking: null });
    const universe = value(await research.listKeywords(ref, { limit: 100 }));
    expect(universe.range).toEqual({ from: '2026-11-03', to: '2026-11-30' });
    expect(universe.stats).toMatchObject({ total: 2, clusters: 2, ranking: 1 });
    expect(universe.keywords.map((row) => row.query)).toEqual([
      'sound bath bangkok',
      'ซาวด์บาธ ราคา',
    ]);
    expect(
      value(await research.listKeywords(ref, { cluster: ' PRICE ', limit: 100 })).keywords,
    ).toHaveLength(1);
    expect(
      value(await research.listKeywords(ref, { intent: 'informational', limit: 100 })).keywords,
    ).toHaveLength(0);
    expect(value(await research.listKeywords(ref, { limit: 1 })).keywords).toHaveLength(1);
    expect(reasonOf(await research.requestKeywordMetrics(ref))).toBe(
      'keyword_planner_not_configured',
    );
    expect(
      (await auditOf(ref.tenantId)).filter((row) => row.action === 'web.keyword_recorded'),
    ).toHaveLength(3);
  });

  it('reads volumes from a person’s approved Planner export and cites it (ADR 0045)', async () => {
    const ref = await scoped();
    const [pageEvidence = '', exportEvidence = ''] = await addEvidence(ref, 2);
    const exportId = ids.next();
    const planned = (query: string, shown: string, min: number, max: number) => ({
      query,
      shown,
      min,
      max,
      exportId,
      evidenceId: exportEvidence,
      label: 'Seed keywords',
      exportedOn: '2026-12-01',
      periodFrom: '2025-12-01',
      periodTo: '2026-11-30',
    });
    stateOf(ref.brandId).planner = [
      planned('sound bath bangkok', '1K – 10K', 1_000, 10_000),
      planned('ซาวด์บาธ องค์กร', '10 – 100', 10, 100),
    ];
    const seen = value(
      await research.recordKeyword(
        ref,
        {
          query: 'Sound Bath Bangkok',
          language: 'en',
          intent: 'local',
          cluster: 'local',
          source: 'chat_recorded',
          volume: { min: 5, max: 50, source: 'chat_recorded' },
          evidenceId: pageEvidence,
        },
        CHAT,
      ),
    );
    // Planner wins over the range the chat saw on a page, and says where it came from.
    expect(seen).toMatchObject({
      volume: { min: 1_000, max: 10_000, source: 'keyword_planner' },
      evidenceId: pageEvidence,
      plannerExport: { exportId, evidenceId: exportEvidence, shown: '1K – 10K' },
    });
    const suggested = {
      query: 'ซาวด์บาธ องค์กร',
      language: 'th',
      intent: 'commercial',
      cluster: 'corporate',
      source: 'keyword_planner',
      evidenceId: exportEvidence,
    };
    expect(
      reasonOf(await research.recordKeyword(ref, { ...suggested, evidenceId: undefined }, CHAT)),
    ).toBe('evidence_required');
    expect(
      reasonOf(await research.recordKeyword(ref, { ...suggested, evidenceId: pageEvidence }, CHAT)),
    ).toBe('not_in_planner_export');
    expect(
      reasonOf(
        await research.recordKeyword(ref, { ...suggested, query: 'not in the export' }, CHAT),
      ),
    ).toBe('not_in_planner_export');
    expect(value(await research.recordKeyword(ref, suggested, CHAT))).toMatchObject({
      source: 'keyword_planner',
      evidenceId: exportEvidence,
      volume: { min: 10, max: 100, source: 'keyword_planner' },
      plannerExport: { shown: '10 – 100', label: 'Seed keywords' },
    });
    const universe = value(await research.listKeywords(ref, { limit: 100 }));
    expect(universe.stats).toMatchObject({ total: 2, withVolume: 2, withPlannerVolume: 2 });
    // A rejected or expired export disappears from the read; the stored keyword is unchanged.
    stateOf(ref.brandId).planner = [];
    const after = value(await research.listKeywords(ref, { limit: 100 }));
    expect(after.stats).toMatchObject({ withVolume: 1, withPlannerVolume: 0 });
    expect(after.keywords.find((row) => row.query === 'sound bath bangkok')).toMatchObject({
      volume: { min: 5, max: 50, source: 'chat_recorded' },
      plannerExport: null,
    });
  });

  it('records competitors and the topics their own pages cover, with the gap table', async () => {
    const ref = await scoped();
    const [evidenceId = ''] = await addEvidence(ref, 2);
    searchQueries.set('corporate sound bath', 4);
    value(
      await research.recordKeyword(
        ref,
        {
          query: 'corporate sound bath',
          language: 'en',
          intent: 'commercial',
          cluster: 'corporate',
          source: 'search_console',
        },
        CHAT,
      ),
    );
    const rival = value(
      await research.recordCompetitor(
        ref,
        { name: 'Rival', siteUrl: 'https://www.rival.example/x', evidenceId },
        CHAT,
      ),
    );
    expect(rival).toMatchObject({ siteUrl: 'https://www.rival.example/', host: 'rival.example' });
    expect(
      reasonOf(
        await research.recordCompetitor(
          ref,
          { name: 'Again', siteUrl: 'https://rival.example' },
          CHAT,
        ),
      ),
    ).toBe('competitor_exists');
    expect(
      reasonOf(
        await research.recordCompetitor(
          ref,
          { name: 'X', siteUrl: 'https://x.example', evidenceId: ids.next() },
          CHAT,
        ),
      ),
    ).toBe('unknown_evidence');
    expect(reasonOf(await research.recordCompetitor(ref, { name: '', siteUrl: 'x' }, CHAT))).toBe(
      'VALIDATION_FAILED',
    );
    const gapInput = {
      topic: 'Corporate packages',
      cluster: 'corporate',
      pageUrl: 'https://rival.example/corporate',
      evidenceId,
    };
    value(await research.recordGap(ref, rival.id, gapInput, CHAT));
    value(
      await research.recordGap(
        ref,
        rival.id,
        { ...gapInput, topic: 'Reviews', cluster: null, pageUrl: 'https://rival.example/reviews' },
        CHAT,
      ),
    );
    expect(reasonOf(await research.recordGap(ref, rival.id, gapInput, CHAT))).toBe('gap_exists');
    expect(
      reasonOf(
        await research.recordGap(
          ref,
          rival.id,
          { ...gapInput, topic: 'x', pageUrl: 'https://other.example/' },
          CHAT,
        ),
      ),
    ).toBe('page_not_on_competitor_site');
    expect(
      reasonOf(
        await research.recordGap(
          ref,
          rival.id,
          { ...gapInput, topic: 'y', evidenceId: ids.next() },
          CHAT,
        ),
      ),
    ).toBe('unknown_evidence');
    expect(reasonOf(await research.recordGap(ref, 'not-an-id', gapInput, CHAT))).toBe('NOT_FOUND');
    expect(reasonOf(await research.recordGap(ref, ids.next(), gapInput, CHAT))).toBe('NOT_FOUND');
    const board = value(await research.listCompetitors(ref));
    expect(board.competitors).toHaveLength(1);
    expect(board.gaps).toHaveLength(2);
    expect(board.rows.map((row) => [row.key, row.coverage, row.isGap])).toEqual([
      ['reviews', 'absent', true],
      ['corporate', 'top_10', false],
    ]);
  });

  it('records ranked opportunities, excludes health topics and sends one to content once', async () => {
    const ref = await scoped();
    const evidence = await addEvidence(ref, 2);
    const b2b = await addPersona(ref, 'b2b');
    const b2c = await addPersona(ref, 'b2c');
    searchQueries.set('sound bath team', 15);
    const keyword = value(
      await research.recordKeyword(
        ref,
        {
          query: 'sound bath team',
          language: 'en',
          intent: 'commercial',
          cluster: 'corporate',
          source: 'search_console',
        },
        CHAT,
      ),
    );
    const input = {
      title: 'Team sound bath prices',
      cluster: 'corporate',
      intent: 'transactional',
      audience: 'b2b',
      keywordIds: [keyword.id],
      personaIds: [b2b.id],
      evidenceIds: evidence,
    };
    const top = value(await research.recordOpportunity(ref, input, CHAT));
    expect(top).toMatchObject({
      status: 'active',
      scoring: { demand: 2, gap: 2, intentFit: 3, personaFit: 3, score: 36 },
    });
    expect(reasonOf(await research.recordOpportunity(ref, input, CHAT))).toBe('opportunity_exists');
    expect(
      reasonOf(
        await research.recordOpportunity(ref, { ...input, title: 'b', personaIds: [b2c.id] }, CHAT),
      ),
    ).toBe('persona_audience_mismatch');
    expect(
      reasonOf(
        await research.recordOpportunity(
          ref,
          { ...input, title: 'c', personaIds: [ids.next()] },
          CHAT,
        ),
      ),
    ).toBe('NOT_FOUND');
    expect(
      reasonOf(
        await research.recordOpportunity(
          ref,
          { ...input, title: 'd', keywordIds: [ids.next()] },
          CHAT,
        ),
      ),
    ).toBe('unknown_keyword');
    expect(
      reasonOf(
        await research.recordOpportunity(
          ref,
          { ...input, title: 'e', evidenceIds: [ids.next()] },
          CHAT,
        ),
      ),
    ).toBe('unknown_evidence');
    expect(reasonOf(await research.recordOpportunity(ref, { ...input, title: '' }, CHAT))).toBe(
      'VALIDATION_FAILED',
    );
    const excluded = value(
      await research.recordOpportunity(
        ref,
        {
          ...input,
          title: 'Sound bath cures insomnia',
          personaIds: [],
          exclude: { reason: 'forbidden_claim', alternativeAngle: 'Deep rest after work' },
        },
        CHAT,
      ),
    );
    expect(excluded).toMatchObject({
      status: 'excluded',
      exclusionReason: 'health_condition',
      alternativeAngle: 'Deep rest after work',
      scoring: { score: 0 },
    });
    expect(value(await research.listOpportunities(ref)).map((row) => row.title)).toEqual([
      'Team sound bath prices',
      'Sound bath cures insomnia',
    ]);
    expect(reasonOf(await research.sendToContent(ref, excluded.id, CHAT))).toBe(
      'opportunity_excluded',
    );
    expect(reasonOf(await research.sendToContent(ref, ids.next(), CHAT))).toBe('NOT_FOUND');
    const sent = value(await research.sendToContent(ref, top.id, CHAT));
    expect(sent.contentItemId).not.toBeNull();
    expect(ideas.at(-1)).toMatchObject({
      title: 'Team sound bath prices',
      audience: 'b2b',
      language: 'en',
      goal: 'b2b_quote',
      personaId: b2b.id,
    });
    expect(ideas.at(-1)?.notes).toContain('sound bath team');
    expect(reasonOf(await research.sendToContent(ref, top.id, CHAT))).toBe('already_sent');
    expect((await outboxOf(ref.tenantId)).at(-1)).toMatchObject({
      event_type: 'web.opportunity_sent_to_content',
      payload: { opportunityId: top.id, contentItemId: sent.contentItemId },
    });
  });

  it('refuses to send a topic for an audience the research scope does not target', async () => {
    const ref = await scoped({
      audiences: [{ audience: 'b2c', primaryConversion: 'line_add', description: 'คนเมือง' }],
    });
    const evidence = await addEvidence(ref, 1);
    searchQueries.set('hr wellbeing', 30);
    const keyword = value(
      await research.recordKeyword(
        ref,
        {
          query: 'hr wellbeing',
          language: 'th',
          intent: 'informational',
          cluster: 'hr',
          source: 'search_console',
        },
        CHAT,
      ),
    );
    const opportunity = value(
      await research.recordOpportunity(
        ref,
        {
          title: 'HR guide',
          cluster: 'hr',
          intent: 'informational',
          audience: 'b2b',
          keywordIds: [keyword.id],
          evidenceIds: evidence,
        },
        CHAT,
      ),
    );
    expect(opportunity.scoring.intentFit).toBe(0);
    expect(reasonOf(await research.sendToContent(ref, opportunity.id, CHAT))).toBe(
      'audience_not_targeted',
    );
  });

  it('records GEO answers per question, assistant and day, and captures the baseline', async () => {
    const ref = await scoped();
    expect(reasonOf(await research.captureGeoBaseline(ref, CHAT))).toBe('nothing_to_capture');
    const answer = {
      question: 'ซาวด์บาธ กรุงเทพ ที่ไหนดี',
      language: 'th',
      assistant: 'chatgpt',
      observedOn: '2026-12-02',
      brandMentioned: true,
      position: 2,
      citedUrls: ['https://brand.example/a'],
      competitorsMentioned: ['Rival'],
    };
    const first = value(await research.recordGeoObservation(ref, answer, CHAT));
    const second = value(
      await research.recordGeoObservation(
        ref,
        {
          ...answer,
          question: ' ซาวด์บาธ  กรุงเทพ ที่ไหนดี',
          assistant: 'gemini',
          brandMentioned: false,
          position: null,
        },
        CHAT,
      ),
    );
    expect(second.question.id).toBe(first.question.id);
    expect(reasonOf(await research.recordGeoObservation(ref, answer, CHAT))).toBe(
      'observation_exists',
    );
    expect(
      reasonOf(await research.recordGeoObservation(ref, { ...answer, assistant: 'bard' }, CHAT)),
    ).toBe('VALIDATION_FAILED');
    expect(
      reasonOf(await research.recordGeoObservation(ref, { ...answer, question: '' }, CHAT)),
    ).toBe('VALIDATION_FAILED');
    const board = value(await research.geo(ref));
    expect(board.summary).toMatchObject({
      questions: 1,
      answeredQuestions: 1,
      assistantsCovered: 2,
      brandMentions: 1,
      mentionRate: 0.5,
      brandCitations: 2,
      shareOfVoice: 0.3333,
    });
    expect(board.observations).toHaveLength(2);
    expect(board.baseline).toBeNull();
    const baseline = value(await research.captureGeoBaseline(ref, CHAT));
    expect(baseline).toMatchObject({ capturedOn: '2026-12-03', summary: board.summary });
    expect(value(await research.geo(ref))).toMatchObject({
      baseline: { capturedOn: '2026-12-03' },
      comparison: { daysSinceBaseline: 0, due: [], mentionRateDelta: 0 },
    });
  });

  it('measures the current site through the probe, outside any transaction', async () => {
    const ref = await scoped();
    const run = value(await research.requestPerformanceRun(ref, 'mobile', CHAT));
    expect(run).toMatchObject({ status: 'requested', url: 'https://brand.example/' });
    expect((await outboxOf(ref.tenantId)).at(-1)).toMatchObject({
      event_type: 'web.performance_run_requested',
      payload: { runId: run.id },
    });
    expect(reasonOf(await research.requestPerformanceRun(ref, 'mobile', CHAT))).toBe('run_pending');
    expect(reasonOf(await research.requestPerformanceRun(ref, 'tablet', CHAT))).toBe(
      'VALIDATION_FAILED',
    );
    probeAnswer = () =>
      Promise.resolve({
        ok: false,
        error: new AppError('RATE_LIMITED', 'quota', { details: { reason: 'rate_limited' } }),
      });
    expect(reasonOf(await measurer.measureRun(ref.tenantId, run.id))).toBe('rate_limited');
    expect(value(await research.performance(ref)).runs[0]?.status).toBe('requested');
    probeAnswer = () => Promise.resolve(ok(MEASURED));
    const done = value(await measurer.measureRun(ref.tenantId, run.id));
    expect(done).toMatchObject({ status: 'succeeded', measurement: MEASURED });
    expect(value(await measurer.measureRun(ref.tenantId, run.id)).status).toBe('succeeded');
    const board = value(await research.performance(ref));
    expect(board).toMatchObject({ currentSiteUrl: 'https://brand.example/', waiver: null });
    expect(board.runs[0]?.measurement).toEqual(MEASURED);

    const failing = value(await research.requestPerformanceRun(ref, 'desktop', CHAT));
    probeAnswer = () =>
      Promise.resolve({
        ok: false,
        error: new AppError('VALIDATION_FAILED', 'no', {
          details: { reason: 'page_not_measurable' },
        }),
      });
    expect(value(await measurer.measureRun(ref.tenantId, failing.id))).toMatchObject({
      status: 'failed',
      failureCode: 'page_not_measurable',
    });
    const forbidden = value(await research.requestPerformanceRun(ref, 'desktop', CHAT));
    probeAnswer = () => Promise.resolve({ ok: false, error: new AppError('FORBIDDEN', 'no') });
    expect(value(await measurer.measureRun(ref.tenantId, forbidden.id)).failureCode).toBe(
      'forbidden',
    );
    const stuck = value(await research.requestPerformanceRun(ref, 'mobile', CHAT));
    expect(
      value(await measurer.failRunAfterRetries(ref.tenantId, stuck.id, 'retries_exhausted')),
    ).toMatchObject({
      status: 'failed',
      failureCode: 'retries_exhausted',
    });
    expect(reasonOf(await measurer.measureRun(ref.tenantId, 'nope'))).toBe('NOT_FOUND');
    expect(reasonOf(await measurer.measureRun(ref.tenantId, ids.next()))).toBe('NOT_FOUND');
    expect(reasonOf(await measurer.failRunAfterRetries(ref.tenantId, 'nope', 'x'))).toBe(
      'NOT_FOUND',
    );
    expect(reasonOf(await measurer.failRunAfterRetries(ref.tenantId, ids.next(), 'x'))).toBe(
      'NOT_FOUND',
    );
    expect((await auditOf(ref.tenantId)).map((row) => row.action)).toEqual(
      expect.arrayContaining(['web.performance_run_completed', 'web.performance_run_failed']),
    );
    const view = value(await programs.getProgram(ref));
    expect(view.collectors.at(-1)).toEqual({
      name: 'pagespeed',
      state: 'ready',
      reason: 'last run keyless',
    });
  });

  it('caps measurements per day and needs a current site; waivers need a reason', async () => {
    const noSite = await scoped({ currentSiteUrl: null });
    expect(reasonOf(await research.requestPerformanceRun(noSite, 'mobile', CHAT))).toBe(
      'no_current_site',
    );
    const capped = await scoped();
    for (let n = 0; n < 10; n += 1) {
      const run = value(await research.requestPerformanceRun(capped, 'mobile', CHAT));
      value(await measurer.failRunAfterRetries(capped.tenantId, run.id, 'test'));
    }
    expect(reasonOf(await research.requestPerformanceRun(capped, 'mobile', CHAT))).toBe(
      'limit_reached',
    );
    expect(reasonOf(await programs.setPerformanceWaiver(capped, 'short', CHAT))).toBe(
      'VALIDATION_FAILED',
    );
    const waived = value(await programs.setPerformanceWaiver(capped, 'ลูกค้ายังไม่ให้วัดเว็บเดิม', CHAT));
    expect(waived.program?.performanceWaiver).toBe('ลูกค้ายังไม่ให้วัดเว็บเดิม');
    expect(waived.progress.find((row) => row.check === 'performance_baseline')?.done).toBe(true);
    expect(value(await research.performance(capped)).waiver).toBe('ลูกค้ายังไม่ให้วัดเว็บเดิม');
    expect(
      value(await programs.setPerformanceWaiver(capped, null, CHAT)).program?.performanceWaiver,
    ).toBeNull();
    expect((await auditOf(capped.tenantId)).map((row) => row.action)).toEqual(
      expect.arrayContaining([
        'web.research_performance_waived',
        'web.research_performance_waiver_cleared',
      ]),
    );
  });

  /** Records research that passes every dossier check, the slow parts in bulk SQL. */
  async function passingResearch(ref: Ref) {
    const evidence = await addEvidence(ref, DOSSIER_THRESHOLDS.minEvidence);
    stateOf(ref.brandId).types = DOSSIER_THRESHOLDS.minEvidenceSourceTypes;
    const b2c = await addPersona(ref, 'b2c');
    const b2b = await addPersona(ref, 'b2b');
    // The universe is seeded in one statement (each recordKeyword is covered above); the gate
    // only needs the rows. Search Console knows every query at position 14.
    const programId = await programIdOf(ref);
    const keywordRows = await admin<{ id: string; query: string }>(
      `INSERT INTO web.keywords (id, tenant_id, program_id, query, language, intent, cluster, source, recorded_by_type, recorded_by_id)
       SELECT gen_random_uuid(), $1, $2, 'ซาวด์บาธ คำที่ ' || n, 'th', 'commercial', 'c' || (n % 10), 'search_console', 'agent', 'test'
       FROM generate_series(0, $3::int - 1) AS n
       RETURNING id, query`,
      [ref.tenantId, programId, DOSSIER_THRESHOLDS.minKeywords],
    );
    for (const row of keywordRows) searchQueries.set(row.query, 14);
    const keywordIds = keywordRows.map((row) => row.id);
    for (let n = 0; n < DOSSIER_THRESHOLDS.minCompetitors; n += 1) {
      const rival = value(
        await research.recordCompetitor(
          ref,
          { name: `Rival ${String(n)}`, siteUrl: `https://rival${String(n)}.example/` },
          CHAT,
        ),
      );
      value(
        await research.recordGap(
          ref,
          rival.id,
          {
            topic: `Topic ${String(n)}`,
            cluster: `c${String(n)}`,
            pageUrl: `https://rival${String(n)}.example/p`,
            evidenceId: evidence[0] ?? '',
          },
          CHAT,
        ),
      );
    }
    for (let n = 0; n < DOSSIER_THRESHOLDS.minOpportunities; n += 1) {
      value(
        await research.recordOpportunity(
          ref,
          {
            title: `หัวข้อ ${String(n)}`,
            cluster: `c${String(n % 10)}`,
            intent: 'commercial',
            audience: n % 2 === 0 ? 'b2c' : 'b2b',
            keywordIds: [keywordIds[n] ?? ''],
            personaIds: [n % 2 === 0 ? b2c.id : b2b.id],
            evidenceIds: [evidence[n] ?? ''],
          },
          CHAT,
        ),
      );
    }
    // GEO answers in two statements (recordGeoObservation is covered above).
    await admin(
      `INSERT INTO web.geo_questions (id, tenant_id, program_id, question, question_key, language, recorded_by_type, recorded_by_id)
       SELECT gen_random_uuid(), $1, $2, 'คำถาม ' || n, 'คำถาม ' || n, 'th', 'agent', 'test'
       FROM generate_series(0, $3::int - 1) AS n`,
      [ref.tenantId, programId, DOSSIER_THRESHOLDS.minGeoQuestions],
    );
    await admin(
      `INSERT INTO web.geo_observations (id, tenant_id, program_id, question_id, assistant, observed_on, brand_mentioned, recorded_by_type, recorded_by_id)
       SELECT gen_random_uuid(), q.tenant_id, q.program_id, q.id, a.assistant, '2026-12-02', false, 'agent', 'test'
       FROM web.geo_questions q CROSS JOIN (VALUES ('chatgpt'), ('perplexity')) AS a(assistant)
       WHERE q.program_id = $1`,
      [programId],
    );
    value(await research.captureGeoBaseline(ref, CHAT));
    const run = value(await research.requestPerformanceRun(ref, 'mobile', CHAT));
    probeAnswer = () => Promise.resolve(ok(MEASURED));
    value(await measurer.measureRun(ref.tenantId, run.id));
    return { evidence, keywordIds, b2b, programId };
  }

  it('assembles the dossier, approves research through one gate and lets a launch consume it', async () => {
    const ref = await scoped();
    expect(value(await programs.dossier(ref)).passed).toBe(false);
    expect(reasonOf(await programs.submit(ref, CHAT))).toBe('dossier_checks_failed');
    const { evidence, keywordIds, b2b, programId } = await passingResearch(ref);

    const progress = value(await programs.getProgram(ref)).progress;
    expect(progress.every((row) => row.done)).toBe(true);
    const dossier = value(await programs.dossier(ref));
    expect(dossier.checks.filter((row) => !row.pass)).toEqual([]);
    expect(dossier).toMatchObject({ programId, stage: 'collecting', scope: { version: 1 } });
    expect(dossier.performance.run).toMatchObject({
      measuredOn: '2026-12-03',
      scores: { performance: 71 },
    });

    // Submit: the gate opens with the stored dossier; research is frozen while it waits.
    const submitted = value(await programs.submit(ref, CHAT));
    expect(submitted.program).toMatchObject({
      stage: 'submitted',
      openGate: 'research_approved',
      submittedDossierVersion: 1,
    });
    expect(submitted.next).toEqual({ prompt: null, waitingOn: 'research_approval' });
    const [approval] = await admin<{
      kind: string;
      status: string;
      subject_type: string;
      subject_id: string;
      payload: Record<string, unknown>;
    }>(
      'SELECT kind, status, subject_type, subject_id, payload FROM core.approval_requests WHERE id = $1',
      [submitted.program?.openApprovalId],
    );
    expect(approval).toMatchObject({
      kind: 'web.research.dossier_approved',
      status: 'pending',
      subject_type: 'research_program',
      subject_id: programId,
      payload: { programId, dossierVersion: 1, keywords: 150 },
    });
    const [dossierRow] = await admin<{ sha256: string; project_id: string | null }>(
      'SELECT sha256, project_id FROM web.research_dossiers WHERE program_id = $1',
      [programId],
    );
    expect(dossierRow?.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(dossierRow?.project_id).toBeNull();
    expect(approval?.payload['sha256']).toBe(dossierRow?.sha256);
    expect(
      reasonOf(
        await research.recordGeoObservation(
          ref,
          {
            question: 'ใหม่',
            language: 'th',
            assistant: 'gemini',
            observedOn: '2026-12-02',
            brandMentioned: false,
          },
          CHAT,
        ),
      ),
    ).toBe('research_closed');
    expect(reasonOf(await programs.submit(ref, CHAT))).toBe('gate_pending');
    expect(reasonOf(await programs.saveScope(ref, scope(), CHAT))).toBe('scope_locked');
    expect(reasonOf(await programs.setPerformanceWaiver(ref, null, CHAT))).toBe('research_closed');
    expect(reasonOf(await research.captureGeoBaseline(ref, CHAT))).toBe('research_closed');
    expect(reasonOf(await research.requestPerformanceRun(ref, 'mobile', CHAT))).toBe(
      'research_closed',
    );
    expect(
      reasonOf(
        await research.recordCompetitor(
          ref,
          { name: 'Late', siteUrl: 'https://late.example' },
          CHAT,
        ),
      ),
    ).toBe('research_closed');
    expect(
      reasonOf(
        await research.recordGap(
          ref,
          ids.next(),
          { topic: 't', pageUrl: 'https://late.example/', evidenceId: evidence[0] ?? '' },
          CHAT,
        ),
      ),
    ).toBe('research_closed');
    expect(
      reasonOf(
        await research.recordOpportunity(
          ref,
          {
            title: 'late',
            cluster: 'c',
            intent: 'local',
            audience: 'b2c',
            keywordIds: keywordIds.slice(0, 1),
            evidenceIds: evidence.slice(0, 1),
          },
          CHAT,
        ),
      ),
    ).toBe('research_closed');
    expect(
      reasonOf(
        await research.recordKeyword(
          ref,
          {
            query: 'late',
            language: 'en',
            intent: 'local',
            cluster: 'c',
            source: 'chat_recorded',
            evidenceId: evidence[0],
          },
          CHAT,
        ),
      ),
    ).toBe('research_closed');
    // Sending a topic to content works in every stage.
    const [topic] = value(await research.listOpportunities(ref));
    expect(value(await research.sendToContent(ref, topic?.id ?? '', CHAT)).contentItemId).not.toBe(
      null,
    );

    // A launch waits at research while the research waits for approval.
    value(await launches.saveIntake(ref, brief(), CHAT));
    const waiting = value(await launches.approveIntake(ref, PERSON(ref)));
    expect(waiting.research).toEqual({
      programId,
      stage: 'submitted',
      approvedDossierVersion: null,
      approved: false,
    });
    expect(waiting.next).toEqual({
      stage: 'strategy',
      locked: false,
      prompt: null,
      waitingOn: 'research_approval',
    });

    // Rejected, then resubmitted and approved: the approved version is the second dossier.
    const rejected = value(await programs.decide(ref, 'reject', ref.user, 'เพิ่มคู่แข่ง'));
    expect(rejected.program).toMatchObject({ stage: 'collecting', openGate: null });
    expect(reasonOf(await programs.decide(ref, 'approve', ref.user))).toBe('gate_not_pending');
    expect(reasonOf(await programs.reopen(ref, 'new_evidence', CHAT))).toBe(
      'invalid_stage_transition',
    );
    value(await programs.submit(ref, CHAT));
    const approved = value(await programs.decide(ref, 'approve', ref.user, '   '));
    expect(approved.program).toMatchObject({
      stage: 'approved',
      approvedDossierVersion: 2,
      submittedDossierVersion: 2,
    });
    expect(approved.next).toEqual({ prompt: null, waitingOn: null });
    expect(reasonOf(await programs.saveScope(ref, scope(), CHAT))).toBe('scope_locked');

    // The launch consumes the approved dossier; personas need no launch gate of their own.
    setStatus(b2b, 'stale');
    const ready = value(await launches.getProject(ref));
    expect(ready.research).toMatchObject({ approved: true, approvedDossierVersion: 2 });
    expect(ready.next).toEqual({ stage: 'strategy', locked: false, prompt: null, waitingOn: null });
    const strategy = value(await launches.startStrategy(ref, PERSON(ref)));
    expect(strategy.project).toMatchObject({
      stage: 'strategy',
      researchProgramId: programId,
      researchDossierVersion: 2,
    });
    expect(strategy.next).toEqual({ stage: 'design', locked: true, prompt: null, waitingOn: null });
    expect(strategy.history.map((row) => row.action)).toEqual([
      'created',
      'intake_approved',
      'strategy_started',
    ]);
    expect((await outboxOf(ref.tenantId)).at(-1)).toMatchObject({
      event_type: 'web.launch_strategy_started',
      payload: { researchProgramId: programId, researchDossierVersion: 2 },
    });

    // Reopening research keeps what the launch consumed; the launch goes back on its own.
    const reopened = value(await programs.reopen(ref, 'new_evidence', CHAT));
    expect(reopened.program).toMatchObject({ stage: 'collecting', approvedDossierVersion: null });
    expect(value(await launches.getProject(ref)).project.researchDossierVersion).toBe(2);
    const back = value(
      await launches.reopen(ref, { to: 'research', reason: 'new_evidence' }, CHAT),
    );
    expect(back.project).toMatchObject({ stage: 'research', researchDossierVersion: null });
    expect(reasonOf(await launches.startStrategy(ref, PERSON(ref)))).toBe('research_not_approved');

    const decided = await admin<{ status: string }>(
      `SELECT status FROM core.approval_requests WHERE tenant_id = $1 ORDER BY id`,
      [ref.tenantId],
    );
    expect(decided.map((row) => row.status)).toEqual(['rejected', 'approved']);
    expect((await auditOf(ref.tenantId)).map((row) => row.action)).toEqual(
      expect.arrayContaining([
        'web.research_submitted',
        'web.research_rejected',
        'web.research_approved',
        'web.research_reopened',
      ]),
    );
    // The generic approvals route never decides the research gate (module-decided kind).
    expect(
      (await outboxOf(ref.tenantId)).filter((row) => row.event_type === 'approval.decided'),
    ).toHaveLength(2);
  }, 60_000);

  it('carries a launch left at a legacy stage on to strategy once research is approved', async () => {
    const ref = await scoped();
    await passingResearch(ref);
    value(await programs.submit(ref, CHAT));
    value(await programs.decide(ref, 'approve', ref.user));
    value(await launches.saveIntake(ref, brief(), CHAT));
    const project = value(await launches.approveIntake(ref, PERSON(ref))).project;
    // As migration 0032 leaves a launch that confirmed personas under ADR 0044.
    await admin(
      `UPDATE web.launch_projects SET stage = 'personas_confirmed', research_program_id = $2, research_dossier_version = 1 WHERE id = $1`,
      [project.id, await programIdOf(ref)],
    );
    const legacy = value(await launches.getProject(ref));
    expect(legacy.next).toEqual({
      stage: 'strategy',
      locked: false,
      prompt: null,
      waitingOn: null,
    });
    expect(value(await launches.startStrategy(ref, PERSON(ref))).project).toMatchObject({
      stage: 'strategy',
      researchDossierVersion: 1,
    });
  }, 60_000);

  it('caps every research list of a program', async () => {
    const ref = await scoped();
    const programId = await programIdOf(ref);
    const [evidenceId = ''] = await addEvidence(ref, 1);
    const base = [ref.tenantId, programId];
    await admin(
      `INSERT INTO web.competitors (id, tenant_id, program_id, name, site_url, host, recorded_by_type, recorded_by_id)
       SELECT gen_random_uuid(), $1, $2, 'C' || n, 'https://c' || n || '.example/', 'c' || n || '.example', 'user', 'u'
       FROM generate_series(1, 30) AS n`,
      base,
    );
    expect(
      reasonOf(
        await research.recordCompetitor(
          ref,
          { name: 'One more', siteUrl: 'https://more.example' },
          CHAT,
        ),
      ),
    ).toBe('limit_reached');
    const [competitor] = value(await research.listCompetitors(ref)).competitors;
    await admin(
      `INSERT INTO web.competitor_gaps (id, tenant_id, program_id, competitor_id, topic, page_url, evidence_id, recorded_by_type, recorded_by_id)
       SELECT gen_random_uuid(), $1, $2, $3, 'Topic ' || n, 'https://c1.example/' || n, $4, 'user', 'u'
       FROM generate_series(1, 500) AS n`,
      [...base, competitor?.id, evidenceId],
    );
    expect(
      reasonOf(
        await research.recordGap(
          ref,
          competitor?.id ?? '',
          { topic: 'Topic 501', pageUrl: `${competitor?.siteUrl ?? ''}x`, evidenceId },
          CHAT,
        ),
      ),
    ).toBe('limit_reached');
    await admin(
      `INSERT INTO web.keywords (id, tenant_id, program_id, query, language, intent, cluster, source, recorded_by_type, recorded_by_id)
       SELECT gen_random_uuid(), $1, $2, 'q' || n, 'th', 'local', 'c', 'search_console', 'user', 'u'
       FROM generate_series(1, 2000) AS n`,
      base,
    );
    searchQueries.set('one more query', 9);
    expect(
      reasonOf(
        await research.recordKeyword(
          ref,
          {
            query: 'one more query',
            language: 'en',
            intent: 'local',
            cluster: 'c',
            source: 'search_console',
          },
          CHAT,
        ),
      ),
    ).toBe('limit_reached');
    searchQueries.set('q1', 9);
    expect(
      await research.recordKeyword(
        ref,
        {
          query: 'q1',
          language: 'th',
          intent: 'commercial',
          cluster: 'c',
          source: 'search_console',
        },
        CHAT,
      ),
    ).toMatchObject({ ok: true, value: { intent: 'commercial' } });
    await admin(
      `INSERT INTO web.content_opportunities (id, tenant_id, program_id, title, cluster, intent, audience, status, recorded_by_type, recorded_by_id)
       SELECT gen_random_uuid(), $1, $2, 'Title ' || n, 'c', 'local', 'b2c', 'active', 'user', 'u'
       FROM generate_series(1, 300) AS n`,
      base,
    );
    const [keyword] = value(await research.listKeywords(ref, { limit: 1 })).keywords;
    expect(
      reasonOf(
        await research.recordOpportunity(
          ref,
          {
            title: 'Title 301',
            cluster: 'c',
            intent: 'local',
            audience: 'b2c',
            keywordIds: [keyword?.id ?? ''],
            evidenceIds: [evidenceId],
          },
          CHAT,
        ),
      ),
    ).toBe('limit_reached');
    await admin(
      `INSERT INTO web.geo_questions (id, tenant_id, program_id, question, question_key, language, recorded_by_type, recorded_by_id)
       SELECT gen_random_uuid(), $1, $2, 'Q' || n, 'q' || n, 'th', 'user', 'u'
       FROM generate_series(1, 50) AS n`,
      base,
    );
    expect(
      reasonOf(
        await research.recordGeoObservation(
          ref,
          {
            question: 'Question 51',
            language: 'th',
            assistant: 'gemini',
            observedOn: '2026-12-02',
            brandMentioned: false,
          },
          CHAT,
        ),
      ),
    ).toBe('limit_reached');
  });

  it('fails closed without Keyword Planner', async () => {
    const ref = await brand();
    const ready = createResearchService({
      ...baseDeps,
      keywordPlanner: {
        status: { state: 'ready' },
        metrics: () => Promise.resolve(ok([])),
      },
    });
    expect(reasonOf(await ready.requestKeywordMetrics(ref))).toBe('keyword_planner_not_built');
    expect(
      reasonOf(await ready.requestKeywordMetrics({ ...ref, brandId: ids.next<'BrandId'>() })),
    ).toBe('NOT_FOUND');
  });

  it('sends a topic without a confirmed persona, with its angle, in Thai', async () => {
    const ref = await scoped();
    const evidence = await addEvidence(ref, 1);
    const draft = await addPersona(ref, 'b2c', 'pending_confirmation');
    searchQueries.set('ซาวด์บาธที่บ้าน', 25);
    const keyword = value(
      await research.recordKeyword(
        ref,
        {
          query: 'ซาวด์บาธที่บ้าน',
          language: 'th',
          intent: 'local',
          cluster: 'home',
          source: 'search_console',
        },
        CHAT,
      ),
    );
    const topic = value(
      await research.recordOpportunity(
        ref,
        {
          title: 'ซาวด์บาธที่บ้าน เตรียมตัวอย่างไร',
          cluster: 'home',
          intent: 'local',
          audience: 'b2c',
          angle: 'เตรียมพื้นที่ให้พร้อม',
          keywordIds: [keyword.id],
          personaIds: [draft.id],
          evidenceIds: evidence,
        },
        CHAT,
      ),
    );
    expect(topic.scoring.personaFit).toBe(1);
    value(await research.sendToContent(ref, topic.id, CHAT));
    expect(ideas.at(-1)).toMatchObject({
      language: 'th',
      goal: 'booking_request',
      personaId: null,
    });
    expect(ideas.at(-1)?.notes).toContain('Angle: เตรียมพื้นที่ให้พร้อม.');
  });

  it('keeps every tenant’s research and launch to itself', async () => {
    const ref = await scoped();
    value(await launches.saveIntake(ref, brief(), CHAT));
    const other = await brand();
    const hijack = { tenantId: other.tenantId, brandId: ref.brandId };
    brands.add(ref.brandId);
    expect(reasonOf(await launches.getProject(hijack))).toBe('launch_project_not_found');
    expect(value(await programs.getProgram(hijack)).program).toBeNull();
    const rows = await withClient(appUrl, async (client) => {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [other.tenantId]);
      const result = await client.query<{ id: string }>(
        'SELECT id FROM web.launch_projects UNION ALL SELECT id FROM web.research_programs UNION ALL SELECT id FROM web.research_scopes',
      );
      await client.query('ROLLBACK');
      return result.rows;
    });
    expect(rows).toEqual([]);
  });

  it('refuses to map stored values the code does not understand', () => {
    expect(() => narrow(['a'], 'b', 'thing')).toThrow('Unexpected thing value from database');
    expect(() => narrow(['a'], 3, 'thing')).toThrow();
    expect(() => programOf(null)).toThrow('Unexpected research row without a program');
    const row = {
      id: 'p',
      tenant_id: 't',
      brand_id: 'b',
      stage: 'design',
      brief_version: '0',
      approved_brief_version: null,
      research_program_id: null,
      research_dossier_version: null,
      created_by_type: 'user',
      created_by_id: 'u',
      created_at: new Date(),
      updated_at: new Date(),
    };
    expect(() => toProject(row)).toThrow('launch stage');
    expect(() => toProject({ ...row, stage: 'intake', created_by_type: 'robot' })).toThrow(
      'actor type',
    );
    expect(
      toProject({
        ...row,
        stage: 'strategy',
        research_program_id: 'g',
        research_dossier_version: '4',
      }),
    ).toMatchObject({ researchProgramId: 'g', researchDossierVersion: 4 });
    const program = {
      id: 'g',
      tenant_id: 't',
      brand_id: 'b',
      stage: 'submitted',
      open_gate: 'research_approved',
      open_approval_id: 'a',
      scope_version: '2',
      submitted_dossier_version: '3',
      approved_dossier_version: null,
      performance_waiver: null,
      created_by_type: 'agent',
      created_by_id: 'c',
      created_at: new Date(),
      updated_at: new Date(),
    };
    expect(toProgram(program)).toMatchObject({
      stage: 'submitted',
      openGate: 'research_approved',
      scopeVersion: 2,
      submittedDossierVersion: 3,
    });
    expect(() => toProgram({ ...program, stage: 'draft' })).toThrow('research stage');
    expect(() => toProgram({ ...program, open_gate: 'personas_confirmed' })).toThrow(
      'research gate',
    );
    expect(() => stored(baselineSchema, { nope: true }, 'brief baseline')).toThrow(
      'Unexpected brief baseline value from database',
    );
    const keyword = {
      id: 'k',
      program_id: 'p',
      query: 'q',
      language: 'th',
      intent: 'local',
      cluster: 'c',
      source: 'ahrefs',
      volume_min: null,
      volume_max: null,
      volume_source: null,
      evidence_id: null,
      mentions_health: false,
      recorded_by_type: 'user',
      recorded_by_id: 'u',
      created_at: new Date(),
      updated_at: new Date(),
    };
    expect(() => toKeyword(keyword, 't' as TenantId)).toThrow('keyword source');
    expect(() =>
      toKeyword({ ...keyword, source: 'search_console', program_id: null }, 't' as TenantId),
    ).toThrow('without a program');
    expect(
      toKeyword(
        {
          ...keyword,
          source: 'chat_recorded',
          volume_min: '1',
          volume_max: '5',
          volume_source: 'chat_recorded',
        },
        't' as TenantId,
      ).volume,
    ).toEqual({
      min: 1,
      max: 5,
      source: 'chat_recorded',
    });
    const run = {
      id: 'r',
      program_id: 'p',
      url: 'https://a.example/',
      strategy: 'mobile',
      status: 'succeeded',
      requested_by_type: 'user',
      requested_by_id: 'u',
      requested_at: new Date(),
      completed_at: new Date(),
      key_mode: 'keyed',
      performance_score: '80',
      accessibility_score: null,
      best_practices_score: null,
      seo_score: null,
      lab_lcp_ms: null,
      lab_cls: null,
      lab_tbt_ms: null,
      lab_fcp_ms: null,
      field_source: null,
      field_lcp_p75_ms: null,
      field_inp_p75_ms: null,
      field_cls_p75: null,
      analysed_at: null,
      failure_code: null,
    };
    expect(toRun(run, 't' as TenantId).measurement).toBeNull();
    expect(toRun({ ...run, analysed_at: new Date() }, 't' as TenantId).measurement).toMatchObject({
      keyMode: 'keyed',
      field: null,
    });
    expect(() => toRun({ ...run, status: 'queued' }, 't' as TenantId)).toThrow('run status');
  });

  it('constrains the tables beyond the domain: gates, dossiers, consumed research, citations', async () => {
    const ref = await scoped();
    const programId = await programIdOf(ref);
    value(await launches.saveIntake(ref, brief(), CHAT));
    const project = value(await launches.approveIntake(ref, PERSON(ref))).project;
    const attempt = (sql: string, params: unknown[]) => admin(sql, params);
    await expect(
      attempt(`UPDATE web.launch_projects SET stage = 'design' WHERE id = $1`, [project.id]),
    ).rejects.toThrow(/violates check constraint/);
    await expect(
      attempt(`UPDATE web.launch_projects SET stage = 'strategy' WHERE id = $1`, [project.id]),
    ).rejects.toThrow(/launch_projects_research_consumed/);
    await expect(
      attempt(`UPDATE web.launch_projects SET research_dossier_version = 1 WHERE id = $1`, [
        project.id,
      ]),
    ).rejects.toThrow(/launch_projects_research_consumed_pair/);
    await expect(
      attempt(
        `UPDATE web.launch_projects SET research_program_id = $2, research_dossier_version = 7 WHERE id = $1`,
        [project.id, programId],
      ),
    ).rejects.toThrow(/launch_projects_research_dossier_fk/);
    await expect(
      attempt(`UPDATE web.research_programs SET open_gate = 'research_approved' WHERE id = $1`, [
        programId,
      ]),
    ).rejects.toThrow(/research_programs_gate_has_approval/);
    await expect(
      attempt(`UPDATE web.research_programs SET stage = 'approved' WHERE id = $1`, [programId]),
    ).rejects.toThrow(/research_programs_approved_has_dossier/);
    await expect(
      attempt(`UPDATE web.research_programs SET approved_dossier_version = 3 WHERE id = $1`, [
        programId,
      ]),
    ).rejects.toThrow(
      /research_programs_approved_has_dossier|research_programs_approved_dossier_fk/,
    );
    await expect(
      attempt(
        `UPDATE web.research_programs SET scope_version = 0, stage = 'submitted' WHERE id = $1`,
        [programId],
      ),
    ).rejects.toThrow(/violates check constraint/);
    await expect(
      attempt(`UPDATE web.research_scopes SET goals = '{x}' WHERE program_id = $1`, [programId]),
    ).rejects.toThrow(/append-only/);
    await expect(
      attempt(
        `INSERT INTO web.research_programs (id, tenant_id, brand_id, stage, created_by_type, created_by_id)
         VALUES ($1, $2, $3, 'collecting', 'user', 'u')`,
        [ids.next(), ref.tenantId, ref.brandId],
      ),
    ).rejects.toThrow(/research_programs_one_per_brand/);
    await expect(
      attempt(`UPDATE web.launch_stage_changes SET note = 'x' WHERE project_id = $1`, [project.id]),
    ).rejects.toThrow(/append-only|not allowed|forbid/i);
    await expect(
      attempt(
        `INSERT INTO web.keywords (id, tenant_id, program_id, query, language, intent, cluster, source, recorded_by_type, recorded_by_id)
         VALUES ($1, $2, $3, 'q', 'th', 'local', 'c', 'chat_recorded', 'user', 'u')`,
        [ids.next(), ref.tenantId, programId],
      ),
    ).rejects.toThrow(/keywords_chat_cited/);
    await expect(
      attempt(
        `INSERT INTO web.geo_questions (id, tenant_id, program_id, question, question_key, language, recorded_by_type, recorded_by_id)
         VALUES ($1, $2, $3, 'q', 'q', 'th', 'user', 'u')`,
        [ids.next(), ref.tenantId, programId],
      ).then(() =>
        attempt(
          `INSERT INTO web.geo_observations (id, tenant_id, program_id, question_id, assistant, observed_on, brand_mentioned, position, recorded_by_type, recorded_by_id)
           SELECT $1, $2, $3, id, 'chatgpt', '2026-12-01', false, 3, 'user', 'u' FROM web.geo_questions WHERE program_id = $3`,
          [ids.next(), ref.tenantId, programId],
        ),
      ),
    ).rejects.toThrow(/geo_observations_position/);
    await expect(
      attempt(
        `INSERT INTO web.performance_runs (id, tenant_id, program_id, url, strategy, status, requested_by_type, requested_by_id, requested_at)
         SELECT gen_random_uuid(), $1, $2, 'https://brand.example/', 'mobile', 'requested', 'user', 'u', now()
         FROM generate_series(1, 2)`,
        [ref.tenantId, programId],
      ),
    ).rejects.toThrow(/performance_runs_program_one_requested/);
  });
});
