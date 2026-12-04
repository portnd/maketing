/**
 * Launch and brand research API responses (ADR 0044, ADR 0047) as the console receives them, for
 * view and export tests.
 */
import type { LaunchProjectView } from '../src/server/api/launch-client';
import type {
  CompetitorBoard,
  Dossier,
  GeoBoard,
  KeywordUniverse,
  Opportunity,
  PerformanceBoard,
  ResearchProgramView,
} from '../src/server/api/research-client';

const AT = '2026-12-03T03:00:00.000Z';
const CHAT = { type: 'agent' as const, id: 'claude-chat:u-1' };
export const OPPORTUNITY_ID = '01938f3e-0000-7000-8000-0000000000a5';
export const PROGRAM_ID = '01938f3e-0000-7000-8000-0000000000b1';

const kpis = {
  sessions: 400,
  engagedSessions: 250,
  keyEvents: 20,
  keyEventRate: 0.05,
  searchClicks: 90,
  searchImpressions: 3000,
  searchCtr: 0.03,
  queriesInTop10: 4,
  metaLeads: 7,
};

const baseline = {
  capturedAt: AT,
  through: '2026-12-02',
  searchConsoleSyncedThrough: '2026-11-30',
  windows: [
    { days: 28, from: '2026-11-05', to: '2026-12-02', kpis },
    {
      days: 90,
      from: '2026-09-04',
      to: '2026-12-02',
      kpis: { ...kpis, keyEventRate: null, searchCtr: null },
    },
  ],
};

export function projectView(
  overrides: Partial<LaunchProjectView['project']> = {},
  next: Partial<LaunchProjectView['next']> = {},
  research: Partial<LaunchProjectView['research']> = {},
): LaunchProjectView {
  return {
    project: {
      id: '01938f3e-0000-7000-8000-0000000000a1',
      brandId: '01938f3e-0000-7000-8000-000000000002',
      stage: 'research',
      briefVersion: 1,
      approvedBriefVersion: 1,
      researchProgramId: null,
      researchDossierVersion: null,
      createdBy: CHAT,
      createdAt: AT,
      updatedAt: AT,
      ...overrides,
    },
    brief: scope(),
    history: [
      {
        id: '01938f3e-0000-7000-8000-0000000000c1',
        from: null,
        to: 'intake',
        action: 'created',
        gate: null,
        approvalId: null,
        reason: null,
        note: null,
        actor: CHAT,
        occurredAt: AT,
      },
      {
        id: '01938f3e-0000-7000-8000-0000000000c2',
        from: 'research',
        to: 'intake',
        action: 'reopened',
        gate: null,
        approvalId: null,
        reason: 'brief_changed',
        note: 'ลูกค้าเปลี่ยนเป้า',
        actor: CHAT,
        occurredAt: AT,
      },
      {
        id: '01938f3e-0000-7000-8000-0000000000c3',
        from: 'research',
        to: 'research',
        action: 'gate_rejected',
        gate: 'research_approved',
        approvalId: '01938f3e-0000-7000-8000-0000000000c4',
        reason: null,
        note: null,
        actor: CHAT,
        occurredAt: AT,
      },
    ],
    research: {
      programId: PROGRAM_ID,
      stage: 'collecting',
      approvedDossierVersion: null,
      approved: false,
      ...research,
    },
    next: {
      stage: 'strategy',
      locked: false,
      prompt: 'research_market_and_audience',
      waitingOn: null,
      ...next,
    },
  };
}

/** The scope (or the launch brief: the same fields). */
function scope() {
  return {
    version: 1,
    goals: ['เพิ่มการจอง session ที่บ้าน'],
    audiences: [
      {
        audience: 'b2c' as const,
        primaryConversion: 'booking_request' as const,
        description: 'คนทำงานที่เครียดสะสม',
      },
      { audience: 'b2b' as const, primaryConversion: 'b2b_quote' as const, description: 'ฝ่าย HR' },
    ],
    currentSiteUrl: 'https://brand.example/',
    constraints: ['ห้ามอ้างผลทางการแพทย์'],
    baseline,
    createdBy: CHAT,
    createdAt: AT,
  };
}

