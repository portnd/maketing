import type {
  AudienceDataStore,
  MarketingDailyStore,
  SearchRankingStore,
  SeoReportStore,
} from '@agency-os/analytics';
import type { ContentService } from '@agency-os/content';
import type { InsightService } from '@agency-os/insight';
import { AppError, err, ok, type TenantId, type UserId } from '@agency-os/kernel';
import type {
  BrandId,
  LaunchProjectView,
  LaunchService,
  PerformanceRun,
  RankedOpportunity,
  ResearchDossier,
  ResearchProgramId,
  ResearchProgramService,
  ResearchProgramView,
  ResearchService,
} from '@agency-os/web';
import { describe, expect, it, vi } from 'vitest';
import {
  createContentIdeas,
  createLaunchAdapter,
  createLaunchAnalytics,
  createResearchAdapter,
  createResearchSource,
  MAX_BASELINE_CAMPAIGNS,
  toProgramViewDto,
  toProjectViewDto,
  toRunDto,
} from './web.js';

const TENANT = '01938f3e-0000-7000-8000-000000000001' as TenantId;
const BRAND = '01938f3e-0000-7000-8000-000000000003' as BrandId;
const MEMBER = '01938f3e-0000-7000-8000-0000000000a1' as UserId;
const SCOPE = { tenantId: TENANT, userId: MEMBER };
const REF = { tenantId: TENANT, brandId: BRAND };
const AT = new Date('2026-12-03T03:00:00.000Z');
const USER = { type: 'user' as const, id: MEMBER };
const ID = (n: number) => `01938f3e-0000-7000-8000-${String(n).padStart(12, '0')}`;
const PROGRAM = ID(9) as ResearchProgramId;

/** The fields a launch brief and a research scope share. */
const fields = {
  id: ID(11),
  tenantId: TENANT,
  version: 1,
  goals: ['เพิ่มการจอง'],
  audiences: [
    {
      audience: 'b2c' as const,
      primaryConversion: 'booking_request' as const,
      description: 'คนทำงาน',
    },
  ],
  currentSiteUrl: null,
  constraints: [],
  baseline: {
    capturedAt: AT.toISOString(),
    through: '2026-12-02',
    searchConsoleSyncedThrough: null,
    windows: [],
  },
  createdBy: USER,
  createdAt: AT,
};

const view: LaunchProjectView = {
  project: {
    id: ID(10) as LaunchProjectView['project']['id'],
    tenantId: TENANT,
    brandId: BRAND,
    stage: 'research',
    briefVersion: 1,
    approvedBriefVersion: 1,
    researchProgramId: null,
    researchDossierVersion: null,
    createdBy: USER,
    createdAt: AT,
    updatedAt: AT,
  },
  brief: { ...fields, projectId: ID(10) as LaunchProjectView['project']['id'] },
  history: [
    {
      id: ID(12),
      from: null,
      to: 'intake',
      action: 'created',
      gate: null,
      approvalId: null,
      reason: null,
      note: null,
      actor: USER,
      occurredAt: AT,
    },
  ],
  research: {
    programId: PROGRAM,
    stage: 'collecting',
    approvedDossierVersion: null,
    approved: false,
  },
  next: {
    stage: 'strategy',
    locked: false,
    prompt: 'research_market_and_audience',
    waitingOn: null,
  },
};

const programView: ResearchProgramView = {
  program: {
    id: PROGRAM,
    tenantId: TENANT,
    brandId: BRAND,
    stage: 'submitted',
    openGate: 'research_approved',
    openApprovalId: ID(8),
    scopeVersion: 1,
    submittedDossierVersion: 1,
    approvedDossierVersion: null,
    performanceWaiver: null,
    createdBy: USER,
    createdAt: AT,
    updatedAt: AT,
  },
  scope: { ...fields, programId: PROGRAM },
  next: { prompt: null, waitingOn: 'research_approval' },
  progress: [{ check: 'scope_complete', done: true, have: 1, need: 1 }],
  collectors: [{ name: 'pagespeed', state: 'ready' }],
};

const run: PerformanceRun = {
  id: ID(20) as PerformanceRun['id'],
  tenantId: TENANT,
  programId: PROGRAM,
  url: 'https://brand.example/',
  strategy: 'mobile',
  status: 'succeeded',
  requestedBy: USER,
  requestedAt: AT,
  completedAt: AT,
  measurement: {
    keyMode: 'keyed',
    scores: { performance: 80, accessibility: null, bestPractices: null, seo: null },
    lab: { lcpMs: 2000, cls: 0.01, tbtMs: 100, fcpMs: 900 },
    field: { source: 'crux_api', lcpP75Ms: 2100, inpP75Ms: 150, clsP75: 0.02 },
    analysedAt: AT,
  },
  failureCode: null,
};

