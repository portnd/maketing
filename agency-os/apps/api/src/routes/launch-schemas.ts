import {
  AUDIENCES,
  CHOSEN_EXCLUSIONS,
  COVERAGE,
  DOSSIER_CHECKS,
  EXCLUSION_REASONS,
  FIELD_SOURCES,
  GATES,
  GEO_ASSISTANTS,
  INTENTS,
  KEY_MODES,
  KEYWORD_SOURCES,
  LANGUAGES,
  LAUNCH_STAGES,
  LEAD_GOALS,
  MAX_ANGLE_CHARS,
  MAX_AUDIENCE_DESCRIPTION_CHARS,
  MAX_CITED_URLS,
  MAX_CLUSTER_CHARS,
  MAX_COMPETITOR_MENTION_CHARS,
  MAX_COMPETITOR_NAME_CHARS,
  MAX_COMPETITORS_MENTIONED,
  MAX_CONSTRAINT_CHARS,
  MAX_CONSTRAINTS,
  MAX_GAP_NOTE_CHARS,
  MAX_GEO_SUMMARY_CHARS,
  MAX_GOAL_CHARS,
  MAX_GOALS,
  MAX_OPPORTUNITY_EVIDENCE,
  MAX_OPPORTUNITY_KEYWORDS,
  MAX_OPPORTUNITY_PERSONAS,
  MAX_OPPORTUNITY_TITLE_CHARS,
  MAX_POSITION,
  MAX_QUERY_CHARS,
  MAX_QUESTION_CHARS,
  MAX_TOPIC_CHARS,
  MAX_URL_LENGTH,
  MAX_VOLUME,
  MAX_WAIVER_CHARS,
  OPEN_STAGES,
  OPPORTUNITY_FORMATS,
  OPPORTUNITY_STATUSES,
  PERFORMANCE_STRATEGIES,
  REOPEN_REASONS,
  REOPEN_TARGETS,
  RUN_STATUSES,
  STAGE_ACTIONS,
  VOLUME_SOURCES,
} from '@agency-os/web/contract';
import { z } from 'zod';

/**
 * Request and response schemas of the launch routes (ADR 0044). The DTO types the port and the
 * adapter use are derived from them, so the contract and the code cannot drift.
 */

// Raw text may be longer than the cleaned limit (whitespace collapses); the module checks it.
const text = (max: number) =>
  z
    .string()
    .min(1)
    .max(max * 2);
const https = z.url({ protocol: /^https$/ }).max(MAX_URL_LENGTH);
const actor = z.object({ type: z.enum(['user', 'agent', 'system']), id: z.string() });
const instant = z.iso.datetime({ offset: true });
const day = z.iso.date();

export const brandParams = z.object({ tenantId: z.uuid(), brandId: z.uuid() });

// ---- project ------------------------------------------------------------------------------------

const kpis = z.object({
  sessions: z.number(),
  engagedSessions: z.number(),
  keyEvents: z.number(),
  keyEventRate: z.number().nullable(),
  searchClicks: z.number(),
  searchImpressions: z.number(),
  searchCtr: z.number().nullable(),
  queriesInTop10: z.number().int(),
  metaLeads: z.number(),
});

export const baselineDto = z.object({
  capturedAt: instant,
  through: day,
  searchConsoleSyncedThrough: day.nullable(),
  windows: z.array(z.object({ days: z.number().int(), from: day, to: day, kpis })),
});

const briefAudience = z.object({
  audience: z.enum(AUDIENCES),
  primaryConversion: z.enum(LEAD_GOALS),
  description: z.string(),
});

export const briefDto = z.object({
  version: z.number().int(),
  goals: z.array(z.string()),
  audiences: z.array(briefAudience),
  currentSiteUrl: z.string().nullable(),
  constraints: z.array(z.string()),
  baseline: baselineDto,
  createdBy: actor,
  createdAt: instant,
});
export type BriefDto = z.output<typeof briefDto>;

export const projectDto = z.object({
  id: z.uuid(),
  brandId: z.uuid(),
  stage: z.enum(OPEN_STAGES),
  openGate: z.enum(GATES).nullable(),
  openApprovalId: z.uuid().nullable(),
  briefVersion: z.number().int(),
  approvedBriefVersion: z.number().int().nullable(),
  submittedDossierVersion: z.number().int().nullable(),
  approvedDossierVersion: z.number().int().nullable(),
  performanceWaiver: z.string().nullable(),
  createdBy: actor,
  createdAt: instant,
  updatedAt: instant,
});