export function programView(
  overrides: Partial<NonNullable<ResearchProgramView['program']>> = {},
  next: Partial<ResearchProgramView['next']> = {},
): ResearchProgramView {
  return {
    program: {
      id: PROGRAM_ID,
      brandId: '01938f3e-0000-7000-8000-000000000002',
      stage: 'collecting',
      openGate: null,
      openApprovalId: null,
      scopeVersion: 1,
      submittedDossierVersion: null,
      approvedDossierVersion: null,
      performanceWaiver: null,
      createdBy: CHAT,
      createdAt: AT,
      updatedAt: AT,
      ...overrides,
    },
    scope: scope(),
    next: { prompt: 'research_market_and_audience', waitingOn: null, ...next },
    progress: [
      { check: 'keyword_universe', done: false, have: 12, need: 150 },
      { check: 'scope_complete', done: true, have: 1, need: 1 },
    ],
    collectors: [
      {
        name: 'keyword_planner',
        state: 'not_configured',
        reason: 'keyword_planner_not_configured',
      },
      { name: 'pagespeed', state: 'ready' },
    ],
  };
}

export const universe = (): KeywordUniverse => ({
  range: { from: '2026-11-03', to: '2026-11-30' },
  stats: {
    total: 2,
    clusters: 1,
    byIntent: { informational: 0, commercial: 1, transactional: 0, navigational: 0, local: 1 },
    withVolume: 1,
    withPlannerVolume: 0,
    ranking: 1,
    rankingTop10: 0,
    mentionsHealth: 1,
  },
  keywords: [
    {
      id: '01938f3e-0000-7000-8000-0000000000b1',
      query: 'ซาวด์บาธ ราคา',
      language: 'th',
      intent: 'commercial',
      cluster: 'price',
      source: 'search_console',
      volume: null,
      plannerExport: null,
      evidenceId: null,
      mentionsHealth: false,
      ranking: { position: 12.3, clicks: 4, impressions: 300 },
      recordedBy: CHAT,
      createdAt: AT,
      updatedAt: AT,
    },
    {
      id: '01938f3e-0000-7000-8000-0000000000b2',
      query: 'ซาวด์บาธ นอนไม่หลับ',
      language: 'th',
      intent: 'local',
      cluster: 'price',
      source: 'chat_recorded',
      volume: { min: 100, max: 1000, source: 'chat_recorded' },
      plannerExport: null,
      evidenceId: '01938f3e-0000-7000-8000-0000000000e1',
      mentionsHealth: true,
      ranking: null,
      recordedBy: CHAT,
      createdAt: AT,
      updatedAt: AT,
    },
  ],
});

/** An approved Keyword Planner export's marking on a keyword (ADR 0045). */
export const plannerMark = (): NonNullable<
  KeywordUniverse['keywords'][number]['plannerExport']
> => ({
  exportId: '01938f3e-0000-7000-8000-0000000000f7',
  evidenceId: '01938f3e-0000-7000-8000-0000000000e7',
  label: 'Planner TH ธ.ค.',
  shown: '1K – 10K',
  exportedOn: '2026-12-01',
  periodFrom: '2025-12-01',
  periodTo: '2026-11-30',
});