const opportunity: RankedOpportunity = {
  id: ID(30) as RankedOpportunity['id'],
  tenantId: TENANT,
  programId: PROGRAM,
  title: 'หัวข้อ',
  cluster: 'price',
  intent: 'commercial',
  audience: 'b2c',
  format: null,
  angle: null,
  status: 'active',
  exclusionReason: null,
  alternativeAngle: null,
  keywordIds: [ID(31)],
  personaIds: [],
  evidenceIds: [ID(32)],
  contentItemId: null,
  sentAt: null,
  recordedBy: USER,
  createdAt: AT,
  updatedAt: AT,
  scoring: {
    demand: 1,
    gap: 2,
    intentFit: 2,
    personaFit: 0,
    score: 0,
    demandSignal: 10,
    bestPosition: null,
    competitorsCover: false,
  },
};

const summary = {
  questions: 0,
  answeredQuestions: 0,
  assistantsCovered: 0,
  answers: 0,
  brandMentions: 0,
  mentionRate: null,
  averagePosition: null,
  brandCitations: 0,
  competitorMentions: [],
  shareOfVoice: null,
  latestObservedOn: null,
  byAssistant: [],
};

const dossier: ResearchDossier = {
  programId: PROGRAM,
  brandId: BRAND,
  stage: 'collecting',
  generatedAt: AT.toISOString(),
  scope: null,
  evidence: { total: 0, bySourceType: [] },
  findings: [],
  personas: [],
  keywords: [],
  competitors: [],
  gaps: [],
  opportunities: [],
  geo: { summary, baseline: null, comparison: null },
  performance: { run: null, waiver: null },
  checks: [
    { id: 'scope_complete', pass: false, reason: 'No research scope has been saved', detail: {} },
  ],
  passed: false,
};

describe('launch DTOs', () => {
  it('turns dates into ISO strings and keeps nulls', () => {
    const dto = toProjectViewDto(view);
    expect(dto.project).toMatchObject({ createdAt: AT.toISOString(), researchProgramId: null });
    expect(dto.research).toEqual(view.research);
    expect(dto.brief).toMatchObject({ createdAt: AT.toISOString(), currentSiteUrl: null });
    expect(dto.history[0]).toMatchObject({ occurredAt: AT.toISOString(), from: null });
    expect(toProjectViewDto({ ...view, brief: null }).brief).toBeNull();
    expect(toRunDto(run)).toMatchObject({
      completedAt: AT.toISOString(),
      measurement: { analysedAt: AT.toISOString(), field: { source: 'crux_api' } },
    });
    expect(
      toRunDto({
        ...run,
        status: 'requested',
        completedAt: null,
        measurement: { ...run.measurement, field: null } as PerformanceRun['measurement'],
      }),
    ).toMatchObject({ completedAt: null, measurement: { field: null } });
    expect(toRunDto({ ...run, measurement: null }).measurement).toBeNull();
  });

  it('maps a research program view, and one before the program exists', () => {
    const dto = toProgramViewDto(programView);
    expect(dto.program).toMatchObject({
      id: PROGRAM,
      openGate: 'research_approved',
      createdAt: AT.toISOString(),
    });
    expect(dto.scope).toMatchObject({ version: 1, createdAt: AT.toISOString() });
    expect(dto.next).toEqual({ prompt: null, waitingOn: 'research_approval' });
    expect(toProgramViewDto({ ...programView, program: null, scope: null })).toMatchObject({
      program: null,
      scope: null,
    });
  });
});

