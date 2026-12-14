import {
  BASELINE_WINDOW_DAYS,
  MANUAL_METRICS,
  MAX_BASELINE_NOTE_CHARS,
  MAX_OBSERVATION_NOTE_CHARS,
  MAX_OBSERVATION_VALUE,
  MAX_REPLACE_REASON_CHARS,
  MAX_SOURCE_URL_LENGTH,
  OBSERVATION_SOURCES,
  PERIOD_KINDS,
} from '@agency-os/reporting/contract';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { AgencyApi } from './api.js';
import {
  baselineSchema,
  baselinesSchema,
  observationSchema,
  progressReportSchema,
  recordedSchema,
} from './reporting-api.js';
import { run } from './tool-results.js';

/**
 * Progress reporting tools (ADR 0052). The server computes every number: the baseline frozen
 * before marketing started, and each week's or month's figures against the period before and the
 * baseline. The chat records the counts no connector reaches (followers, LINE friends,
 * inquiries) and writes the Thai summary from the numbers it is given, never from guesses.
 */

const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

const tenantId = z.uuid().describe('Workspace id, from list_workspaces');
const brandId = z.uuid().describe('Brand id, from list_brands');
const isoDate = z.iso.date();

const READING_NOTE =
  ' A figure is not_tracked when the brand had no data source for those days: that is unknown, never zero. Flows (clicks, inquiries, bookings) are compared per covered day, so a week, a month and a 28-day baseline compare fairly; levels (followers, rating) are compared as they stood. Money is in minor units of currency (satang for THB: 150000 = 1,500 baht); ratings are stars × 100.';

export function registerReportingTools(server: McpServer, api: AgencyApi, token: string): void {
  server.registerTool(
    'get_baseline',
    {
      title: 'Get the pre-marketing baseline',
      description: `The brand's current baseline (null until one is captured): every metric frozen over the days before marketing started, plus earlier baselines it replaced.${READING_NOTE}`,
      inputSchema: { tenantId, brandId },
      outputSchema: baselinesSchema.shape,
      annotations: READ_ONLY,
    },
    ({ tenantId: tenant, brandId: brand }) =>
      run(async () => ({ ...(await api.baselines(token, tenant, brand)) })),
  );

  server.registerTool(
    'capture_baseline',
    {
      title: 'Capture the pre-marketing baseline',
      description: `Freeze where the brand stood before marketing started: every engine is read over the ${BASELINE_WINDOW_DAYS.join(', ')} days (default 28) before marketingStart, followers and rating as of that day, and saved so later reports compare against it. Record any follower, LINE friend or inquiry counts from before marketingStart with record_metric_observation first: the baseline only holds what was known when it was captured. A brand has one current baseline; replacing it needs replaceReason and only when the user asks.${READING_NOTE}`,
      inputSchema: {
        tenantId,
        brandId,
        marketingStart: isoDate.describe(
          'The day marketing started (YYYY-MM-DD, Bangkok), today at the latest and at most a year back',
        ),
        windowDays: z
          .literal(BASELINE_WINDOW_DAYS)
          .optional()
          .describe('Days before marketingStart to measure: 28 (default), 56 or 90'),
        note: z.string().max(MAX_BASELINE_NOTE_CHARS).optional().describe('What started, in Thai'),
        replaceReason: z
          .string()
          .max(MAX_REPLACE_REASON_CHARS)
          .optional()
          .describe('Only to replace the current baseline, when the user asks: why'),
      },
      outputSchema: baselineSchema.shape,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    ({ tenantId: tenant, brandId: brand, ...request }) =>
      run(
        async () => ({ ...(await api.captureBaseline(token, tenant, brand, request)) }),
        'the brand already has a baseline; show it with get_baseline, and replace it only if the user asks, with replaceReason',
      ),
  );

  server.registerTool(
    'record_metric_observation',
    {
      title: 'Record a count no connector reaches',
      description:
        'Record followers or LINE OA friends as they stood on one day (from, no to), or inquiries over a range of days (from–to, at most 92 days, none in the future). Use numbers the user gave or that a public page shows today; a public_page count needs the page in sourceUrl. Never estimate a count. Recording the same metric and days again corrects the value (corrected: true); a range overlapping another count of the metric is refused.',
      inputSchema: {
        tenantId,
        brandId,
        metric: z.enum(MANUAL_METRICS).describe('What was counted'),
        from: isoDate.describe('The day counted, or the first day of an inquiries range'),
        to: isoDate.optional().describe('Last day of an inquiries range; leave out for followers'),
        value: z.int().min(0).max(MAX_OBSERVATION_VALUE),
        source: z
          .enum(OBSERVATION_SOURCES)
          .describe(
            'public_page (read off a public page; give sourceUrl), platform_insights (the page admin view), client (the client told us), team (our own count)',
          ),
        sourceUrl: z
          .url({ protocol: /^https$/ })
          .max(MAX_SOURCE_URL_LENGTH)
          .optional(),
        note: z.string().max(MAX_OBSERVATION_NOTE_CHARS).optional(),
      },
      outputSchema: recordedSchema.shape,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    ({ tenantId: tenant, brandId: brand, ...request }) =>
      run(
        async () => ({ ...(await api.recordObservation(token, tenant, brand, request)) }),
        'another count of this metric already covers some of these days; find it with list_metric_observations and record that exact range again to correct it',
      ),
  );

  server.registerTool(
    'list_metric_observations',
    {
      title: 'List recorded counts',
      description:
        'Counts recorded by hand (followers, LINE friends, inquiries), newest first. Pass the last id as before for the next page.',
      inputSchema: {
        tenantId,
        brandId,
        metric: z.enum(MANUAL_METRICS).optional(),
        limit: z.int().min(1).max(200).optional().describe('1–200, default 50'),
        before: z.uuid().optional(),
      },
      outputSchema: { items: z.array(observationSchema) },
      annotations: READ_ONLY,
    },
    ({ tenantId: tenant, brandId: brand, ...filter }) =>
      run(async () => ({ items: await api.observations(token, tenant, brand, filter) })),
  );

  server.registerTool(
    'get_progress_report',
    {
      title: 'Get the weekly or monthly progress report',
      description: `A week (Monday–Sunday) or calendar month, Bangkok days, against the period before and the baseline. Without start, the last period that has ended; a running period is counted through today (inProgress). Each row has a verdict judged against the baseline when it is tracked, else the previous period: improved, declined, steady (under 5 %, or 0.1★ for ratings), low_volume (too few to judge), neutral (ad spend) or no_comparison. improved and declined list the biggest movers; untracked lists metrics the brand does not measure yet. baselinePace is what the baseline rate would give over this period.${READING_NOTE}`,
      inputSchema: {
        tenantId,
        brandId,
        period: z.enum(PERIOD_KINDS).default('week'),
        start: isoDate
          .optional()
          .describe('First day of the period: a Monday for a week, the 1st for a month'),
      },
      outputSchema: progressReportSchema.shape,
      annotations: READ_ONLY,
    },
    ({ tenantId: tenant, brandId: brand, period, start }) =>
      run(async () => ({ ...(await api.progressReport(token, tenant, brand, period, start)) })),
  );
}
