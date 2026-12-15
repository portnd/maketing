import {
  BASELINE_STATUSES,
  BASELINE_WINDOW_DAYS,
  FIGURE_STATUSES,
  MANUAL_METRICS,
  MAX_BASELINE_NOTE_CHARS,
  MAX_OBSERVATION_NOTE_CHARS,
  MAX_OBSERVATION_VALUE,
  MAX_REPLACE_REASON_CHARS,
  MAX_SOURCE_URL_LENGTH,
  METRIC_AREAS,
  METRIC_DIRECTIONS,
  METRIC_KEYS,
  METRIC_KINDS,
  METRIC_UNITS,
  OBSERVATION_SOURCES,
  PERIOD_KINDS,
  VERDICTS,
} from '@agency-os/reporting/contract';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { access, requireTenantScope } from '../http/access.js';
import type { ReportingPort } from '../ports.js';

const isoDate = z.iso.date();
const brandParams = z.object({ tenantId: z.uuid(), brandId: z.uuid() });
const actor = z.object({ type: z.enum(['user', 'agent', 'system']), id: z.string() });
const dateWindow = z.object({ start: isoDate, end: isoDate });

const manualMetric = z.enum(MANUAL_METRICS);

const figure = z.object({
  status: z.enum(FIGURE_STATUSES),
  value: z.number().optional(),
  coveredDays: z.number().int().optional(),
  perDay: z.number().optional(),
  observedOn: isoDate.optional(),
});
const comparison = z.object({ difference: z.number(), changePct: z.number().optional() });
const period = z.object({
  kind: z.enum(PERIOD_KINDS),
  start: isoDate,
  end: isoDate,
  days: z.number().int(),
});

const baselineSummary = z.object({
  id: z.uuid(),
  marketingStart: isoDate,
  windowDays: z.number().int(),
  window: dateWindow,
  status: z.enum(BASELINE_STATUSES),
  capturedAt: z.iso.datetime(),
  capturedBy: actor,
  note: z.string().optional(),
  supersededAt: z.iso.datetime().optional(),
  supersededReason: z.string().optional(),
});
const baselineView = baselineSummary.extend({
  metrics: z.array(
    z.object({
      metric: z.string(),
      currency: z.string().nullable(),
      status: z.enum(FIGURE_STATUSES),
      value: z.number().optional(),
      coveredDays: z.number().int().optional(),
      observedOn: isoDate.optional(),
    }),
  ),
});