describe('createLaunchAdapter', () => {
  const launches = {
    getProject: vi.fn(() => Promise.resolve(ok(view))),
    saveIntake: vi.fn(() => Promise.resolve(ok(view))),
    approveIntake: vi.fn(() => Promise.resolve(ok(view))),
    reopen: vi.fn(() => Promise.resolve(ok(view))),
    startStrategy: vi.fn(() => Promise.resolve(err(new AppError('CONFLICT', 'x')))),
  } satisfies LaunchService;
  const port = createLaunchAdapter(launches);

  it('acts for the calling user and maps every result', async () => {
    expect(await port.getProject(SCOPE, BRAND)).toMatchObject({ ok: true });
    await port.saveIntake(SCOPE, BRAND, { goals: ['x'], audiences: [] });
    await port.approveIntake(SCOPE, BRAND);
    await port.reopen(SCOPE, BRAND, { to: 'research', reason: 'new_evidence' });
    expect(await port.startStrategy(SCOPE, BRAND)).toMatchObject({ ok: false });
    expect(launches.approveIntake).toHaveBeenCalledWith(REF, USER);
    expect(launches.saveIntake).toHaveBeenCalledWith(REF, { goals: ['x'], audiences: [] }, USER);
    expect(launches.reopen).toHaveBeenCalledWith(
      REF,
      { to: 'research', reason: 'new_evidence' },
      USER,
    );
    expect(launches.startStrategy).toHaveBeenCalledWith(REF, USER);
  });
});

