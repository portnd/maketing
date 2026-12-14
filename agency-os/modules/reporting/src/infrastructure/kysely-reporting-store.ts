import { appendAuditEvent } from '@agency-os/audit';
import { withAccessScope, type Database, type ScopedTransaction } from '@agency-os/db';
import { AppError, err, ok, type Clock, type IdGenerator, type TenantId } from '@agency-os/kernel';
import { sql } from 'kysely';
import type {
  Actor,
  BaselineId,
  BaselineSummary,
  ObservationId,
  ObservationView,
  ReportingStore,
} from '../application/ports.js';
import type { BaselineMetric, BaselineStatus, BaselineWindowDays } from '../domain/baseline.js';
import { METRIC_KEYS, METRICS, type ManualMetric, type MetricKey } from '../domain/catalogue.js';
import type { ObservationSource } from '../domain/observation.js';
import type { LocalDate } from '../domain/period.js';
import type { FigureStatus } from '../domain/progress.js';

/** The reporting schema in PostgreSQL (agency_app, tenant scope); audit in the same transaction. */

const date = <C extends string>(column: C) => sql<string>`${sql.ref(column)}::text`.as(column);
/** A Bangkok calendar date as a SQL date parameter. */
const day = (value: LocalDate) => sql<Date>`${value}::date`;

const BASELINE_COLUMNS = [
  'id',
  date('marketing_start'),
  'window_days',
  date('window_start'),
  date('window_end'),
  'status',
  'note',
  'captured_by_type',
  'captured_by_id',
  'captured_at',
  'superseded_at',
  'superseded_reason',
] as const;

interface BaselineRow {
  id: string;
  marketing_start: string;
  window_days: string;
  window_start: string;
  window_end: string;
  status: string;
  note: string | null;
  captured_by_type: string;
  captured_by_id: string;
  captured_at: Date;
  superseded_at: Date | null;
  superseded_reason: string | null;
}

/** The CHECK constraints guarantee the status, window and actor values. */
function toSummary(row: BaselineRow): BaselineSummary {
  return {
    id: row.id as BaselineId,
    marketingStart: row.marketing_start as LocalDate,
    windowDays: Number(row.window_days) as BaselineWindowDays,
    window: { from: row.window_start as LocalDate, to: row.window_end as LocalDate },
    status: row.status as BaselineStatus,
    capturedAt: row.captured_at,
    capturedBy: { type: row.captured_by_type as Actor['type'], id: row.captured_by_id },
    note: row.note,
    supersededAt: row.superseded_at,
    supersededReason: row.superseded_reason,
  };
}

interface MetricRow {
  metric: string;
  currency: string | null;
  status: string;
  value: string | null;
  covered_days: string | null;
  observed_on: string | null;
}

const toMetric = (row: MetricRow): BaselineMetric => ({
  metric: row.metric as MetricKey,
  currency: row.currency,
  status: row.status as FigureStatus,
  value: row.value === null ? null : Number(row.value),
  coveredDays: row.covered_days === null ? null : Number(row.covered_days),
  observedOn: row.observed_on as LocalDate | null,
});

const OBSERVATION_COLUMNS = [
  'id',
  'metric',
  date('period_start'),
  date('period_end'),
  'value',
  'source',
  'source_url',
  'note',
  'recorded_by_type',
  'recorded_by_id',
  'created_at',
  'updated_at',
] as const;

interface ObservationRow {
  id: string;
  metric: string;
  period_start: string;
  period_end: string;
  value: string;
  source: string;
  source_url: string | null;
  note: string | null;
  recorded_by_type: string;
  recorded_by_id: string;
  created_at: Date;
  updated_at: Date;
}

