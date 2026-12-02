import { z } from 'zod';
import type { Send } from './pipeline-api.js';

/**
 * The Growth Content Loop part of the Agency OS API (ADR 0040), as the MCP server reads it:
 * trend signals, the lead scorecard, the playbook and the brand's freshness settings. Every
 * response is validated; text inside it (topics, summaries, statements) was written by people,
 * the chat or strangers on public pages, and the tools say so.
 */

const uuid = z.uuid();
const isoDate = z.iso.date();
const int = z.int();

export const trendSignalSchema = z.object({
  id: uuid,
  brandId: uuid,
  sourceType: z.string(),
  topic: z.string(),
  summary: z.string(),
  sourceUrl: z.string().optional(),
  relatedOffer: z.string().optional(),
  relatedAudience: z.string().optional(),
  status: z.string(),
  state: z.string(),
  momentum: int,
  peakMomentum: int,
  stateChangedAt: z.string(),
  firstObservedOn: isoDate,
  lastObservedOn: isoDate,
  observationCount: int,
});
const trendsSchema = z.object({ items: z.array(trendSignalSchema) });
const recordedSchema = z.object({ signal: trendSignalSchema, created: z.boolean() });

const evaluationSchema = z.object({
  outcome: z.string(),
  from: isoDate,
  to: isoDate,
  scopeItems: int,
  otherItems: int,
  scopeValue: z.number().optional(),
  otherValue: z.number().optional(),
});

export const lessonSchema = z.object({
  id: uuid,
  brandId: uuid,
  statement: z.string(),
  area: z.string(),
  metric: z.string(),
  direction: z.string(),
  scope: z.object({
    format: z.string().optional(),
    channel: z.string().optional(),
    hookType: z.string().optional(),
    audience: z.string().optional(),
    goal: z.string().optional(),
  }),
  evidence: z.object({
    itemIds: z.array(z.string()),
    metricDeltas: z.array(z.object({ label: z.string(), from: z.number(), to: z.number() })),
    reviewerComments: int,
  }),
  evidenceFrom: isoDate,
  evidenceTo: isoDate,
  evaluation: evaluationSchema,
  status: z.string(),
  pendingAction: z.string().optional(),
  lastConfirmedAt: z.string().optional(),
  lastCheckedAt: z.string().optional(),
  lastCheck: evaluationSchema.optional(),
  staleReason: z.string().optional(),
  staleSince: z.string().optional(),
  createdAt: z.string(),
});
const lessonsSchema = z.object({ items: z.array(lessonSchema) });

const qualityShape = {
  firstDecisions: int,
  firstPassRate: z.number().optional(),
  firstApprovals: int,
  revisionsPerItem: z.number().optional(),
  medianHoursToApprove: z.number().optional(),
  submissions: int,
  findingsPerSubmission: z.number().optional(),
};
const trendRefSchema = z.object({
  signalId: z.string(),
  topic: z.string(),
  state: z.string(),
  since: z.string(),
  lastObservedOn: isoDate,
});

export const scorecardSchema = z.object({
  today: isoDate,
  halfLifeWeeks: int,
  attributionDays: int,
  weeks: z.array(
    z.object({
      week: isoDate,
      published: int,
      sessions: int,
      leads: int,
      leadsPerPublished: z.number().optional(),
      ...qualityShape,
    }),
  ),
  topItems: z.array(
    z.object({
      itemId: z.string(),
      title: z.string(),
      format: z.string(),
      channel: z.string(),
      hookType: z.string().optional(),
      goal: z.string().optional(),
      variantGroup: z.string().optional(),
      variantLabel: z.string().optional(),
      publishedOn: isoDate,
      sessions: int,
      keyEvents: int,
      metaLeads: int,
      leads: int,
      score: z.number(),
    }),
  ),
  workingNow: z.array(
    z.object({
      dimension: z.string(),
      value: z.string(),
      items: int,
      leads: int,
      score: z.number(),
      latestPublishedOn: isoDate,
    }),
  ),
  stoppedWorking: z.object({
    fatigued: z.array(
      z.object({
        dimension: z.string(),
        value: z.string(),
        recentItems: int,
        baselineItems: int,
        recentLeadsPerItem: z.number(),
        baselineLeadsPerItem: z.number(),
        since: isoDate,
      }),
    ),
    fadingTrends: z.array(trendRefSchema),
  }),
  abTests: z.array(
    z.object({
      variantGroup: z.string(),
      window: z.object({ from: isoDate, to: isoDate }).optional(),
      variants: z.array(
        z.object({
          label: z.string(),
          itemId: z.string(),
          sessions: int,
          leads: int,
          rate: z.number(),
        }),
      ),
      status: z.string(),
      winner: z.string().optional(),
      reason: z.string(),
    }),
  ),
  itemsOnFadingTrends: z.array(
    z.object({
      itemId: z.string(),
      title: z.string(),
      status: z.string(),
      trends: z.array(trendRefSchema),
    }),
  ),
  quality: z.object(qualityShape),
});

export const growthSettingsSchema = z.object({
  landingPages: z.object({
    default: z.string().nullable(),
    line_add: z.string().nullable(),
    booking_request: z.string().nullable(),
    b2b_quote: z.string().nullable(),
  }),
  halfLifeWeeks: int,
  staleAfterWeeks: int,
});

