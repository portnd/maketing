/** Launch projects against PostgreSQL 17: intake, research artefacts, gates, dossier, RLS. */
import { createDatabase, type Database } from '@agency-os/db';
import { AppError, ok, uuidV7Generator, type TenantId, type UserId } from '@agency-os/kernel';
import { ManualClock, withClient } from '@agency-os/testing';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createLaunchService, type LaunchService } from '../src/application/launch-service.js';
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
  toKeyword,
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

const brief = (overrides: Partial<LaunchBriefInput> = {}): LaunchBriefInput => ({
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

describe('launch projects (PostgreSQL)', () => {
  let db: Database;
  let launches: LaunchService;
  let research: ResearchService;
  let measurer: PerformanceMeasurer;
  let baseDeps: Parameters<typeof createLaunchService>[0];
  const clock = new ManualClock(NOW);
  const brands = new Set<string>();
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
              ? { ok: true as const, value: {} }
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

  async function inResearch(): Promise<Ref> {
    const ref = await brand();
    value(await launches.saveIntake(ref, brief(), CHAT));
    value(await launches.approveIntake(ref, { type: 'user', id: ref.user }));
    return ref;
  }

  it('creates the project on the first intake and saves each brief with its baseline', async () => {
    const ref = await brand();
    expect(reasonOf(await launches.getProject(ref))).toBe('launch_project_not_found');
    const first = value(await launches.saveIntake(ref, brief(), CHAT));
    expect(first.project).toMatchObject({ stage: 'intake', briefVersion: 1, openGate: null });
    expect(first.brief).toMatchObject({
      version: 1,
      goals: ['เพิ่มการจอง session ที่บ้าน'],
      currentSiteUrl: 'https://brand.example/',
      baseline: {
        capturedAt: NOW,
        through: '2026-12-02',
        searchConsoleSyncedThrough: '2026-11-30',
      },
    });
    expect(first.brief?.baseline.windows.map((window) => [window.days, window.from])).toEqual([
      [28, '2026-11-05'],
      [90, '2026-09-04'],
    ]);
    expect(first.brief?.baseline.windows[0]?.kpis).toMatchObject({
      sessions: 400,
      keyEventRate: 0.05,
      searchCtr: 0.03,
      metaLeads: 7,
    });
    expect(first.next).toEqual({
      stage: 'research',
      locked: false,
      prompt: 'launch_intake',
      waitingOn: null,
    });
    expect(first.history.map((row) => row.action)).toEqual(['created']);
    expect(first.progress.find((row) => row.check === 'brief_complete')?.done).toBe(true);
    expect(first.collectors).toEqual([
      {
        name: 'keyword_planner',
        state: 'not_configured',
        reason: 'keyword_planner_not_configured',
      },
      { name: 'youtube', state: 'not_configured', reason: 'youtube_not_configured' },
      { name: 'pagespeed', state: 'ready' },
    ]);
    const second = value(await launches.saveIntake(ref, brief({ goals: ['ได้ลูกค้าองค์กร'] }), CHAT));
    expect(second.project.briefVersion).toBe(2);
    expect(second.brief?.goals).toEqual(['ได้ลูกค้าองค์กร']);
    expect(reasonOf(await launches.saveIntake(ref, brief({ goals: [] }), CHAT))).toBe(
      'VALIDATION_FAILED',
    );
    expect((await auditOf(ref.tenantId)).map((row) => row.action)).toEqual([
      'web.launch_created',
      'web.launch_brief_saved',
      'web.launch_brief_saved',
    ]);
    expect((await outboxOf(ref.tenantId)).at(-1)).toMatchObject({
      event_type: 'web.launch_brief_saved',
      payload: { version: 2, goals: 1, audiences: ['b2c', 'b2b'] },
    });
  });

  it('approves the intake and then locks the brief until the launch goes back to intake', async () => {
    const ref = await inResearch();
    const view = value(await launches.getProject(ref));
    expect(view.project).toMatchObject({ stage: 'research', approvedBriefVersion: 1 });
    expect(view.next.prompt).toBe('research_market_and_audience');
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
    });
    expect(value(await launches.saveIntake(ref, brief(), CHAT)).project.briefVersion).toBe(2);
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
  });

  it('refuses everything for an unknown brand and every artefact before the project exists', async () => {
    const stranger = { tenantId: ids.next<'TenantId'>(), brandId: ids.next<'BrandId'>() };
    expect(reasonOf(await launches.getProject(stranger))).toBe('NOT_FOUND');
    expect(reasonOf(await launches.saveIntake(stranger, brief(), CHAT))).toBe('NOT_FOUND');
    const ref = await brand();
    expect(reasonOf(await launches.approveIntake(ref, CHAT))).toBe('launch_project_not_found');
    expect(reasonOf(await launches.dossier(ref))).toBe('launch_project_not_found');
    expect(reasonOf(await research.listKeywords(ref, { limit: 10 }))).toBe(
      'launch_project_not_found',
    );
    expect(
      reasonOf(
        await research.recordKeyword(
          ref,
          { query: 'q', language: 'th', intent: 'local', cluster: 'c', source: 'search_console' },
          CHAT,
        ),
      ),
    ).toBe('launch_project_not_found');
    expect(reasonOf(await research.listCompetitors(ref))).toBe('launch_project_not_found');
    expect(reasonOf(await research.listOpportunities(ref))).toBe('launch_project_not_found');
    expect(reasonOf(await research.geo(ref))).toBe('launch_project_not_found');
    expect(reasonOf(await research.captureGeoBaseline(ref, CHAT))).toBe('launch_project_not_found');
    expect(reasonOf(await research.performance(ref))).toBe('launch_project_not_found');
    expect(reasonOf(await research.sendToContent(ref, ids.next(), CHAT))).toBe(
      'launch_project_not_found',
    );
    expect(reasonOf(await research.requestPerformanceRun(ref, 'mobile', CHAT))).toBe(
      'launch_project_not_found',
    );
    expect(reasonOf(await launches.submitPersonas(ref, CHAT))).toBe('personas_not_confirmed');
  });

  it('records the keyword universe with rankings, sources, citations and replacements', async () => {
    const ref = await inResearch();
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
    const ref = await inResearch();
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
    const ref = await inResearch();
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
    const ref = await inResearch();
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

  it('refuses to send a topic for an audience the brief does not target', async () => {
    const ref = await brand();
    value(
      await launches.saveIntake(
        ref,
        brief({
          audiences: [{ audience: 'b2c', primaryConversion: 'line_add', description: 'คนเมือง' }],
        }),
        CHAT,
      ),
    );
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
    const ref = await inResearch();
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
    const ref = await inResearch();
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
    const view = value(await launches.getProject(ref));
    expect(view.collectors.at(-1)).toEqual({
      name: 'pagespeed',
      state: 'ready',
      reason: 'last run keyless',
    });
  });

  it('caps measurements per day and needs a current site; waivers need a reason', async () => {
    const ref = await brand();
    value(await launches.saveIntake(ref, brief({ currentSiteUrl: null }), CHAT));
    expect(reasonOf(await research.requestPerformanceRun(ref, 'mobile', CHAT))).toBe(
      'no_current_site',
    );
    const capped = await inResearch();
    for (let n = 0; n < 10; n += 1) {
      const run = value(await research.requestPerformanceRun(capped, 'mobile', CHAT));
      value(await measurer.failRunAfterRetries(capped.tenantId, run.id, 'test'));
    }
    expect(reasonOf(await research.requestPerformanceRun(capped, 'mobile', CHAT))).toBe(
      'limit_reached',
    );
    expect(reasonOf(await launches.setPerformanceWaiver(capped, 'short', CHAT))).toBe(
      'VALIDATION_FAILED',
    );
    const waived = value(await launches.setPerformanceWaiver(capped, 'ลูกค้ายังไม่ให้วัดเว็บเดิม', CHAT));
    expect(waived.project.performanceWaiver).toBe('ลูกค้ายังไม่ให้วัดเว็บเดิม');
    expect(waived.progress.find((row) => row.check === 'performance_baseline')?.done).toBe(true);
    expect(
      value(await launches.setPerformanceWaiver(capped, null, CHAT)).project.performanceWaiver,
    ).toBeNull();
    expect(reasonOf(await launches.setPerformanceWaiver(await brand(), null, CHAT))).toBe(
      'launch_project_not_found',
    );
  });

  it('assembles the dossier, gates research approval on its checks and runs both gates', async () => {
    const ref = await inResearch();
    const failing = value(await launches.dossier(ref));
    expect(failing.passed).toBe(false);
    expect(reasonOf(await launches.submitResearch(ref, CHAT))).toBe('dossier_checks_failed');

    // Build a dossier that passes every check.
    const evidence = await addEvidence(ref, DOSSIER_THRESHOLDS.minEvidence);
    stateOf(ref.brandId).types = DOSSIER_THRESHOLDS.minEvidenceSourceTypes;
    const b2c = await addPersona(ref, 'b2c');
    const b2b = await addPersona(ref, 'b2b');
    // The universe is seeded in one statement (each recordKeyword is covered above); the gate
    // only needs the rows. Search Console knows every query at position 14.
    const project = value(await launches.getProject(ref)).project;
    const keywordRows = await admin<{ id: string; query: string }>(
      `INSERT INTO web.keywords (id, tenant_id, project_id, query, language, intent, cluster, source, recorded_by_type, recorded_by_id)
       SELECT gen_random_uuid(), $1, $2, 'ซาวด์บาธ คำที่ ' || n, 'th', 'commercial', 'c' || (n % 10), 'search_console', 'agent', 'test'
       FROM generate_series(0, $3::int - 1) AS n
       RETURNING id, query`,
      [ref.tenantId, project.id, DOSSIER_THRESHOLDS.minKeywords],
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
      `INSERT INTO web.geo_questions (id, tenant_id, project_id, question, question_key, language, recorded_by_type, recorded_by_id)
       SELECT gen_random_uuid(), $1, $2, 'คำถาม ' || n, 'คำถาม ' || n, 'th', 'agent', 'test'
       FROM generate_series(0, $3::int - 1) AS n`,
      [ref.tenantId, project.id, DOSSIER_THRESHOLDS.minGeoQuestions],
    );
    await admin(
      `INSERT INTO web.geo_observations (id, tenant_id, project_id, question_id, assistant, observed_on, brand_mentioned, recorded_by_type, recorded_by_id)
       SELECT gen_random_uuid(), q.tenant_id, q.project_id, q.id, a.assistant, '2026-12-02', false, 'agent', 'test'
       FROM web.geo_questions q CROSS JOIN (VALUES ('chatgpt'), ('perplexity')) AS a(assistant)
       WHERE q.project_id = $1`,
      [project.id],
    );
    value(await research.captureGeoBaseline(ref, CHAT));
    const run = value(await research.requestPerformanceRun(ref, 'mobile', CHAT));
    probeAnswer = () => Promise.resolve(ok(MEASURED));
    value(await measurer.measureRun(ref.tenantId, run.id));

    const progress = value(await launches.getProject(ref)).progress;
    expect(progress.every((row) => row.done)).toBe(true);
    const dossier = value(await launches.dossier(ref));
    expect(dossier.checks.filter((row) => !row.pass)).toEqual([]);
    expect(dossier.performance.run).toMatchObject({
      measuredOn: '2026-12-03',
      scores: { performance: 71 },
    });

    // Submit: the gate opens with the stored dossier; research is frozen while it waits.
    const submitted = value(await launches.submitResearch(ref, CHAT));
    expect(submitted.project).toMatchObject({
      stage: 'research',
      openGate: 'research_approved',
      submittedDossierVersion: 1,
    });
    expect(submitted.next).toMatchObject({ prompt: null, waitingOn: 'research_approval' });
    const [approval] = await admin<{
      kind: string;
      status: string;
      payload: Record<string, unknown>;
    }>('SELECT kind, status, payload FROM core.approval_requests WHERE id = $1', [
      submitted.project.openApprovalId,
    ]);
    expect(approval).toMatchObject({
      kind: 'web.launch.research_approved',
      status: 'pending',
      payload: { gate: 'research_approved', dossierVersion: 1, keywords: 150 },
    });
    const [dossierRow] = await admin<{ sha256: string; version: string }>(
      'SELECT sha256, version FROM web.research_dossiers WHERE project_id = $1',
      [submitted.project.id],
    );
    expect(dossierRow?.sha256).toMatch(/^[0-9a-f]{64}$/);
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
    expect(reasonOf(await launches.submitResearch(ref, CHAT))).toBe('gate_pending');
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

    // Rejected, then resubmitted and approved: the approved version is the second dossier.
    expect(
      value(await launches.decideGate(ref, 'research_approved', 'reject', ref.user, 'เพิ่มคู่แข่ง'))
        .project,
    ).toMatchObject({ stage: 'research', openGate: null });
    expect(reasonOf(await launches.decideGate(ref, 'research_approved', 'approve', ref.user))).toBe(
      'gate_not_pending',
    );
    value(await launches.submitResearch(ref, CHAT));
    const approved = value(
      await launches.decideGate(ref, 'research_approved', 'approve', ref.user, '   '),
    );
    expect(approved.project).toMatchObject({
      stage: 'research_approved',
      approvedDossierVersion: 2,
      submittedDossierVersion: 2,
    });

    // Personas: every targeted audience needs a confirmed persona at submit and at decision.
    setStatus(b2b, 'stale');
    expect(await launches.submitPersonas(ref, CHAT)).toMatchObject({
      ok: false,
      error: { details: { reason: 'personas_not_confirmed', missing: ['b2b'] } },
    });
    setStatus(b2b, 'confirmed');
    const waiting = value(await launches.submitPersonas(ref, CHAT));
    expect(waiting.next.waitingOn).toBe('client_confirmation');
    setStatus(b2b, 'stale');
    expect(
      reasonOf(await launches.decideGate(ref, 'personas_confirmed', 'approve', ref.user)),
    ).toBe('personas_not_confirmed');
    setStatus(b2b, 'confirmed');
    const confirmed = value(
      await launches.decideGate(ref, 'personas_confirmed', 'approve', ref.user),
    );
    expect(confirmed.project.stage).toBe('personas_confirmed');
    expect(reasonOf(await launches.setPerformanceWaiver(ref, null, CHAT))).toBe('research_closed');
    const strategy = value(await launches.startStrategy(ref, CHAT));
    expect(strategy.project.stage).toBe('strategy');
    expect(strategy.next).toEqual({ stage: 'design', locked: true, prompt: null, waitingOn: null });
    expect(strategy.history.map((row) => row.action)).toEqual([
      'created',
      'intake_approved',
      'gate_submitted',
      'gate_rejected',
      'gate_submitted',
      'gate_approved',
      'gate_submitted',
      'gate_approved',
      'strategy_started',
    ]);
    const back = value(
      await launches.reopen(ref, { to: 'research', reason: 'new_evidence' }, CHAT),
    );
    expect(back.project).toMatchObject({ stage: 'research', approvedDossierVersion: null });
    const decided = await admin<{ status: string }>(
      `SELECT status FROM core.approval_requests WHERE tenant_id = $1 AND kind LIKE 'web.launch.%' ORDER BY id`,
      [ref.tenantId],
    );
    expect(decided.map((row) => row.status)).toEqual(['rejected', 'approved', 'approved']);
    expect((await auditOf(ref.tenantId)).map((row) => row.action)).toEqual(
      expect.arrayContaining([
        'web.launch_gate_submitted',
        'web.launch_gate_approved',
        'web.launch_gate_rejected',
      ]),
    );
  }, 60_000);

  it('caps every research list of a launch', async () => {
    const ref = await inResearch();
    const project = value(await launches.getProject(ref)).project;
    const [evidenceId = ''] = await addEvidence(ref, 1);
    const base = [ref.tenantId, project.id];
    await admin(
      `INSERT INTO web.competitors (id, tenant_id, project_id, name, site_url, host, recorded_by_type, recorded_by_id)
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
      `INSERT INTO web.competitor_gaps (id, tenant_id, project_id, competitor_id, topic, page_url, evidence_id, recorded_by_type, recorded_by_id)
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
      `INSERT INTO web.keywords (id, tenant_id, project_id, query, language, intent, cluster, source, recorded_by_type, recorded_by_id)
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
      `INSERT INTO web.content_opportunities (id, tenant_id, project_id, title, cluster, intent, audience, status, recorded_by_type, recorded_by_id)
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
      `INSERT INTO web.geo_questions (id, tenant_id, project_id, question, question_key, language, recorded_by_type, recorded_by_id)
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
    const ref = await inResearch();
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

  it('keeps every tenant’s launch to itself', async () => {
    const ref = await inResearch();
    const other = await brand();
    const hijack = { tenantId: other.tenantId, brandId: ref.brandId };
    brands.add(ref.brandId);
    expect(reasonOf(await launches.getProject(hijack))).toBe('launch_project_not_found');
    const rows = await withClient(appUrl, async (client) => {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [other.tenantId]);
      const result = await client.query<{ id: string }>('SELECT id FROM web.launch_projects');
      await client.query('ROLLBACK');
      return result.rows;
    });
    expect(rows).toEqual([]);
  });

  it('refuses to map stored values the code does not understand', () => {
    expect(() => narrow(['a'], 'b', 'thing')).toThrow('Unexpected thing value from database');
    expect(() => narrow(['a'], 3, 'thing')).toThrow();
    const row = {
      id: 'p',
      tenant_id: 't',
      brand_id: 'b',
      stage: 'design',
      open_gate: null,
      open_approval_id: null,
      brief_version: '0',
      approved_brief_version: null,
      submitted_dossier_version: null,
      approved_dossier_version: null,
      performance_waiver: null,
      created_by_type: 'user',
      created_by_id: 'u',
      created_at: new Date(),
      updated_at: new Date(),
    };
    expect(() => toProject(row)).toThrow('launch stage');
    expect(() => toProject({ ...row, stage: 'intake', created_by_type: 'robot' })).toThrow(
      'actor type',
    );
    expect(() => stored(baselineSchema, { nope: true }, 'brief baseline')).toThrow(
      'Unexpected brief baseline value from database',
    );
    const keyword = {
      id: 'k',
      project_id: 'p',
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
      project_id: 'p',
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

  it('constrains the tables beyond the domain: locked stages, gate approvals, sent topics', async () => {
    const ref = await inResearch();
    const view = value(await launches.getProject(ref));
    const attempt = (sql: string, params: unknown[]) => admin(sql, params);
    await expect(
      attempt(`UPDATE web.launch_projects SET stage = 'design' WHERE id = $1`, [view.project.id]),
    ).rejects.toThrow(/violates check constraint/);
    await expect(
      attempt(`UPDATE web.launch_projects SET open_gate = 'research_approved' WHERE id = $1`, [
        view.project.id,
      ]),
    ).rejects.toThrow(/launch_projects_gate_has_approval/);
    await expect(
      attempt(`UPDATE web.launch_projects SET stage = 'research_approved' WHERE id = $1`, [
        view.project.id,
      ]),
    ).rejects.toThrow(/launch_projects_dossier_approved/);
    await expect(
      attempt(`UPDATE web.launch_projects SET approved_dossier_version = 3 WHERE id = $1`, [
        view.project.id,
      ]),
    ).rejects.toThrow(/launch_projects_approved_dossier_fk/);
    await expect(
      attempt(`UPDATE web.launch_stage_changes SET note = 'x' WHERE project_id = $1`, [
        view.project.id,
      ]),
    ).rejects.toThrow(/append-only|not allowed|forbid/i);
    await expect(
      attempt(
        `INSERT INTO web.keywords (id, tenant_id, project_id, query, language, intent, cluster, source, recorded_by_type, recorded_by_id)
         VALUES ($1, $2, $3, 'q', 'th', 'local', 'c', 'chat_recorded', 'user', 'u')`,
        [ids.next(), ref.tenantId, view.project.id],
      ),
    ).rejects.toThrow(/keywords_chat_cited/);
    await expect(
      attempt(
        `INSERT INTO web.geo_questions (id, tenant_id, project_id, question, question_key, language, recorded_by_type, recorded_by_id)
         VALUES ($1, $2, $3, 'q', 'q', 'th', 'user', 'u')`,
        [ids.next(), ref.tenantId, view.project.id],
      ).then(() =>
        attempt(
          `INSERT INTO web.geo_observations (id, tenant_id, project_id, question_id, assistant, observed_on, brand_mentioned, position, recorded_by_type, recorded_by_id)
           SELECT $1, $2, $3, id, 'chatgpt', '2026-12-01', false, 3, 'user', 'u' FROM web.geo_questions WHERE project_id = $3`,
          [ids.next(), ref.tenantId, view.project.id],
        ),
      ),
    ).rejects.toThrow(/geo_observations_position/);
  });
});