const toObservation = (row: ObservationRow): ObservationView => ({
  id: row.id as ObservationId,
  metric: row.metric as ManualMetric,
  range: { from: row.period_start as LocalDate, to: row.period_end as LocalDate },
  value: Number(row.value),
  source: row.source as ObservationSource,
  sourceUrl: row.source_url,
  note: row.note,
  recordedBy: { type: row.recorded_by_type as Actor['type'], id: row.recorded_by_id },
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const MANUAL_FLOWS = METRIC_KEYS.filter(
  (key) => METRICS[key].source === 'manual' && METRICS[key].kind === 'flow',
);
const MANUAL_LEVELS = METRIC_KEYS.filter(
  (key) => METRICS[key].source === 'manual' && METRICS[key].kind === 'level',
);

function sqlState(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error
    ? String(error.code)
    : undefined;
}

/** Thrown inside a transaction to roll it back and answer with the error. */
class Refusal extends Error {
  readonly error: AppError;
  constructor(error: AppError) {
    super(error.message);
    this.error = error;
  }
}

export function createReportingStore(deps: {
  readonly db: Database;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}): ReportingStore {
  const scope = <T>(tenantId: TenantId, fn: (trx: ScopedTransaction) => Promise<T>) =>
    withAccessScope(deps.db, { tenantId }, fn);

  async function metricsOf(trx: ScopedTransaction, tenantId: string, baselineId: string) {
    const rows = await trx
      .selectFrom('reporting.baseline_metrics')
      .select([
        'metric',
        'currency',
        'status',
        sql<string | null>`value::text`.as('value'),
        'covered_days',
        date('observed_on'),
      ])
      .where('tenant_id', '=', tenantId)
      .where('baseline_id', '=', baselineId)
      .orderBy('metric')
      .orderBy('currency')
      .execute();
    return rows.map(toMetric);
  }

  return {
    async currentBaseline(ref) {
      return scope(ref.tenantId, async (trx) => {
        const row = await trx
          .selectFrom('reporting.baselines')
          .select(BASELINE_COLUMNS)
          .where('tenant_id', '=', ref.tenantId)
          .where('brand_id', '=', ref.brandId)
          .where('status', '=', 'current')
          .executeTakeFirst();
        if (row === undefined) return null;
        return { ...toSummary(row), metrics: await metricsOf(trx, ref.tenantId, row.id) };
      });
    },

    async baselineHistory(ref, limit) {
      const rows = await scope(ref.tenantId, (trx) =>
        trx
          .selectFrom('reporting.baselines')
          .select(BASELINE_COLUMNS)
          .where('tenant_id', '=', ref.tenantId)
          .where('brand_id', '=', ref.brandId)
          .orderBy('id', 'desc')
          .limit(limit)
          .execute(),
      );
      return rows.map(toSummary);
    },

    async saveBaseline(ref, baseline, actor) {
      const now = deps.clock.now();
      const id = deps.ids.next<'BaselineId'>();
      try {
        const view = await scope(ref.tenantId, async (trx) => {
          const current = await trx
            .selectFrom('reporting.baselines')
            .select('id')
            .where('tenant_id', '=', ref.tenantId)
            .where('brand_id', '=', ref.brandId)
            .where('status', '=', 'current')
            .forUpdate()
            .executeTakeFirst();
          if (current !== undefined && baseline.replaceReason === null) {
            throw new Refusal(
              new AppError(
                'CONFLICT',
                'The brand already has a baseline: give a replaceReason to replace it',
                { details: { baselineId: current.id } },
              ),
            );
          }
          if (current === undefined && baseline.replaceReason !== null) {
            throw new Refusal(
              new AppError('VALIDATION_FAILED', 'There is no baseline to replace', {
                details: { field: 'replaceReason' },
              }),
            );
          }
          if (current !== undefined) {
            await trx
              .updateTable('reporting.baselines')
              .set({
                status: 'superseded',
                superseded_at: now,
                superseded_reason: baseline.replaceReason,
              })
              .where('tenant_id', '=', ref.tenantId)
              .where('id', '=', current.id)
              .execute();
          }
          const row = await trx
            .insertInto('reporting.baselines')
            .values({
              id,
              tenant_id: ref.tenantId,
              brand_id: ref.brandId,
              marketing_start: baseline.marketingStart,
              window_days: baseline.windowDays,
              window_start: baseline.window.from,
              window_end: baseline.window.to,
              note: baseline.note,
              captured_by_type: actor.type,
              captured_by_id: actor.id,
              captured_at: now,
              updated_at: now,
            })
            .returning(BASELINE_COLUMNS)
            .executeTakeFirstOrThrow();
          if (baseline.metrics.length > 0) {
            await trx
              .insertInto('reporting.baseline_metrics')
              .values(
                baseline.metrics.map((metric) => ({
                  tenant_id: ref.tenantId,
                  brand_id: ref.brandId,
                  baseline_id: id,
                  metric: metric.metric,
                  currency: metric.currency,
                  status: metric.status,
                  value: metric.value,
                  covered_days: metric.coveredDays,
                  observed_on: metric.observedOn,
                })),
              )
              .execute();
          }
          const audited = await appendAuditEvent(
            trx,
            {
              tenantId: ref.tenantId,
              occurredAt: now,
              actor,
              action: 'reporting.baseline_captured',
              target: { type: 'brand', id: ref.brandId },
              metadata: {
                baselineId: id,
                marketingStart: baseline.marketingStart,
                windowDays: baseline.windowDays,
                replaced: current?.id ?? null,
              },
            },
            deps.ids,
          );
          if (!audited.ok) throw audited.error;
          return { ...toSummary(row), metrics: await metricsOf(trx, ref.tenantId, id) };
        });
        return ok(view);
      } catch (error) {
        if (error instanceof Refusal) return err(error.error);
        if (sqlState(error) === '23503') return err(new AppError('NOT_FOUND', 'Brand not found'));
        if (sqlState(error) === '23505') {
          return err(new AppError('CONFLICT', 'Another baseline was captured at the same time'));
        }
        throw error;
      }
    },

    async recordObservation(ref, observation, actor) {
      const now = deps.clock.now();
      const fields = {
        value: observation.value,
        source: observation.source,
        source_url: observation.sourceUrl,
        note: observation.note,
        recorded_by_type: actor.type,
        recorded_by_id: actor.id,
      };
      try {
        const saved = await scope(ref.tenantId, async (trx) => {
          const existing = await trx
            .selectFrom('reporting.metric_observations')
            .select(['id', sql<string>`value::text`.as('value')])
            .where('tenant_id', '=', ref.tenantId)
            .where('brand_id', '=', ref.brandId)
            .where('metric', '=', observation.metric)
            .where('period_start', '=', day(observation.range.from))
            .where('period_end', '=', day(observation.range.to))
            .forUpdate()
            .executeTakeFirst();
          const row =
            existing === undefined
              ? await trx
                  .insertInto('reporting.metric_observations')
                  .values({
                    id: deps.ids.next<'ObservationId'>(),
                    tenant_id: ref.tenantId,
                    brand_id: ref.brandId,
                    metric: observation.metric,
                    period_start: observation.range.from,
                    period_end: observation.range.to,
                    ...fields,
                    created_at: now,
                    updated_at: now,
                  })
                  .returning(OBSERVATION_COLUMNS)
                  .executeTakeFirstOrThrow()
              : await trx
                  .updateTable('reporting.metric_observations')
                  .set(fields)
                  .where('tenant_id', '=', ref.tenantId)
                  .where('id', '=', existing.id)
                  .returning(OBSERVATION_COLUMNS)
                  .executeTakeFirstOrThrow();
          // Counts and dates only: the note is free text.
          const audited = await appendAuditEvent(
            trx,
            {
              tenantId: ref.tenantId,
              occurredAt: now,
              actor,
              action:
                existing === undefined
                  ? 'reporting.observation_recorded'
                  : 'reporting.observation_corrected',
              target: { type: 'brand', id: ref.brandId },
              metadata: {
                observationId: row.id,
                metric: observation.metric,
                from: observation.range.from,
                to: observation.range.to,
                value: observation.value,
                ...(existing !== undefined && { previousValue: Number(existing.value) }),
              },
            },
            deps.ids,
          );
          if (!audited.ok) throw audited.error;
          return { view: toObservation(row), corrected: existing !== undefined };
        });
        return ok(saved);
      } catch (error) {
        if (sqlState(error) === '23503') return err(new AppError('NOT_FOUND', 'Brand not found'));
        if (sqlState(error) === '23P01') {
          return err(
            new AppError(
              'CONFLICT',
              'A count of this metric already covers some of these days: correct that one instead',
              { details: { field: 'from' } },
            ),
          );
        }
        throw error;
      }
    },

    async listObservations(ref, query) {
      const rows = await scope(ref.tenantId, (trx) => {
        let select = trx
          .selectFrom('reporting.metric_observations')
          .select(OBSERVATION_COLUMNS)
          .where('tenant_id', '=', ref.tenantId)
          .where('brand_id', '=', ref.brandId);
        if (query.metric !== undefined) select = select.where('metric', '=', query.metric);
        if (query.before !== undefined) select = select.where('id', '<', query.before);
        return select.orderBy('id', 'desc').limit(query.limit).execute();
      });
      return rows.map(toObservation);
    },

    async manualFacts(ref, range, levelWindow) {
      return scope(ref.tenantId, async (trx) => {
        const base = trx
          .selectFrom('reporting.metric_observations')
          .select([
            'metric',
            date('period_start'),
            date('period_end'),
            sql<string>`value::text`.as('value'),
          ])
          .where('tenant_id', '=', ref.tenantId)
          .where('brand_id', '=', ref.brandId);
        const flows = await base
          .where('metric', 'in', MANUAL_FLOWS)
          .where('period_start', '>=', day(range.from))
          .where('period_end', '<=', day(range.to))
          .execute();
        const levels = await base
          .where('metric', 'in', MANUAL_LEVELS)
          .where('period_start', '>=', day(levelWindow.from))
          .where('period_start', '<=', day(levelWindow.to))
          .execute();
        return {
          flows: flows.map((row) => ({
            metric: row.metric as MetricKey,
            range: { from: row.period_start as LocalDate, to: row.period_end as LocalDate },
            value: Number(row.value),
          })),
          levels: levels.map((row) => ({
            metric: row.metric as MetricKey,
            observedOn: row.period_start as LocalDate,
            value: Number(row.value),
          })),
        };
      });
    },
  };
}