export const projectViewDto = z.object({
  project: projectDto,
  brief: briefDto.nullable(),
  history: z.array(
    z.object({
      id: z.uuid(),
      from: z.enum(OPEN_STAGES).nullable(),
      to: z.enum(OPEN_STAGES),
      action: z.enum(STAGE_ACTIONS),
      gate: z.enum(GATES).nullable(),
      approvalId: z.uuid().nullable(),
      reason: z.enum(REOPEN_REASONS).nullable(),
      note: z.string().nullable(),
      actor,
      occurredAt: instant,
    }),
  ),
  next: z.object({
    stage: z.enum(LAUNCH_STAGES).nullable(),
    locked: z.boolean(),
    prompt: z.string().nullable(),
    waitingOn: z.enum(['research_approval', 'client_confirmation']).nullable(),
  }),
  progress: z.array(
    z.object({
      check: z.enum(DOSSIER_CHECKS),
      done: z.boolean(),
      have: z.number().int(),
      need: z.number().int(),
    }),
  ),
  collectors: z.array(
    z.object({
      name: z.enum(['keyword_planner', 'youtube', 'pagespeed']),
      state: z.enum(['ready', 'not_configured']),
      reason: z.string().optional(),
    }),
  ),
});
export type ProjectViewDto = z.output<typeof projectViewDto>;

export const intakeBody = z.strictObject({
  goals: z.array(text(MAX_GOAL_CHARS)).min(1).max(MAX_GOALS),
  audiences: z
    .array(
      z.strictObject({
        audience: z.enum(AUDIENCES),
        primaryConversion: z.enum(LEAD_GOALS),
        description: text(MAX_AUDIENCE_DESCRIPTION_CHARS),
      }),
    )
    .min(1)
    .max(AUDIENCES.length),
  currentSiteUrl: https.nullable().optional(),
  constraints: z.array(text(MAX_CONSTRAINT_CHARS)).max(MAX_CONSTRAINTS).optional(),
});
export type IntakeBody = z.output<typeof intakeBody>;

export const reopenBody = z.strictObject({
  to: z.enum(REOPEN_TARGETS),
  reason: z.enum(REOPEN_REASONS),
  note: z.string().max(1_000).optional(),
});

export type ReopenBody = z.output<typeof reopenBody>;

export const waiverBody = z.strictObject({ reason: text(MAX_WAIVER_CHARS).nullable() });

export const decisionBody = z.strictObject({
  decision: z.enum(['approve', 'reject']),
  note: z.string().max(1_000).optional(),
});

// ---- keywords -----------------------------------------------------------------------------------

const volume = z.object({
  min: z.number().int(),
  max: z.number().int(),
  source: z.enum(VOLUME_SOURCES),
});

/** The approved Keyword Planner export a volume was read from (ADR 0045 §3). */
const plannerExportRef = z.object({
  exportId: z.uuid(),
  evidenceId: z.uuid(),
  label: z.string(),
  shown: z.string(),
  exportedOn: day,
  periodFrom: day,
  periodTo: day,
});

export const keywordDto = z.object({
  id: z.uuid(),
  query: z.string(),
  language: z.enum(LANGUAGES),
  intent: z.enum(INTENTS),
  cluster: z.string(),
  source: z.enum(KEYWORD_SOURCES),
  volume: volume.nullable(),
  evidenceId: z.uuid().nullable(),
  mentionsHealth: z.boolean(),
  ranking: z
    .object({ position: z.number(), clicks: z.number(), impressions: z.number() })
    .nullable(),
  plannerExport: plannerExportRef.nullable(),
  recordedBy: actor,
  createdAt: instant,
  updatedAt: instant,
});
export type KeywordDto = z.output<typeof keywordDto>;

export const universeDto = z.object({
  range: z.object({ from: day, to: day }),
  stats: z.object({
    total: z.number().int(),
    clusters: z.number().int(),
    byIntent: z.object(
      Object.fromEntries(INTENTS.map((intent) => [intent, z.number().int()])) as Record<
        (typeof INTENTS)[number],
        z.ZodNumber
      >,
    ),
    withVolume: z.number().int(),
    withPlannerVolume: z.number().int(),
    ranking: z.number().int(),
    rankingTop10: z.number().int(),
    mentionsHealth: z.number().int(),
  }),
  keywords: z.array(keywordDto),
});
export type UniverseDto = z.output<typeof universeDto>;

