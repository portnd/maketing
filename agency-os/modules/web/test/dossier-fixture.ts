/**
 * A Research Dossier that passes every check (client #1's shape: B2C and B2B, Thai), for the
 * checker's tests and the launch_research eval's fixture dossiers. Each test breaks one thing.
 */
import type { DossierInputs } from '../src/domain/dossier.js';
import { geoSummary, type GeoObservation, type GeoQuestion } from '../src/domain/geo.js';

const id = (prefix: string, n: number) =>
  `0190a000-0000-7000-8000-${prefix}${String(n).padStart(12 - prefix.length, '0')}`;

const ASSISTANTS = ['chatgpt', 'gemini'] as const;

function geo() {
  const questions: GeoQuestion[] = Array.from({ length: 20 }, (_, n) => ({
    id: id('9', n) as GeoQuestion['id'],
    tenantId: id('1', 0) as GeoQuestion['tenantId'],
    programId: id('2', 0) as GeoQuestion['programId'],
    question: `คำถามที่ ${String(n + 1)} เรื่องซาวด์บาธ`,
    questionKey: `คำถามที่ ${String(n + 1)} เรื่องซาวด์บาธ`,
    language: 'th',
    recordedBy: { type: 'agent', id: 'claude-chat:u-1' },
    createdAt: new Date('2026-12-01T00:00:00Z'),
  }));
  const observations: GeoObservation[] = questions.flatMap((question, n) =>
    ASSISTANTS.map((assistant) => ({
      id: `${question.id}-${assistant}` as GeoObservation['id'],
      tenantId: question.tenantId,
      programId: question.programId,
      questionId: question.id,
      assistant,
      observedOn: '2026-12-01',
      brandMentioned: n % 4 === 0,
      position: n % 4 === 0 ? 2 : null,
      citedUrls: [],
      competitorsMentioned: ['Rival Studio'],
      summary: null,
      recordedBy: question.recordedBy,
      createdAt: question.createdAt,
    })),
  );
  return geoSummary(questions, observations, 'brand.example');
}

export function passingDossierInputs(): DossierInputs {
  const summary = geo();
  const findingIds = Array.from({ length: 4 }, (_, n) => id('f', n));
  return {
    healthGuard: true,
    programId: id('2', 0),
    brandId: id('3', 0),
    stage: 'collecting',
    generatedAt: '2026-12-03T03:00:00.000Z',
    scope: {
      version: 1,
      goals: ['เพิ่มการจอง session ที่บ้าน', 'ได้ลูกค้าองค์กรมากขึ้น'],
      audiences: [
        {
          audience: 'b2c',
          primaryConversion: 'booking_request',
          description: 'คนทำงานที่เครียดสะสมและอยากพักผ่อน',
        },
        {
          audience: 'b2b',
          primaryConversion: 'b2b_quote',
          description: 'ฝ่าย HR ที่จัดกิจกรรม wellbeing',
        },
      ],
      currentSiteUrl: 'https://brand.example/',
      constraints: [],
      baseline: {
        capturedAt: '2026-12-03T03:00:00.000Z',
        through: '2026-12-02',
        searchConsoleSyncedThrough: '2026-11-30',
        windows: [],
      },
    },
    evidence: {
      total: 36,
      bySourceType: [
        { sourceType: 'search_console', count: 10 },
        { sourceType: 'pantip', count: 9 },
        { sourceType: 'serp', count: 9 },
        { sourceType: 'competitor_site', count: 8 },
      ],
    },
    evidenceExcerpts: ['คนค้นคำว่าราคาซาวด์บาธมากที่สุด', 'HR ถามเรื่องจำนวนคนต่อรอบ'],
    findings: findingIds.map((findingId, n) => ({
      id: findingId,
      kind: 'pain_point',
      audience: n < 2 ? 'b2c' : 'b2b',
      statement: n < 2 ? 'อยากพักผ่อนหลังวันทำงานที่เครียด' : 'ต้องการกิจกรรมที่จัดง่ายสำหรับทีม',
      strength: 'supported',
      evidence: 4,
      sourceTypes: 2,
      evidenceIds: [id('e', n)],
    })),
    personas: [
      {
        id: id('d', 1),
        name: 'คนทำงานที่อยากพัก',
        audience: 'b2c',
        description: 'ทำงานในเมือง เครียดสะสม อยากพักผ่อนลึก',
        leadGoal: 'booking_request',
        cta: 'จอง session ที่บ้าน',
        status: 'confirmed',
        strength: 'supported',
        freshUntil: '2027-01-26',
        findingIds: findingIds.slice(0, 2),
      },
      {
        id: id('d', 2),
        name: 'HR สายดูแลทีม',
        audience: 'b2b',
        description: 'จัดกิจกรรม wellbeing ให้พนักงาน',
        leadGoal: 'b2b_quote',
        cta: 'ขอใบเสนอราคา',
        status: 'confirmed',
        strength: 'supported',
        freshUntil: '2027-01-26',
        findingIds: findingIds.slice(2),
      },
    ],
    keywords: Array.from({ length: 150 }, (_, n) => ({
      id: id('b', n),
      query: `ซาวด์บาธ ${String(n)}`,
      language: 'th',
      intent: n % 2 === 0 ? 'commercial' : 'local',
      cluster: `cluster ${String(n % 10)}`,
      source: 'search_console',
      volume: null,
      evidenceId: null,
      mentionsHealth: false,
      ranking: { position: 12, clicks: 1, impressions: 40 },
    })),
    competitors: Array.from({ length: 5 }, (_, n) => ({
      id: id('c', n),
      name: `Rival ${String(n)}`,
      siteUrl: `https://rival${String(n)}.example/`,
      gaps: 2,
    })),
    gaps: [],
    gapNotes: ['มีหน้าราคาชัดเจน'],
    opportunities: Array.from({ length: 20 }, (_, n) => ({
      id: id('a', n),
      title: `หัวข้อที่ ${String(n + 1)}`,
      cluster: `cluster ${String(n % 10)}`,
      intent: 'commercial',
      audience: n % 2 === 0 ? 'b2c' : 'b2b',
      format: 'article',
      angle: null,
      status: 'active',
      exclusionReason: null,
      alternativeAngle: null,
      keywordIds: [id('b', n)],
      personaIds: [id('d', n % 2 === 0 ? 1 : 2)],
      evidenceIds: [id('e', 0)],
      contentItemId: null,
      scoring: {
        demand: 1,
        gap: 3,
        intentFit: 2,
        personaFit: 3,
        score: 18,
        demandSignal: 40,
        bestPosition: 12,
        competitorsCover: true,
      },
    })),
    geo: { summary, baseline: { capturedOn: '2026-12-02', summary }, comparison: null },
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
  };
}
