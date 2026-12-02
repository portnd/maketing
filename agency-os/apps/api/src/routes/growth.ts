import {
  CONTENT_AUDIENCES,
  CONTENT_CHANNELS,
  CONTENT_FORMATS,
  CONTENT_GOALS,
  HOOK_TYPES,
} from '@agency-os/content/contract';
import {
  DEFAULT_SCORECARD_WEEKS,
  IDENTITY_AREA,
  LESSON_AREAS,
  LESSON_DIRECTIONS,
  LESSON_METRICS,
  LESSON_STATUSES,
  MAX_DELTA_LABEL_CHARS,
  MAX_EVIDENCE_ITEMS,
  MAX_GROWTH_PCT,
  MAX_METRIC_DELTAS,
  MAX_METRIC_TEXT_CHARS,
  MAX_RELATION_CHARS,
  MAX_REVIEWER_COMMENTS,
  MAX_SCORECARD_WEEKS,
  MAX_STATEMENT_CHARS,
  MAX_SUMMARY_CHARS,
  MAX_TOPIC_CHARS,
  MAX_URL_LENGTH,
  MIN_GROWTH_PCT,
  MIN_SCORECARD_WEEKS,
  RECORDABLE_SOURCE_TYPES,
  SOURCE_TYPES,
  STALE_REASONS,
  TREND_STATES,
  TREND_STATUSES,
} from '@agency-os/growth/contract';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { access, requireTenantScope } from '../http/access.js';
import type { GrowthPort } from '../ports.js';

/** Trend signals and lessons per page at most (the module's own limits). */
const MAX_PAGE = 200;
const MAX_NOTE_CHARS = 2_000;

const brandParams = z.object({ tenantId: z.uuid(), brandId: z.uuid() });
const actor = z.object({ type: z.enum(['user', 'agent', 'system']), id: z.string() });
const httpsUrl = z.url({ protocol: /^https$/ }).max(MAX_URL_LENGTH);