export const keywordBody = z.strictObject({
  query: text(MAX_QUERY_CHARS),
  language: z.enum(LANGUAGES),
  intent: z.enum(INTENTS),
  cluster: text(MAX_CLUSTER_CHARS),
  source: z.enum(KEYWORD_SOURCES),
  volume: z
    .strictObject({
      min: z.number().int().min(0).max(MAX_VOLUME),
      max: z.number().int().min(0).max(MAX_VOLUME),
      source: z.enum(VOLUME_SOURCES),
    })
    .nullable()
    .optional(),
  evidenceId: z.uuid().nullable().optional(),
});
export type KeywordBody = z.output<typeof keywordBody>;

// ---- competitors --------------------------------------------------------------------------------

export const competitorDto = z.object({
  id: z.uuid(),
  name: z.string(),
  siteUrl: z.string(),
  host: z.string(),
  evidenceId: z.uuid().nullable(),
  recordedBy: actor,
  createdAt: instant,
});
export type CompetitorDto = z.output<typeof competitorDto>;

export const gapDto = z.object({
  id: z.uuid(),
  competitorId: z.uuid(),
  topic: z.string(),
  cluster: z.string().nullable(),
  pageUrl: z.string(),
  evidenceId: z.uuid(),
  note: z.string().nullable(),
  recordedBy: actor,
  createdAt: instant,
});
export type GapDto = z.output<typeof gapDto>;

const gapRow = z.object({
  key: z.string(),
  topic: z.string(),
  cluster: z.string().nullable(),
  competitors: z.array(z.object({ id: z.string(), name: z.string() })),
  pages: z.number().int(),
  coverage: z.enum(COVERAGE),
  bestPosition: z.number().nullable(),
  brandKeywords: z.number().int(),
  isGap: z.boolean(),
});

export const competitorBoardDto = z.object({
  competitors: z.array(competitorDto),
  gaps: z.array(gapDto),
  rows: z.array(gapRow),
});
export type CompetitorBoardDto = z.output<typeof competitorBoardDto>;

export const competitorBody = z.strictObject({
  name: text(MAX_COMPETITOR_NAME_CHARS),
  siteUrl: https,
  evidenceId: z.uuid().nullable().optional(),
});

export type CompetitorBody = z.output<typeof competitorBody>;

export const gapBody = z.strictObject({
  topic: text(MAX_TOPIC_CHARS),
  cluster: text(MAX_CLUSTER_CHARS).nullable().optional(),
  pageUrl: https,
  evidenceId: z.uuid(),
  note: text(MAX_GAP_NOTE_CHARS).nullable().optional(),
});

export type GapBody = z.output<typeof gapBody>;

// ---- opportunities ------------------------------------------------------------------------------

const scoring = z.object({
  demand: z.number().int(),
  gap: z.number().int(),
  intentFit: z.number().int(),
  personaFit: z.number().int(),
  score: z.number().int(),
  demandSignal: z.number(),
  bestPosition: z.number().nullable(),
  competitorsCover: z.boolean(),
});

const opportunityCore = {
  id: z.uuid(),
  title: z.string(),
  cluster: z.string(),
  intent: z.enum(INTENTS),
  audience: z.enum(AUDIENCES),
  format: z.enum(OPPORTUNITY_FORMATS).nullable(),
  angle: z.string().nullable(),
  status: z.enum(OPPORTUNITY_STATUSES),
  exclusionReason: z.enum(EXCLUSION_REASONS).nullable(),
  alternativeAngle: z.string().nullable(),
  keywordIds: z.array(z.uuid()),
  personaIds: z.array(z.uuid()),
  evidenceIds: z.array(z.uuid()),
  contentItemId: z.uuid().nullable(),
  scoring,
};

export const opportunityDto = z.object({
  ...opportunityCore,
  sentAt: instant.nullable(),
  recordedBy: actor,
  createdAt: instant,
});
export type OpportunityDto = z.output<typeof opportunityDto>;

