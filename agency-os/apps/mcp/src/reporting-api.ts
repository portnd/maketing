import {
  MANUAL_METRICS,
  OBSERVATION_SOURCES,
  PERIOD_KINDS,
  type ManualMetric,
  type ObservationSource,
  type PeriodKind,
} from '@agency-os/reporting/contract';
import { z } from 'zod';

/**
 * Progress reporting in the Agency OS API (ADR 0052), as the MCP server reads it: the frozen
 * pre-marketing baseline, counts recorded by hand and the weekly or monthly progress report.
 * Who captured or recorded what is dropped while parsing; the chat never needs it.
 */

const uuid = z.uuid();
const int = z.int();

const figureSchema = z
  .object({
    status: z.string(),
    value: z.number().optional(),
    coveredDays: int.optional(),
    perDay: z.number().optional(),
    observedOn: z.string().optional(),
  })
  .strip();

const comparisonSchema = z
  .object({ difference: z.number(), changePct: z.number().optional() })
  .strip();

const periodSchema = z
  .object({ kind: z.string(), start: z.string(), end: z.string(), days: int })
  .strip();

const baselineSummarySchema = z
  .object({
    id: uuid,
    marketingStart: z.string(),
    windowDays: int,
    window: z.object({ start: z.string(), end: z.string() }).strip(),
    status: z.string(),
    capturedAt: z.string(),
    note: z.string().optional(),
    supersededAt: z.string().optional(),
    supersededReason: z.string().optional(),
  })
  .strip();

export const baselineSchema = baselineSummarySchema.extend({
  metrics: z.array(
    z
      .object({
        metric: z.string(),
        currency: z.string().nullable(),
        status: z.string(),
        value: z.number().optional(),
        coveredDays: int.optional(),
        observedOn: z.string().optional(),
      })
      .strip(),
  ),
});

export const baselinesSchema = z
  .object({ current: baselineSchema.nullable(), history: z.array(baselineSummarySchema) })
  .strip();

export const observationSchema = z
  .object({
    id: uuid,
    metric: z.string(),
    from: z.string(),
    to: z.string(),
    value: int,
    source: z.string(),
    sourceUrl: z.string().optional(),
    note: z.string().optional(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .strip();

export const recordedSchema = z
  .object({ observation: observationSchema, corrected: z.boolean() })
  .strip();

export const observationsSchema = z.object({ items: z.array(observationSchema) }).strip();

export const progressReportSchema = z
  .object({
    period: periodSchema,
    previousPeriod: periodSchema,
    through: z.string(),
    inProgress: z.boolean(),
    baseline: baselineSummarySchema.nullable(),
    weeksSinceStart: int.optional(),
    rows: z.array(
      z
        .object({
          metric: z.string(),
          label: z.string(),
          area: z.string(),
          kind: z.string(),
          unit: z.string(),
          direction: z.string(),
          currency: z.string().nullable(),
          current: figureSchema,
          previous: figureSchema,
          baseline: figureSchema.nullable(),
          vsPrevious: comparisonSchema.optional(),
          vsBaseline: comparisonSchema.optional(),
          baselinePace: int.optional(),
          comparedWith: z.string().nullable(),
          verdict: z.string(),
        })
        .strip(),
    ),
    untracked: z.array(z.string()),
    improved: z.array(z.string()),
    declined: z.array(z.string()),
  })
  .strip();

export type Baseline = z.output<typeof baselineSchema>;
export type Baselines = z.output<typeof baselinesSchema>;
export type MetricObservation = z.output<typeof observationSchema>;
export type RecordedObservation = z.output<typeof recordedSchema>;
export type ProgressReport = z.output<typeof progressReportSchema>;

export interface BaselineRequest {
  readonly marketingStart: string;
  readonly windowDays?: number | undefined;
  readonly note?: string | undefined;
  readonly replaceReason?: string | undefined;
}

export interface ObservationRequest {
  readonly metric: ManualMetric;
  readonly from: string;
  readonly to?: string | undefined;
  readonly value: number;
  readonly source: ObservationSource;
  readonly sourceUrl?: string | undefined;
  readonly note?: string | undefined;
}

export interface ObservationFilter {
  readonly metric?: ManualMetric | undefined;
  readonly limit?: number | undefined;
  readonly before?: string | undefined;
}

export type ReportingSend = <S extends z.ZodType>(
  token: string,
  request: {
    readonly method: 'GET' | 'POST';
    readonly path: string;
    readonly query?: Record<string, string>;
    readonly body?: unknown;
  },
  schema: S,
) => Promise<z.output<S>>;

export interface ReportingApi {
  baselines(token: string, tenantId: string, brandId: string): Promise<Baselines>;
  captureBaseline(
    token: string,
    tenantId: string,
    brandId: string,
    request: BaselineRequest,
  ): Promise<Baseline>;
  recordObservation(
    token: string,
    tenantId: string,
    brandId: string,
    request: ObservationRequest,
  ): Promise<RecordedObservation>;
  observations(
    token: string,
    tenantId: string,
    brandId: string,
    filter: ObservationFilter,
  ): Promise<MetricObservation[]>;
  progressReport(
    token: string,
    tenantId: string,
    brandId: string,
    period: PeriodKind,
    start?: string,
  ): Promise<ProgressReport>;
}

/** Only the fields given: the API refuses an unknown or empty field. */
const defined = (fields: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));

export function createReportingApi(send: ReportingSend): ReportingApi {
  const id = (value: string) => encodeURIComponent(uuid.parse(value));
  const base = (tenantId: string, brandId: string) =>
    `/v1/tenants/${id(tenantId)}/brands/${id(brandId)}/progress`;

  return {
    baselines: async (token, tenantId, brandId) =>
      send(token, { method: 'GET', path: `${base(tenantId, brandId)}/baselines` }, baselinesSchema),

    captureBaseline: async (token, tenantId, brandId, request) =>
      send(
        token,
        {
          method: 'POST',
          path: `${base(tenantId, brandId)}/baselines`,
          body: defined({
            marketingStart: request.marketingStart,
            windowDays: request.windowDays,
            note: request.note,
            replaceReason: request.replaceReason,
          }),
        },
        baselineSchema,
      ),

    recordObservation: async (token, tenantId, brandId, request) =>
      send(
        token,
        {
          method: 'POST',
          path: `${base(tenantId, brandId)}/observations`,
          body: defined({
            metric: z.enum(MANUAL_METRICS).parse(request.metric),
            from: request.from,
            to: request.to,
            value: request.value,
            source: z.enum(OBSERVATION_SOURCES).parse(request.source),
            sourceUrl: request.sourceUrl,
            note: request.note,
          }),
        },
        recordedSchema,
      ),

    async observations(token, tenantId, brandId, filter) {
      const query: Record<string, string> = {};
      if (filter.metric !== undefined)
        query['metric'] = z.enum(MANUAL_METRICS).parse(filter.metric);
      if (filter.limit !== undefined) query['limit'] = String(filter.limit);
      if (filter.before !== undefined) query['before'] = uuid.parse(filter.before);
      const page = await send(
        token,
        { method: 'GET', path: `${base(tenantId, brandId)}/observations`, query },
        observationsSchema,
      );
      return page.items;
    },

    progressReport: async (token, tenantId, brandId, period, start) =>
      send(
        token,
        {
          method: 'GET',
          path: `${base(tenantId, brandId)}/report`,
          query: {
            period: z.enum(PERIOD_KINDS).parse(period),
            ...(start !== undefined && { start }),
          },
        },
        progressReportSchema,
      ),
  };
}