const observationView = z.object({
  id: z.uuid(),
  metric: manualMetric,
  from: isoDate,
  to: isoDate,
  value: z.number().int(),
  source: z.enum(OBSERVATION_SOURCES),
  sourceUrl: z.string().optional(),
  note: z.string().optional(),
  recordedBy: actor,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

/**
 * Progress reporting (ADR 0052): a brand's frozen pre-marketing baseline, the counts people record
 * where no connector reaches, and weekly or monthly progress against the period before and the
 * baseline. Numbers are computed here; the chat writes the words.
 */
export const reportingRoutes: FastifyPluginCallbackZod<{ reporting: ReportingPort }> = (
  app,
  options,
  done,
) => {
  const reporting = options.reporting;
  const unwrap = <T>(result: { ok: true; value: T } | { ok: false; error: Error }): T => {
    if (!result.ok) throw result.error;
    return result.value;
  };
  const base = '/v1/tenants/:tenantId/brands/:brandId/progress';

  app.get(
    `${base}/baselines`,
    {
      config: { access: access.tenant('analytics.read') },
      schema: {
        summary:
          "A brand's current baseline with its frozen figures, and the baselines it replaced",
        description:
          '`current` is null until a baseline is captured. `history` lists every baseline, newest ' +
          'first (at most 20), the current one included. A figure is `not_tracked` when the brand ' +
          'had no data for it before marketing started; money is in the minor unit of `currency`.',
        tags: ['reporting'],
        params: brandParams,
        response: {
          200: z.object({ current: baselineView.nullable(), history: z.array(baselineSummary) }),
        },
      },
    },
    async (request) =>
      unwrap(
        await reporting.getBaselines(requireTenantScope(request.principal), request.params.brandId),
      ),
  );

  app.post(
    `${base}/baselines`,
    {
      config: { access: access.tenant('analytics.manage') },
      schema: {
        summary: 'Capture the baseline: freeze every metric over the days before marketing started',
        description:
          'Reads every engine over the `windowDays` days (28, 56 or 90; default 28) before ' +
          '`marketingStart` (no later than today in Bangkok, at most a year back), and levels ' +
          '(followers, rating) as of `marketingStart`, then freezes them. A brand has one current ' +
          'baseline: capturing again needs a `replaceReason` (409 without one) and keeps the old ' +
          'one as history. Audited as `reporting.baseline_captured`.',
        tags: ['reporting'],
        params: brandParams,
        body: z.strictObject({
          marketingStart: isoDate,
          windowDays: z.literal(BASELINE_WINDOW_DAYS).optional(),
          note: z.string().max(MAX_BASELINE_NOTE_CHARS).optional(),
          replaceReason: z.string().max(MAX_REPLACE_REASON_CHARS).optional(),
        }),
        response: { 201: baselineView },
      },
    },
    async (request, reply) => {
      const baseline = unwrap(
        await reporting.captureBaseline(
          requireTenantScope(request.principal),
          request.params.brandId,
          request.body,
        ),
      );
      return reply.code(201).send(baseline);
    },
  );

  app.get(
    `${base}/observations`,
    {
      config: { access: access.tenant('analytics.read') },
      schema: {
        summary: 'Counts recorded by hand (followers, LINE friends, inquiries), newest first',
        description:
          'Keyset paging: pass the last `id` as `before` for the next page. `limit` 1–200, default 50.',
        tags: ['reporting'],
        params: brandParams,
        querystring: z.strictObject({
          metric: manualMetric.optional(),
          limit: z.coerce.number().int().min(1).max(200).optional(),
          before: z.uuid().optional(),
        }),
        response: { 200: z.object({ items: z.array(observationView) }) },
      },
    },
    async (request) => {
      const items = unwrap(
        await reporting.listObservations(
          requireTenantScope(request.principal),
          request.params.brandId,
          request.query,
        ),
      );
      return { items: [...items] };
    },
  );

  app.post(
    `${base}/observations`,
    {
      config: { access: access.tenant('analytics.manage') },
      schema: {
        summary:
          'Record a count no connector reaches: followers or LINE friends on a day, inquiries over a range',
        description:
          'Followers and friends are read on one day (`from`, leave out `to`); inquiries cover ' +
          '`from`–`to` (at most 92 days, none after today). `public_page` counts need the page in ' +
          '`sourceUrl`. The same metric and days again corrects the value (`corrected: true`); a ' +
          'range overlapping another count of the metric is 409. Audited with the counts only.',
        tags: ['reporting'],
        params: brandParams,
        body: z.strictObject({
          metric: manualMetric,
          from: isoDate,
          to: isoDate.optional(),
          value: z.number().int().min(0).max(MAX_OBSERVATION_VALUE),
          source: z.enum(OBSERVATION_SOURCES),
          sourceUrl: z
            .url({ protocol: /^https$/ })
            .max(MAX_SOURCE_URL_LENGTH)
            .optional(),
          note: z.string().max(MAX_OBSERVATION_NOTE_CHARS).optional(),
        }),
        response: { 200: z.object({ observation: observationView, corrected: z.boolean() }) },
      },
    },
    async (request) =>
      unwrap(
        await reporting.recordObservation(
          requireTenantScope(request.principal),
          request.params.brandId,
          request.body,
        ),
      ),
  );

  app.get(
    `${base}/report`,
    {
      config: { access: access.tenant('analytics.read') },
      schema: {
        summary: 'Progress report: a week or month against the period before and the baseline',
        description:
          'Weeks run Monday to Sunday, months by the calendar, in Bangkok days. Without `start`, ' +
          'the last period that has ended; a period still running is counted through today ' +
          '(`inProgress`). Flows are compared per covered day, so a week, a month and a 28-day ' +
          'baseline compare fairly; `baselinePace` is the baseline rate over this period. ' +
          '`verdict` is judged against the baseline when it is tracked, else the previous period: ' +
          'changes under 5 % (0.1★ for ratings) are steady, tiny volumes are `low_volume`, ad ' +
          'spend is `neutral`. `untracked` lists metrics the brand does not measure yet.',
        tags: ['reporting'],
        params: brandParams,
        querystring: z.strictObject({ period: z.enum(PERIOD_KINDS), start: isoDate.optional() }),
        response: {
          200: z.object({
            period,
            previousPeriod: period,
            through: isoDate,
            inProgress: z.boolean(),
            baseline: baselineSummary.nullable(),
            weeksSinceStart: z.number().int().optional(),
            rows: z.array(
              z.object({
                metric: z.enum(METRIC_KEYS),
                label: z.string(),
                area: z.enum(METRIC_AREAS),
                kind: z.enum(METRIC_KINDS),
                unit: z.enum(METRIC_UNITS),
                direction: z.enum(METRIC_DIRECTIONS),
                currency: z.string().nullable(),
                current: figure,
                previous: figure,
                baseline: figure.nullable(),
                vsPrevious: comparison.optional(),
                vsBaseline: comparison.optional(),
                baselinePace: z.number().int().optional(),
                comparedWith: z.enum(['baseline', 'previous']).nullable(),
                verdict: z.enum(VERDICTS),
              }),
            ),
            untracked: z.array(z.enum(METRIC_KEYS)),
            improved: z.array(z.enum(METRIC_KEYS)),
            declined: z.array(z.enum(METRIC_KEYS)),
          }),
        },
      },
    },
    async (request) =>
      unwrap(
        await reporting.progressReport(
          requireTenantScope(request.principal),
          request.params.brandId,
          request.query,
        ),
      ),
  );

  done();
};