describe('createResearchAdapter', () => {
  const programs = {
    getProgram: vi.fn(() => Promise.resolve(ok(programView))),
    saveScope: vi.fn(() => Promise.resolve(ok(programView))),
    dossier: vi.fn(() => Promise.resolve(ok(dossier))),
    submit: vi.fn(() => Promise.resolve(ok(programView))),
    decide: vi.fn(() => Promise.resolve(err(new AppError('CONFLICT', 'x')))),
    reopen: vi.fn(() => Promise.resolve(ok(programView))),
    setPerformanceWaiver: vi.fn(() => Promise.resolve(ok(programView))),
  } satisfies ResearchProgramService;
  const research = {
    listKeywords: vi.fn(() =>
      Promise.resolve(
        ok({
          range: { from: '2026-11-03', to: '2026-11-30' },
          stats: {
            total: 0,
            clusters: 0,
            byIntent: {
              informational: 0,
              commercial: 0,
              transactional: 0,
              navigational: 0,
              local: 0,
            },
            withVolume: 0,
            withPlannerVolume: 0,
            ranking: 0,
            rankingTop10: 0,
            mentionsHealth: 0,
          },
          keywords: [],
        }),
      ),
    ),
    recordKeyword: vi.fn(() =>
      Promise.resolve(
        ok({
          id: ID(40) as never,
          tenantId: TENANT,
          programId: PROGRAM,
          query: 'q',
          language: 'th' as const,
          intent: 'local' as const,
          cluster: 'c',
          source: 'chat_recorded' as const,
          volume: { min: 1, max: 2, source: 'chat_recorded' as const },
          evidenceId: ID(32),
          mentionsHealth: false,
          recordedBy: USER,
          createdAt: AT,
          updatedAt: AT,
          ranking: { position: 3, clicks: 1, impressions: 9 },
          plannerExport: {
            exportId: ID(41),
            evidenceId: ID(42),
            label: 'Seed keywords',
            shown: '1 – 2',
            exportedOn: '2026-12-01',
            periodFrom: '2025-12-01',
            periodTo: '2026-11-30',
          },
        }),
      ),
    ),
    requestKeywordMetrics: vi.fn(() =>
      Promise.resolve(err(new AppError('DEPENDENCY_UNAVAILABLE', 'x'))),
    ),
    listCompetitors: vi.fn(() =>
      Promise.resolve(
        ok({
          competitors: [
            {
              id: ID(50) as never,
              tenantId: TENANT,
              programId: PROGRAM,
              name: 'Rival',
              siteUrl: 'https://rival.example/',
              host: 'rival.example',
              evidenceId: null,
              recordedBy: USER,
              createdAt: AT,
            },
          ],
          gaps: [
            {
              id: ID(51) as never,
              tenantId: TENANT,
              programId: PROGRAM,
              competitorId: ID(50) as never,
              topic: 't',
              cluster: null,
              pageUrl: 'https://rival.example/t',
              evidenceId: ID(32),
              note: null,
              recordedBy: USER,
              createdAt: AT,
            },
          ],
          rows: [
            {
              key: 't',
              topic: 't',
              cluster: null,
              competitors: [{ id: ID(50), name: 'Rival' }],
              pages: 1,
              coverage: 'absent' as const,
              bestPosition: null,
              brandKeywords: 0,
              isGap: true,
            },
          ],
        }),
      ),
    ),
    recordCompetitor: vi.fn(() => Promise.resolve(err(new AppError('CONFLICT', 'x')))),
    recordGap: vi.fn(() => Promise.resolve(err(new AppError('CONFLICT', 'x')))),
    listOpportunities: vi.fn(() => Promise.resolve(ok([opportunity]))),
    recordOpportunity: vi.fn(() => Promise.resolve(ok(opportunity))),
    sendToContent: vi.fn(() =>
      Promise.resolve(ok({ ...opportunity, contentItemId: ID(60), sentAt: AT })),
    ),
    geo: vi.fn(() =>
      Promise.resolve(
        ok({
          questions: [],
          summary,
          baseline: {
            id: ID(70),
            capturedOn: '2026-12-01',
            summary,
            recordedBy: USER,
            createdAt: AT,
          },
          comparison: {
            baselineCapturedOn: '2026-12-01',
            daysSinceBaseline: 2,
            due: [],
            mentionRateDelta: null,
            shareOfVoiceDelta: null,
            byAssistant: [{ assistant: 'gemini' as const, mentionRateDelta: null }],
          },
          observations: [],
        }),
      ),
    ),
    recordGeoObservation: vi.fn(() =>
      Promise.resolve(
        ok({
          question: {
            id: ID(71) as never,
            tenantId: TENANT,
            programId: PROGRAM,
            question: 'q',
            questionKey: 'q',
            language: 'th' as const,
            recordedBy: USER,
            createdAt: AT,
          },
          observation: {
            id: ID(72) as never,
            tenantId: TENANT,
            programId: PROGRAM,
            questionId: ID(71) as never,
            assistant: 'gemini' as const,
            observedOn: '2026-12-02',
            brandMentioned: false,
            position: null,
            citedUrls: [],
            competitorsMentioned: [],
            summary: null,
            recordedBy: USER,
            createdAt: AT,
          },
        }),
      ),
    ),
    captureGeoBaseline: vi.fn(() =>
      Promise.resolve(
        ok({ id: ID(70), capturedOn: '2026-12-03', summary, recordedBy: USER, createdAt: AT }),
      ),
    ),
    performance: vi.fn(() =>
      Promise.resolve(ok({ currentSiteUrl: null, waiver: 'ไม่มีเว็บเดิม', runs: [run] })),
    ),
    requestPerformanceRun: vi.fn(() =>
      Promise.resolve(ok({ ...run, status: 'requested' as const })),
    ),
  } satisfies ResearchService;
  const port = createResearchAdapter(programs, research);

  it('acts for the calling user and maps every result', async () => {
    expect(await port.getProgram(SCOPE, BRAND)).toMatchObject({
      ok: true,
      value: { program: { id: PROGRAM } },
    });
    await port.saveScope(SCOPE, BRAND, { goals: ['x'], audiences: [] });
    await port.setPerformanceWaiver(SCOPE, BRAND, null);
    expect(programs.saveScope).toHaveBeenCalledWith(REF, { goals: ['x'], audiences: [] }, USER);
    expect(programs.setPerformanceWaiver).toHaveBeenCalledWith(REF, null, USER);
    expect(await port.dossier(SCOPE, BRAND)).toMatchObject({ ok: true, value: { passed: false } });
    expect(await port.submit(SCOPE, BRAND)).toMatchObject({ ok: true });
    expect(programs.submit).toHaveBeenCalledWith(REF, USER);
    expect(await port.decide(SCOPE, BRAND, 'reject', 'n')).toMatchObject({ ok: false });
    expect(programs.decide).toHaveBeenCalledWith(REF, 'reject', MEMBER, 'n');
    await port.reopen(SCOPE, BRAND, 'new_evidence');
    expect(programs.reopen).toHaveBeenCalledWith(REF, 'new_evidence', USER);
    expect(await port.listKeywords(SCOPE, BRAND, { limit: 5 })).toMatchObject({
      ok: true,
      value: { keywords: [] },
    });
    expect(
      await port.recordKeyword(SCOPE, BRAND, {
        query: 'q',
        language: 'th',
        intent: 'local',
        cluster: 'c',
        source: 'chat_recorded',
      }),
    ).toMatchObject({
      ok: true,
      value: { createdAt: AT.toISOString(), volume: { min: 1 }, ranking: { position: 3 } },
    });
    expect(await port.requestKeywordMetrics(SCOPE, BRAND)).toMatchObject({ ok: false });
    expect(await port.listCompetitors(SCOPE, BRAND)).toMatchObject({
      ok: true,
      value: {
        competitors: [{ createdAt: AT.toISOString() }],
        gaps: [{ topic: 't' }],
        rows: [{ isGap: true }],
      },
    });
    expect(
      await port.recordCompetitor(SCOPE, BRAND, { name: 'x', siteUrl: 'https://x.example' }),
    ).toMatchObject({ ok: false });
    expect(
      await port.recordGap(SCOPE, BRAND, ID(50), {
        topic: 't',
        pageUrl: 'https://x.example',
        evidenceId: ID(32),
      }),
    ).toMatchObject({ ok: false });
    expect(await port.listOpportunities(SCOPE, BRAND)).toMatchObject({
      ok: true,
      value: [{ sentAt: null, createdAt: AT.toISOString() }],
    });
    await port.recordOpportunity(SCOPE, BRAND, {
      title: 't',
      cluster: 'c',
      intent: 'local',
      audience: 'b2c',
      keywordIds: [],
      evidenceIds: [],
    });
    expect(await port.sendToContent(SCOPE, BRAND, ID(30))).toMatchObject({
      ok: true,
      value: { contentItemId: ID(60), sentAt: AT.toISOString() },
    });
    expect(await port.geo(SCOPE, BRAND)).toMatchObject({
      ok: true,
      value: { baseline: { createdAt: AT.toISOString() }, comparison: { daysSinceBaseline: 2 } },
    });
    expect(
      await port.recordGeoObservation(SCOPE, BRAND, {
        question: 'q',
        language: 'th',
        assistant: 'gemini',
        observedOn: '2026-12-02',
        brandMentioned: false,
      }),
    ).toMatchObject({
      ok: true,
      value: { question: { question: 'q' }, observation: { assistant: 'gemini' } },
    });
    expect(await port.captureGeoBaseline(SCOPE, BRAND)).toMatchObject({ ok: true });
    expect(await port.performance(SCOPE, BRAND)).toMatchObject({
      ok: true,
      value: { waiver: 'ไม่มีเว็บเดิม', runs: [{ status: 'succeeded' }] },
    });
    expect(await port.requestPerformanceRun(SCOPE, BRAND, 'mobile')).toMatchObject({
      ok: true,
      value: { status: 'requested' },
    });
    expect(research.requestPerformanceRun).toHaveBeenCalledWith(REF, 'mobile', USER);
  });

  it('maps a GEO board without a baseline or comparison', async () => {
    research.geo.mockResolvedValueOnce(
      ok({ questions: [], summary, baseline: null, comparison: null, observations: [] }) as never,
    );
    expect(await port.geo(SCOPE, BRAND)).toMatchObject({
      ok: true,
      value: { baseline: null, comparison: null },
    });
  });
});