export type TrendSignal = z.output<typeof trendSignalSchema>;
export type Lesson = z.output<typeof lessonSchema>;
export type GrowthScorecard = z.output<typeof scorecardSchema>;
export type GrowthSettings = z.output<typeof growthSettingsSchema>;

export interface NewTrendSignal {
  readonly topic: string;
  readonly summary: string;
  readonly sourceType: string;
  readonly sourceUrl: string;
  readonly metricText: string;
  readonly observedOn: string;
  readonly growthPct?: number | undefined;
  readonly relatedOffer?: string | undefined;
  readonly relatedAudience?: string | undefined;
}

export interface NewLesson {
  readonly statement: string;
  readonly area: string;
  readonly metric: string;
  readonly direction: string;
  readonly scope: {
    readonly format?: string | undefined;
    readonly channel?: string | undefined;
    readonly hookType?: string | undefined;
    readonly audience?: string | undefined;
    readonly goal?: string | undefined;
  };
  readonly evidence: {
    readonly itemIds?: readonly string[] | undefined;
    readonly metricDeltas?:
      readonly { readonly label: string; readonly from: number; readonly to: number }[] | undefined;
    readonly reviewerComments?: number | undefined;
  };
  readonly evidenceFrom: string;
  readonly evidenceTo: string;
}

export interface GrowthApi {
  trends(
    token: string,
    tenantId: string,
    brandId: string,
    query: {
      readonly status?: string | undefined;
      readonly state?: string | undefined;
      readonly limit: number;
    },
  ): Promise<readonly TrendSignal[]>;
  /** A new signal (`created`), or a new sighting of a topic already on the board. */
  recordTrendSignal(
    token: string,
    tenantId: string,
    brandId: string,
    signal: NewTrendSignal,
  ): Promise<{ readonly signal: TrendSignal; readonly created: boolean }>;
  growthScorecard(
    token: string,
    tenantId: string,
    brandId: string,
    weeks: number,
  ): Promise<GrowthScorecard>;
  lessons(
    token: string,
    tenantId: string,
    brandId: string,
    query: { readonly status?: string | undefined; readonly limit: number },
  ): Promise<readonly Lesson[]>;
  proposeLesson(
    token: string,
    tenantId: string,
    brandId: string,
    lesson: NewLesson,
  ): Promise<Lesson>;
  proposeLessonRetirement(
    token: string,
    tenantId: string,
    brandId: string,
    lessonId: string,
  ): Promise<Lesson>;
  growthSettings(token: string, tenantId: string, brandId: string): Promise<GrowthSettings>;
}

/** Drops absent fields so the API's strict bodies see only what was given. */
function defined(fields: object): Record<string, unknown> {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
}

export function createGrowthApi(send: Send): GrowthApi {
  const id = (value: string) => encodeURIComponent(uuid.parse(value));
  const base = (tenantId: string, brandId: string) =>
    `/v1/tenants/${id(tenantId)}/brands/${id(brandId)}/growth`;

  return {
    async trends(token, tenantId, brandId, query) {
      const page = await send(
        token,
        {
          method: 'GET',
          path: `${base(tenantId, brandId)}/trends`,
          query: {
            limit: String(query.limit),
            ...(query.status !== undefined && { status: query.status }),
            ...(query.state !== undefined && { state: query.state }),
          },
        },
        trendsSchema,
      );
      return page.items;
    },

    recordTrendSignal: async (token, tenantId, brandId, signal) =>
      send(
        token,
        { method: 'POST', path: `${base(tenantId, brandId)}/trends`, body: defined(signal) },
        recordedSchema,
      ),

    growthScorecard: async (token, tenantId, brandId, weeks) =>
      send(
        token,
        {
          method: 'GET',
          path: `${base(tenantId, brandId)}/scorecard`,
          query: { weeks: String(weeks) },
        },
        scorecardSchema,
      ),

    async lessons(token, tenantId, brandId, query) {
      const page = await send(
        token,
        {
          method: 'GET',
          path: `${base(tenantId, brandId)}/lessons`,
          query: {
            limit: String(query.limit),
            ...(query.status !== undefined && { status: query.status }),
          },
        },
        lessonsSchema,
      );
      return page.items;
    },

    proposeLesson: async (token, tenantId, brandId, lesson) =>
      send(
        token,
        {
          method: 'POST',
          path: `${base(tenantId, brandId)}/lessons`,
          body: {
            ...defined(lesson),
            scope: defined(lesson.scope),
            evidence: defined(lesson.evidence),
          },
        },
        lessonSchema,
      ),

    proposeLessonRetirement: async (token, tenantId, brandId, lessonId) =>
      send(
        token,
        {
          method: 'POST',
          path: `${base(tenantId, brandId)}/lessons/${id(lessonId)}/propose-retirement`,
        },
        lessonSchema,
      ),

    growthSettings: async (token, tenantId, brandId) =>
      send(
        token,
        { method: 'GET', path: `${base(tenantId, brandId)}/settings` },
        growthSettingsSchema,
      ),
  };
}