export const opportunityBody = z.strictObject({
  title: text(MAX_OPPORTUNITY_TITLE_CHARS),
  cluster: text(MAX_CLUSTER_CHARS),
  intent: z.enum(INTENTS),
  audience: z.enum(AUDIENCES),
  format: z.enum(OPPORTUNITY_FORMATS).nullable().optional(),
  angle: text(MAX_ANGLE_CHARS).nullable().optional(),
  keywordIds: z.array(z.uuid()).min(1).max(MAX_OPPORTUNITY_KEYWORDS),
  personaIds: z.array(z.uuid()).max(MAX_OPPORTUNITY_PERSONAS).optional(),
  evidenceIds: z.array(z.uuid()).min(1).max(MAX_OPPORTUNITY_EVIDENCE),
  exclude: z
    .strictObject({
      reason: z.enum(CHOSEN_EXCLUSIONS),
      alternativeAngle: text(MAX_ANGLE_CHARS).nullable().optional(),
    })
    .nullable()
    .optional(),
});

export type OpportunityBody = z.output<typeof opportunityBody>;

// ---- GEO ----------------------------------------------------------------------------------------

const geoSummary = z.object({
  questions: z.number().int(),
  answeredQuestions: z.number().int(),
  assistantsCovered: z.number().int(),
  answers: z.number().int(),
  brandMentions: z.number().int(),
  mentionRate: z.number().nullable(),
  averagePosition: z.number().nullable(),
  brandCitations: z.number().int(),
  competitorMentions: z.array(z.object({ name: z.string(), mentions: z.number().int() })),
  shareOfVoice: z.number().nullable(),
  latestObservedOn: day.nullable(),
  byAssistant: z.array(
    z.object({
      assistant: z.enum(GEO_ASSISTANTS),
      answered: z.number().int(),
      mentions: z.number().int(),
      mentionRate: z.number().nullable(),
      averagePosition: z.number().nullable(),
      citations: z.number().int(),
    }),
  ),
});

const geoComparison = z.object({
  baselineCapturedOn: day,
  daysSinceBaseline: z.number().int(),
  due: z.array(z.number().int()),
  mentionRateDelta: z.number().nullable(),
  shareOfVoiceDelta: z.number().nullable(),
  byAssistant: z.array(
    z.object({ assistant: z.enum(GEO_ASSISTANTS), mentionRateDelta: z.number().nullable() }),
  ),
});

export const geoQuestionDto = z.object({
  id: z.uuid(),
  question: z.string(),
  language: z.enum(LANGUAGES),
  recordedBy: actor,
  createdAt: instant,
});

export const geoObservationDto = z.object({
  id: z.uuid(),
  questionId: z.uuid(),
  assistant: z.enum(GEO_ASSISTANTS),
  observedOn: day,
  brandMentioned: z.boolean(),
  position: z.number().int().nullable(),
  citedUrls: z.array(z.string()),
  competitorsMentioned: z.array(z.string()),
  summary: z.string().nullable(),
  recordedBy: actor,
  createdAt: instant,
});

export const geoBaselineDto = z.object({
  id: z.uuid(),
  capturedOn: day,
  summary: geoSummary,
  recordedBy: actor,
  createdAt: instant,
});
export type GeoBaselineDto = z.output<typeof geoBaselineDto>;

export const geoBoardDto = z.object({
  questions: z.array(geoQuestionDto),
  summary: geoSummary,
  baseline: geoBaselineDto.nullable(),
  comparison: geoComparison.nullable(),
  observations: z.array(geoObservationDto),
});
export type GeoBoardDto = z.output<typeof geoBoardDto>;

export const geoRecordedDto = z.object({
  question: geoQuestionDto,
  observation: geoObservationDto,
});
export type GeoRecordedDto = z.output<typeof geoRecordedDto>;

export const geoObservationBody = z.strictObject({
  question: text(MAX_QUESTION_CHARS),
  language: z.enum(LANGUAGES),
  assistant: z.enum(GEO_ASSISTANTS),
  observedOn: day,
  brandMentioned: z.boolean(),
  position: z.number().int().min(1).max(MAX_POSITION).nullable().optional(),
  citedUrls: z.array(https).max(MAX_CITED_URLS).optional(),
  competitorsMentioned: z
    .array(text(MAX_COMPETITOR_MENTION_CHARS))
    .max(MAX_COMPETITORS_MENTIONED)
    .optional(),
  summary: text(MAX_GEO_SUMMARY_CHARS).nullable().optional(),
});

export type GeoObservationBody = z.output<typeof geoObservationBody>;

// ---- performance --------------------------------------------------------------------------------