const signalView = z.object({
  id: z.uuid(),
  brandId: z.uuid(),
  sourceType: z.enum(SOURCE_TYPES),
  topic: z.string(),
  summary: z.string(),
  sourceUrl: z.string().optional(),
  relatedOffer: z.string().optional(),
  relatedAudience: z.string().optional(),
  status: z.enum(TREND_STATUSES),
  state: z.enum(TREND_STATES),
  momentum: z.number().int(),
  peakMomentum: z.number().int(),
  stateChangedAt: z.iso.datetime(),
  firstObservedOn: z.iso.date(),
  lastObservedOn: z.iso.date(),
  observationCount: z.number().int(),
  createdBy: actor,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

const evaluationView = z.object({
  outcome: z.enum(['holds', 'does_not_hold', 'insufficient']),
  from: z.iso.date(),
  to: z.iso.date(),
  scopeItems: z.number().int(),
  otherItems: z.number().int(),
  scopeValue: z.number().optional(),
  otherValue: z.number().optional(),
});

const scopeShape = {
  format: z.enum(CONTENT_FORMATS).optional(),
  channel: z.enum(CONTENT_CHANNELS).optional(),
  hookType: z.enum(HOOK_TYPES).optional(),
  audience: z.enum(CONTENT_AUDIENCES).optional(),
  goal: z.enum(CONTENT_GOALS).optional(),
};

const metricDelta = z.strictObject({
  label: z.string().min(1).max(MAX_DELTA_LABEL_CHARS),
  from: z.number(),
  to: z.number(),
});

const lessonView = z.object({
  id: z.uuid(),
  brandId: z.uuid(),
  statement: z.string(),
  area: z.enum(LESSON_AREAS),
  metric: z.enum(LESSON_METRICS),
  direction: z.enum(LESSON_DIRECTIONS),
  scope: z.object({
    format: z.string().optional(),
    channel: z.string().optional(),
    hookType: z.string().optional(),
    audience: z.string().optional(),
    goal: z.string().optional(),
  }),
  evidence: z.object({
    itemIds: z.array(z.uuid()),
    metricDeltas: z.array(metricDelta),
    reviewerComments: z.number().int(),
  }),
  evidenceFrom: z.iso.date(),
  evidenceTo: z.iso.date(),
  evaluation: evaluationView,
  status: z.enum(LESSON_STATUSES),
  pendingAction: z.enum(['adopt', 'retire']).optional(),
  openApprovalId: z.uuid().optional(),
  lastConfirmedAt: z.iso.datetime().optional(),
  lastCheckedAt: z.iso.datetime().optional(),
  lastCheck: evaluationView.optional(),
  staleReason: z.enum(STALE_REASONS).optional(),
  staleSince: z.iso.datetime().optional(),
  decidedBy: z.uuid().optional(),
  decidedAt: z.iso.datetime().optional(),
  createdBy: actor,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

const quality = {
  firstDecisions: z.number().int(),
  firstPassRate: z.number().optional(),
  firstApprovals: z.number().int(),
  revisionsPerItem: z.number().optional(),
  medianHoursToApprove: z.number().optional(),
  submissions: z.number().int(),
  findingsPerSubmission: z.number().optional(),
};

const trendRef = z.object({
  signalId: z.uuid(),
  topic: z.string(),
  state: z.enum(TREND_STATES),
  since: z.iso.datetime(),
  lastObservedOn: z.iso.date(),
});

const scorecardView = z.object({
  generatedAt: z.iso.datetime(),
  today: z.iso.date(),
  halfLifeWeeks: z.number().int(),
  attributionDays: z.number().int(),
  weeks: z.array(
    z.object({
      week: z.iso.date(),
      published: z.number().int(),
      sessions: z.number().int(),
      leads: z.number().int(),
      leadsPerPublished: z.number().optional(),
      ...quality,
    }),
  ),
  topItems: z.array(
    z.object({
      itemId: z.uuid(),
      title: z.string(),
      format: z.string(),
      channel: z.string(),
      hookType: z.string().optional(),
      goal: z.string().optional(),
      variantGroup: z.string().optional(),
      variantLabel: z.string().optional(),
      publishedOn: z.iso.date(),
      sessions: z.number().int(),
      keyEvents: z.number().int(),
      metaLeads: z.number().int(),
      leads: z.number().int(),
      revenue: z.array(z.object({ currency: z.string(), minor: z.number().int() })),
      score: z.number(),
    }),
  ),
  workingNow: z.array(
    z.object({
      dimension: z.enum(['format', 'channel', 'hookType']),
      value: z.string(),
      items: z.number().int(),
      leads: z.number().int(),
      score: z.number(),
      latestPublishedOn: z.iso.date(),
    }),
  ),
  stoppedWorking: z.object({
    fatigued: z.array(
      z.object({
        dimension: z.enum(['hookType', 'format', 'topic']),
        value: z.string(),
        recentItems: z.number().int(),
        baselineItems: z.number().int(),
        recentLeadsPerItem: z.number(),
        baselineLeadsPerItem: z.number(),
        since: z.iso.date(),
      }),
    ),
    fadingTrends: z.array(trendRef),
  }),
  abTests: z.array(
    z.object({
      variantGroup: z.string(),
      window: z.object({ from: z.iso.date(), to: z.iso.date() }).optional(),
      variants: z.array(
        z.object({
          label: z.string(),
          itemId: z.uuid(),
          sessions: z.number().int(),
          leads: z.number().int(),
          rate: z.number(),
        }),
      ),
      status: z.enum(['winner', 'inconclusive', 'insufficient']),
      winner: z.string().optional(),
      reason: z.string(),
    }),
  ),
  itemsOnFadingTrends: z.array(
    z.object({
      itemId: z.uuid(),
      title: z.string(),
      status: z.string(),
      trends: z.array(trendRef),
    }),
  ),
  quality: z.object(quality),
});

const landingPagesView = z.object({
  default: z.string().nullable(),
  line_add: z.string().nullable(),
  booking_request: z.string().nullable(),
  b2b_quote: z.string().nullable(),
});
const settingsView = z.object({
  landingPages: landingPagesView,
  halfLifeWeeks: z.number().int(),
  staleAfterWeeks: z.number().int(),
});

/**
 * Growth Content Loop (ADR 0040; policy ADR 0041): the trend radar, the lead scorecard with
 * recency decay, fatigue and A/B winners, and the brand playbook of evidence-backed lessons a
 * person approves. The server makes no model calls: the chat researches and proposes over MCP.
 */
export const growthRoutes: FastifyPluginCallbackZod<{ growth: GrowthPort }> = (
  app,
  options,
  done,
) => {
  const growth = options.growth;
  const base = '/v1/tenants/:tenantId/brands/:brandId/growth';
  const unwrap = <T>(result: { ok: true; value: T } | { ok: false; error: Error }): T => {
    if (!result.ok) throw result.error;
    return result.value;
  };

  app.get(
    `${base}/trends`,
    {
      config: { access: access.tenant('growth.read') },
      schema: {
        summary: "The brand's trend board, highest momentum first",
        description:
          'Momentum (0–100) weighs growth, freshness (half-life 7 days) and repeated sightings; ' +
          'state is rising, peak, declining or faded. Without `status`, dismissed signals are left out.',
        tags: ['growth'],
        params: brandParams,
        querystring: z.object({
          status: z.enum(TREND_STATUSES).optional(),
          state: z.enum(TREND_STATES).optional(),
          limit: z.coerce.number().int().min(1).max(MAX_PAGE).default(50),
        }),
        response: { 200: z.object({ items: z.array(signalView) }) },
      },
    },
    async (request) => ({
      items: unwrap(
        await growth.listTrends(requireTenantScope(request.principal), request.params.brandId, {
          status: request.query.status,
          state: request.query.state,
          limit: request.query.limit,
        }),
      ),
    }),
  );

  app.post(
    `${base}/trends`,
    {
      config: { access: access.tenant('growth.write') },
      schema: {
        summary: 'Record a trend signal seen on a public page (or a new sighting of a known one)',
        description:
          'D13: official sources and public pages read one at a time, cited with an https URL; ' +
          'no crawling and no personal data (text holding an email, phone, ID or LINE ID is ' +
          'refused). Link it to an offer or audience of the approved profile (409 without one). ' +
          'The same topic from the same kind of source adds an observation (200) instead of a ' +
          'new signal (201). Search Console signals are collected by the server, not recorded.',
        tags: ['growth'],
        params: brandParams,
        body: z.strictObject({
          topic: z
            .string()
            .min(1)
            .max(MAX_TOPIC_CHARS * 2),
          summary: z
            .string()
            .min(1)
            .max(MAX_SUMMARY_CHARS * 2),
          sourceType: z.enum(RECORDABLE_SOURCE_TYPES),
          sourceUrl: httpsUrl,
          metricText: z
            .string()
            .min(1)
            .max(MAX_METRIC_TEXT_CHARS * 2),
          observedOn: z.iso.date(),
          growthPct: z.int().min(MIN_GROWTH_PCT).max(MAX_GROWTH_PCT).optional(),
          relatedOffer: z
            .string()
            .max(MAX_RELATION_CHARS * 2)
            .optional(),
          relatedAudience: z
            .string()
            .max(MAX_RELATION_CHARS * 2)
            .optional(),
        }),
        response: {
          200: z.object({ signal: signalView, created: z.boolean() }),
          201: z.object({ signal: signalView, created: z.boolean() }),
        },
      },
    },
    async (request, reply) => {
      const recorded = unwrap(
        await growth.recordSignal(
          requireTenantScope(request.principal),
          request.params.brandId,
          request.body,
        ),
      );
      return reply.code(recorded.created ? 201 : 200).send(recorded);
    },
  );

  app.post(
    `${base}/trends/:signalId/status`,
    {
      config: { access: access.tenant('growth.write') },
      schema: {
        summary: 'Mark a trend signal new, used or dismissed',
        tags: ['growth'],
        params: brandParams.extend({ signalId: z.uuid() }),
        body: z.strictObject({ status: z.enum(TREND_STATUSES) }),
        response: { 200: signalView },
      },
    },
    async (request) =>
      unwrap(
        await growth.setSignalStatus(
          requireTenantScope(request.principal),
          request.params.brandId,
          request.params.signalId,
          request.body.status,
        ),
      ),
  );

  app.get(
    `${base}/scorecard`,
    {
      config: { access: access.tenant('growth.read') },
      schema: {
        summary:
          'The lead scorecard: weekly trend, what works now, what stopped working, A/B tests',
        description:
          'Attributed results (GA4 sessions, key events and revenue for UTM campaign ct-<id>, Meta ' +
          'leads for campaigns naming it) over 30 days from publication: a separate source from ' +
          'results people typed. Rankings weight each item by recency (the brand half-life, 6 ' +
          'weeks by default); fatigue compares the last 4 weeks with the 12 before; A/B variants are ' +
          'compared over the same days only. Quality: first-pass approval, revisions, findings, ' +
          'time to approve.',
        tags: ['growth'],
        params: brandParams,
        querystring: z.object({
          weeks: z.coerce
            .number()
            .int()
            .min(MIN_SCORECARD_WEEKS)
            .max(MAX_SCORECARD_WEEKS)
            .default(DEFAULT_SCORECARD_WEEKS),
        }),
        response: { 200: scorecardView },
      },
    },
    async (request) =>
      unwrap(
        await growth.scorecard(
          requireTenantScope(request.principal),
          request.params.brandId,
          request.query.weeks,
        ),
      ),
  );

  app.get(
    `${base}/lessons`,
    {
      config: { access: access.tenant('growth.read') },
      schema: {
        summary: "The brand playbook's lessons, newest first",
        description:
          'Every status, including stale (still listed, labelled) and retired: lessons never ' +
          'disappear.',
        tags: ['growth'],
        params: brandParams,
        querystring: z.object({
          status: z.enum(LESSON_STATUSES).optional(),
          limit: z.coerce.number().int().min(1).max(MAX_PAGE).default(100),
        }),
        response: { 200: z.object({ items: z.array(lessonView) }) },
      },
    },
    async (request) => ({
      items: unwrap(
        await growth.listLessons(requireTenantScope(request.principal), request.params.brandId, {
          status: request.query.status,
          limit: request.query.limit,
        }),
      ),
    }),
  );

  app.post(
    `${base}/lessons`,
    {
      config: { access: access.tenant('growth.write') },
      schema: {
        summary: 'Propose an evidence-backed lesson for the playbook',
        description:
          'The server evaluates the claim (leads per item or first-pass rate, higher or lower, ' +
          'for the scope against the brand’s other items over the evidence window, recency-' +
          'weighted, at least 3 items each side and a 20% difference) and refuses it with 409 ' +
          'when the data does not support it. Brand identity (`area: brand_identity`) is refused: ' +
          'draft a new Brand Profile version instead. Opens a `growth.lesson` approval.',
        tags: ['growth'],
        params: brandParams,
        body: z.strictObject({
          statement: z
            .string()
            .min(1)
            .max(MAX_STATEMENT_CHARS * 2),
          area: z.enum([...LESSON_AREAS, IDENTITY_AREA]),
          metric: z.enum(LESSON_METRICS),
          direction: z.enum(LESSON_DIRECTIONS),
          scope: z.strictObject(scopeShape),
          evidence: z.strictObject({
            itemIds: z.array(z.uuid()).max(MAX_EVIDENCE_ITEMS).optional(),
            metricDeltas: z.array(metricDelta).max(MAX_METRIC_DELTAS).optional(),
            reviewerComments: z.int().min(0).max(MAX_REVIEWER_COMMENTS).optional(),
          }),
          evidenceFrom: z.iso.date(),
          evidenceTo: z.iso.date(),
        }),
        response: { 201: lessonView },
      },
    },
    async (request, reply) =>
      reply
        .code(201)
        .send(
          unwrap(
            await growth.proposeLesson(
              requireTenantScope(request.principal),
              request.params.brandId,
              request.body,
            ),
          ),
        ),
  );

  const decisionRoute = (path: 'approve' | 'reject', summary: string) => {
    app.post(
      `${base}/lessons/:lessonId/${path}`,
      {
        config: { access: access.tenant('content.approve') },
        schema: {
          summary,
          description:
            'Decides the lesson’s open `growth.lesson` approval in the same transaction: adopting ' +
            'a proposal, or retiring a lesson (rejecting a retirement keeps the lesson, confirmed ' +
            'now). 409 when nothing is pending.',
          tags: ['growth'],
          params: brandParams.extend({ lessonId: z.uuid() }),
          body: z.strictObject({ note: z.string().max(MAX_NOTE_CHARS).optional() }),
          response: { 200: lessonView },
        },
      },
      async (request) =>
        unwrap(
          await growth.decideLesson(
            requireTenantScope(request.principal),
            request.params.brandId,
            request.params.lessonId,
            path,
            request.body.note,
          ),
        ),
    );
  };
  decisionRoute('approve', 'Approve what is pending on a lesson (adopt it, or retire it)');
  decisionRoute('reject', 'Reject what is pending on a lesson (do not adopt, or keep it)');

  app.post(
    `${base}/lessons/:lessonId/propose-retirement`,
    {
      config: { access: access.tenant('growth.write') },
      schema: {
        summary: 'Put an approved or stale lesson up for retirement',
        description: 'Opens a `growth.lesson` approval with the action retire.',
        tags: ['growth'],
        params: brandParams.extend({ lessonId: z.uuid() }),
        response: { 200: lessonView },
      },
    },
    async (request) =>
      unwrap(
        await growth.proposeRetirement(
          requireTenantScope(request.principal),
          request.params.brandId,
          request.params.lessonId,
        ),
      ),
  );

  app.get(
    `${base}/settings`,
    {
      config: { access: access.tenant('growth.read') },
      schema: {
        summary: "The brand's landing pages and freshness settings",
        tags: ['growth'],
        params: brandParams,
        response: { 200: settingsView },
      },
    },
    async (request) =>
      unwrap(
        await growth.getSettings(requireTenantScope(request.principal), request.params.brandId),
      ),
  );

  app.put(
    `${base}/settings`,
    {
      config: { access: access.tenant('growth.write') },
      schema: {
        summary: "Change the brand's landing pages and freshness settings",
        description:
          'Landing pages (https) per lead goal, with a default, are where tracking links point: ' +
          'utm_ parameters in them are dropped. halfLifeWeeks (1–52) weights results by recency; ' +
          'staleAfterWeeks (2–52) is how long a lesson may go without fresh evidence. Fields ' +
          'left out stay; null clears a landing page.',
        tags: ['growth'],
        params: brandParams,
        body: z.strictObject({
          landingPages: z
            .strictObject({
              default: httpsUrl.nullable().optional(),
              line_add: httpsUrl.nullable().optional(),
              booking_request: httpsUrl.nullable().optional(),
              b2b_quote: httpsUrl.nullable().optional(),
            })
            .optional(),
          halfLifeWeeks: z.int().min(1).max(52).optional(),
          staleAfterWeeks: z.int().min(2).max(52).optional(),
        }),
        response: { 200: settingsView },
      },
    },
    async (request) =>
      unwrap(
        await growth.updateSettings(
          requireTenantScope(request.principal),
          request.params.brandId,
          request.body,
        ),
      ),
  );

  done();
};