describe('createLaunchAnalytics', () => {
  it('sums the daily totals and Meta leads, and passes rankings through', async () => {
    const daily: MarketingDailyStore = {
      marketingDaily: vi.fn(() =>
        Promise.resolve([
          {
            date: '2026-12-01',
            searchClicks: 2,
            searchImpressions: 50,
            sessions: 10,
            engagedSessions: 6,
            keyEvents: 1,
            revenueMinor: 0,
            currency: null,
          },
          {
            date: '2026-12-02',
            searchClicks: 3,
            searchImpressions: 70,
            sessions: 5,
            engagedSessions: 4,
            keyEvents: 2,
            revenueMinor: 0,
            currency: null,
          },
        ] as never),
      ),
    };
    const audience: Pick<AudienceDataStore, 'metaCampaigns'> = {
      metaCampaigns: vi.fn(() =>
        Promise.resolve([
          {
            campaignName: 'a',
            impressions: 1,
            clicks: 1,
            leads: 4,
            spendMinor: 1,
            currency: 'THB',
          },
          {
            campaignName: 'b',
            impressions: 1,
            clicks: 1,
            leads: 1,
            spendMinor: 1,
            currency: 'THB',
          },
        ]),
      ),
    };
    const queryRankings = vi.fn<SearchRankingStore['queryRankings']>(() =>
      Promise.resolve([{ query: 'q', clicks: 1, impressions: 9, position: 4 }]),
    );
    const rankings: SearchRankingStore = { queryRankings };
    const seo: Pick<SeoReportStore, 'searchConsoleSyncedThrough'> = {
      searchConsoleSyncedThrough: vi.fn(() => Promise.resolve(null)),
    };
    const analytics = createLaunchAnalytics({ seo, daily, audience, rankings });
    const range = { from: '2026-12-01', to: '2026-12-02' };
    expect(await analytics.windowTotals(REF, range)).toEqual({
      sessions: 15,
      engagedSessions: 10,
      keyEvents: 3,
      searchClicks: 5,
      searchImpressions: 120,
      metaLeads: 5,
    });
    expect(audience.metaCampaigns).toHaveBeenCalledWith(REF, range, MAX_BASELINE_CAMPAIGNS);
    expect(await analytics.queryRankings(REF, range, { limit: 3 })).toHaveLength(1);
    expect(queryRankings).toHaveBeenCalledWith(REF, range, { limit: 3 });
    expect(await analytics.searchConsoleSyncedThrough(REF)).toBeNull();
  });
});