const scores = z.object({
  performance: z.number().int(),
  accessibility: z.number().int().nullable(),
  bestPractices: z.number().int().nullable(),
  seo: z.number().int().nullable(),
});
const lab = z.object({
  lcpMs: z.number().nullable(),
  cls: z.number().nullable(),
  tbtMs: z.number().nullable(),
  fcpMs: z.number().nullable(),
});
const field = z.object({
  source: z.enum(FIELD_SOURCES),
  lcpP75Ms: z.number().nullable(),
  inpP75Ms: z.number().nullable(),
  clsP75: z.number().nullable(),
});

export const runDto = z.object({
  id: z.uuid(),
  url: z.string(),
  strategy: z.enum(PERFORMANCE_STRATEGIES),
  status: z.enum(RUN_STATUSES),
  requestedBy: actor,
  requestedAt: instant,
  completedAt: instant.nullable(),
  measurement: z
    .object({
      keyMode: z.enum(KEY_MODES),
      scores,
      lab,
      field: field.nullable(),
      analysedAt: instant,
    })
    .nullable(),
  failureCode: z.string().nullable(),
});
export type RunDto = z.output<typeof runDto>;

export const performanceBoardDto = z.object({
  currentSiteUrl: z.string().nullable(),
  waiver: z.string().nullable(),
  runs: z.array(runDto),
});
export type PerformanceBoardDto = z.output<typeof performanceBoardDto>;

export const runBody = z.strictObject({ strategy: z.enum(PERFORMANCE_STRATEGIES) });

// ---- dossier ------------------------------------------------------------------------------------

export const dossierDto = z.object({
  projectId: z.uuid(),
  brandId: z.uuid(),
  stage: z.enum(OPEN_STAGES),
  generatedAt: instant,
  brief: z
    .object({
      version: z.number().int(),
      goals: z.array(z.string()),
      audiences: z.array(briefAudience),
      currentSiteUrl: z.string().nullable(),
      constraints: z.array(z.string()),
      baseline: baselineDto,
    })
    .nullable(),
  evidence: z.object({
    total: z.number().int(),
    bySourceType: z.array(z.object({ sourceType: z.string(), count: z.number().int() })),
  }),
  findings: z.array(
    z.object({
      id: z.uuid(),
      kind: z.string(),
      audience: z.enum(AUDIENCES).nullable(),
      statement: z.string(),
      strength: z.enum(['supported', 'weak']),
      evidence: z.number().int(),
      sourceTypes: z.number().int(),
      evidenceIds: z.array(z.uuid()),
    }),
  ),
  personas: z.array(
    z.object({
      id: z.uuid(),
      name: z.string(),
      audience: z.enum(AUDIENCES),
      description: z.string(),
      leadGoal: z.string(),
      cta: z.string(),
      status: z.string(),
      strength: z.enum(['supported', 'weak']),
      freshUntil: day.nullable(),
      findingIds: z.array(z.uuid()),
    }),
  ),
  keywords: z.array(
    keywordDto
      .pick({
        id: true,
        query: true,
        language: true,
        intent: true,
        cluster: true,
        source: true,
        volume: true,
        evidenceId: true,
        mentionsHealth: true,
        ranking: true,
      })
      // Dossiers submitted before ADR 0045 have no marking.
      .extend({ plannerExport: plannerExportRef.nullable().optional() }),
  ),
  competitors: z.array(
    z.object({ id: z.uuid(), name: z.string(), siteUrl: z.string(), gaps: z.number().int() }),
  ),
  gaps: z.array(gapRow),
  opportunities: z.array(z.object(opportunityCore)),
  geo: z.object({
    summary: geoSummary,
    baseline: z.object({ capturedOn: day, summary: geoSummary }).nullable(),
    comparison: geoComparison.nullable(),
  }),
  performance: z.object({
    run: z
      .object({
        url: z.string(),
        strategy: z.enum(PERFORMANCE_STRATEGIES),
        measuredOn: day,
        scores,
        lab,
        field: field.nullable(),
      })
      .nullable(),
    waiver: z.string().nullable(),
  }),
  checks: z.array(
    z.object({
      id: z.enum(DOSSIER_CHECKS),
      pass: z.boolean(),
      reason: z.string(),
      detail: z.record(z.string(), z.union([z.number(), z.string(), z.boolean(), z.null()])),
    }),
  ),
  passed: z.boolean(),
});
export type DossierDto = z.output<typeof dossierDto>;