export const competitors = (): CompetitorBoard => ({
  competitors: [
    {
      id: '01938f3e-0000-7000-8000-0000000000d1',
      name: 'Rival Studio',
      siteUrl: 'https://rival.example/',
      host: 'rival.example',
      evidenceId: null,
      recordedBy: CHAT,
      createdAt: AT,
    },
  ],
  gaps: [],
  rows: [
    {
      key: 'corporate',
      topic: 'ราคาแพ็กเกจองค์กร',
      cluster: 'corporate',
      competitors: [{ id: '01938f3e-0000-7000-8000-0000000000d1', name: 'Rival Studio' }],
      pages: 1,
      coverage: 'page_two',
      bestPosition: 14,
      brandKeywords: 1,
      isGap: true,
    },
    {
      key: 'gong',
      topic: 'Gong bath',
      cluster: null,
      competitors: [{ id: '01938f3e-0000-7000-8000-0000000000d1', name: 'Rival Studio' }],
      pages: 1,
      coverage: 'top_10',
      bestPosition: null,
      brandKeywords: 1,
      isGap: false,
    },
  ],
});

const scoring = {
  demand: 2,
  gap: 3,
  intentFit: 2,
  personaFit: 3,
  score: 36,
  demandSignal: 300,
  bestPosition: 12.3,
  competitorsCover: true,
};

export function opportunity(overrides: Partial<Opportunity> = {}): Opportunity {
  return {
    id: OPPORTUNITY_ID,
    title: 'ซาวด์บาธที่บ้าน ราคาเท่าไหร่',
    cluster: 'price',
    intent: 'commercial',
    audience: 'b2c',
    format: 'article',
    angle: 'ราคาแบบแพ็กเกจ',
    status: 'active',
    exclusionReason: null,
    alternativeAngle: null,
    keywordIds: ['01938f3e-0000-7000-8000-0000000000b1'],
    personaIds: [],
    evidenceIds: ['01938f3e-0000-7000-8000-0000000000e1'],
    contentItemId: null,
    scoring,
    sentAt: null,
    recordedBy: CHAT,
    createdAt: AT,
    ...overrides,
  };
}

const summary = {
  questions: 2,
  answeredQuestions: 1,
  assistantsCovered: 1,
  answers: 1,
  brandMentions: 1,
  mentionRate: 1,
  averagePosition: 2,
  brandCitations: 0,
  competitorMentions: [{ name: 'Rival Studio', mentions: 1 }],
  shareOfVoice: 0.5,
  latestObservedOn: '2026-12-02',
  byAssistant: [
    {
      assistant: 'chatgpt' as const,
      answered: 1,
      mentions: 1,
      mentionRate: 1,
      averagePosition: 2,
      citations: 0,
    },
  ],
};

export const geo = (): GeoBoard => ({
  questions: [],
  summary,
  baseline: {
    id: '01938f3e-0000-7000-8000-0000000000f1',
    capturedOn: '2026-11-01',
    summary: { ...summary, mentionRate: 0.5, shareOfVoice: 0.25 },
    recordedBy: CHAT,
    createdAt: AT,
  },
  comparison: {
    baselineCapturedOn: '2026-11-01',
    daysSinceBaseline: 32,
    due: [30],
    mentionRateDelta: 0.5,
    shareOfVoiceDelta: -0.1,
    byAssistant: [{ assistant: 'chatgpt', mentionRateDelta: 0.5 }],
  },
  observations: [],
});

export const performance = (): PerformanceBoard => ({
  currentSiteUrl: 'https://brand.example/',
  waiver: null,
  runs: [
    {
      id: '01938f3e-0000-7000-8000-0000000000f2',
      url: 'https://brand.example/',
      strategy: 'mobile',
      status: 'succeeded',
      requestedBy: CHAT,
      requestedAt: AT,
      completedAt: AT,
      measurement: {
        keyMode: 'keyless',
        scores: { performance: 71, accessibility: 90, bestPractices: 100, seo: null },
        lab: { lcpMs: 3100, cls: 0.02, tbtMs: 250, fcpMs: 1400 },
        field: { source: 'psi_origin', lcpP75Ms: 2600, inpP75Ms: 600, clsP75: null },
        analysedAt: AT,
      },
      failureCode: null,
    },
    {
      id: '01938f3e-0000-7000-8000-0000000000f3',
      url: 'https://brand.example/',
      strategy: 'desktop',
      status: 'failed',
      requestedBy: CHAT,
      requestedAt: AT,
      completedAt: AT,
      measurement: null,
      failureCode: 'page_not_measurable',
    },
  ],
});