describe('createResearchSource', () => {
  const insight = {
    evidenceSummary: vi.fn(() =>
      Promise.resolve(
        ok({ total: 3, bySourceType: [{ sourceType: 'pantip' as const, count: 3 }] }),
      ),
    ),
    listEvidence: vi.fn(() => Promise.resolve(ok([{ excerpt: 'คนถามเรื่องราคา' }]))),
    knownEvidence: vi.fn(() => Promise.resolve(ok([ID(32)]))),
    listFindings: vi.fn(() =>
      Promise.resolve(
        ok([
          {
            id: ID(80),
            kind: 'desire',
            audience: null,
            statement: 's',
            evidenceIds: [ID(32)],
            strength: {
              evidence: 1,
              sourceTypes: 1,
              newestObservedOn: '2026-12-01',
              label: 'weak',
            },
          },
        ]),
      ),
    ),
    listPersonas: vi.fn(() =>
      Promise.resolve(
        ok([
          {
            id: ID(81),
            name: 'n',
            audience: 'b2c',
            description: 'd',
            leadGoal: 'line_add',
            cta: 'c',
            status: 'confirmed',
            strength: { label: 'supported' },
            freshUntil: '2027-01-26',
            findingIds: [ID(80)],
          },
        ]),
      ),
    ),
  };
  const source = createResearchSource(insight as unknown as InsightService, 200);

  it('reads insight’s public service and caps every list at its page', async () => {
    expect(await source.evidenceSummary(REF)).toEqual({
      total: 3,
      bySourceType: [{ sourceType: 'pantip', count: 3 }],
    });
    expect(await source.recentExcerpts(REF, 500)).toEqual(['คนถามเรื่องราคา']);
    expect(insight.listEvidence).toHaveBeenCalledWith(REF, { limit: 200 });
    expect(await source.knownEvidence(REF, [])).toEqual([]);
    expect(insight.knownEvidence).not.toHaveBeenCalled();
    expect(await source.knownEvidence(REF, [ID(32)])).toEqual([ID(32)]);
    expect(await source.findings(REF, 50)).toEqual([
      {
        id: ID(80),
        kind: 'desire',
        audience: null,
        statement: 's',
        evidenceIds: [ID(32)],
        strength: { evidence: 1, sourceTypes: 1, label: 'weak' },
      },
    ]);
    expect(await source.personas(REF, 50)).toMatchObject([
      { id: ID(81), status: 'confirmed', strength: 'supported', freshUntil: '2027-01-26' },
    ]);
  });

  it('throws what insight refuses (the brand vanished mid-request)', async () => {
    insight.evidenceSummary.mockResolvedValueOnce(err(new AppError('NOT_FOUND', 'gone')) as never);
    await expect(source.evidenceSummary(REF)).rejects.toThrow('gone');
  });
});

describe('createContentIdeas', () => {
  it('creates a website blog idea with the goal, persona and notes', async () => {
    const createItem = vi.fn(() => Promise.resolve(ok({ id: ID(90) })));
    const ideas = createContentIdeas({ createItem } as unknown as Pick<
      ContentService,
      'createItem'
    >);
    expect(
      await ideas.createIdea(
        REF,
        {
          title: 't',
          audience: 'b2b',
          language: 'en',
          goal: 'b2b_quote',
          personaId: null,
          notes: 'n',
        },
        USER,
      ),
    ).toEqual({ ok: true, value: { itemId: ID(90) } });
    expect(createItem).toHaveBeenCalledWith({
      tenantId: TENANT,
      brandId: BRAND,
      input: {
        format: 'blog_post',
        channel: 'website',
        audience: 'b2b',
        language: 'en',
        title: 't',
        goal: 'b2b_quote',
        personaId: null,
        mediaNotes: 'n',
      },
      status: 'idea',
      actor: USER,
    });
  });
});