export function dossier(overrides: Partial<Dossier> = {}): Dossier {
  const view = programView();
  const fields = scope();
  const board = geo();
  return {
    programId: PROGRAM_ID,
    brandId: view.program?.brandId ?? '',
    stage: 'collecting',
    generatedAt: AT,
    scope: {
      version: fields.version,
      goals: fields.goals,
      audiences: fields.audiences,
      currentSiteUrl: fields.currentSiteUrl,
      constraints: fields.constraints,
      baseline: fields.baseline,
    },
    evidence: { total: 36, bySourceType: [{ sourceType: 'pantip', count: 36 }] },
    findings: [
      {
        id: '01938f3e-0000-7000-8000-0000000000e2',
        kind: 'pain_point',
        audience: 'b2c',
        statement: 'อยากพักผ่อน | หลังเลิกงาน',
        strength: 'supported',
        evidence: 3,
        sourceTypes: 2,
        evidenceIds: [],
      },
      {
        id: '01938f3e-0000-7000-8000-0000000000e3',
        kind: 'desire',
        audience: null,
        statement: 'อยากรู้ราคา',
        strength: 'weak',
        evidence: 1,
        sourceTypes: 1,
        evidenceIds: [],
      },
    ],
    personas: [
      {
        id: '01938f3e-0000-7000-8000-0000000000e4',
        name: 'คนทำงานที่อยากพัก',
        audience: 'b2c',
        description: 'ทำงานในเมือง',
        leadGoal: 'booking_request',
        cta: 'จอง',
        status: 'confirmed',
        strength: 'supported',
        freshUntil: '2027-01-26',
        findingIds: [],
      },
    ],
    keywords: universe().keywords.map((keyword) => ({
      id: keyword.id,
      query: keyword.query,
      language: keyword.language,
      intent: keyword.intent,
      cluster: keyword.cluster,
      source: keyword.source,
      volume: keyword.volume,
      plannerExport: keyword.plannerExport,
      evidenceId: keyword.evidenceId,
      mentionsHealth: keyword.mentionsHealth,
      ranking: keyword.ranking,
    })),
    competitors: [
      {
        id: '01938f3e-0000-7000-8000-0000000000d1',
        name: 'Rival Studio',
        siteUrl: 'https://rival.example/',
        gaps: 1,
      },
    ],
    gaps: competitors().rows,
    opportunities: [
      opportunity(),
      opportunity({
        id: '01938f3e-0000-7000-8000-0000000000a6',
        title: '=ซาวด์บาธรักษาโรคนอนไม่หลับ',
        status: 'excluded',
        exclusionReason: 'health_condition',
        alternativeAngle: 'พักผ่อนอย่างลึก',
        scoring: { ...scoring, score: 0 },
      }),
    ].map(({ sentAt: _sentAt, recordedBy: _recordedBy, createdAt: _createdAt, ...row }) => row),
    geo: { summary: board.summary, baseline: board.baseline, comparison: board.comparison },
    performance: {
      run: {
        url: 'https://brand.example/',
        strategy: 'mobile',
        measuredOn: '2026-12-02',
        scores: { performance: 71, accessibility: 90, bestPractices: 100, seo: 92 },
        lab: { lcpMs: 3100, cls: 0.02, tbtMs: 250, fcpMs: 1400 },
        field: null,
      },
      waiver: null,
    },
    checks: [
      {
        id: 'scope_complete',
        pass: true,
        reason: 'The scope has goals, audiences and a baseline',
        detail: {},
      },
      {
        id: 'keyword_universe',
        pass: false,
        reason: 'Needs at least 150 keywords with intent',
        detail: { keywords: 2 },
      },
    ],
    passed: false,
    ...overrides,
  };
}
