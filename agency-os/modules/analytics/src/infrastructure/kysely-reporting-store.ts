import { appendAuditEvent } from '@agency-os/audit';
import { withAccessScope, type Database, type ScopedTransaction } from '@agency-os/db';
import { AppError, type IdGenerator, type TenantId, type UserId } from '@agency-os/kernel';
import { enqueueOutboxEvent } from '@agency-os/outbox';
import { sql, type RawBuilder } from 'kysely';
import type {
  ActiveConnection,
  AnomalyId,
  AnomalyStatus,
  AnomalyStore,
  AnomalyView,
  MetricTotalsQuery,
} from '../application/anomaly-service.js';
import type { WeeklyReportStore } from '../application/weekly-report.js';
import type { Direction, Severity } from '../domain/anomaly-detection.js';
import type { BrandId, ConnectionStatus, Provider } from '../domain/connection.js';
import type { LocalDate } from '../domain/local-date.js';
import type { MarketingMetric, MetricPoint } from '../domain/marketing-metrics.js';
import type { DateWindow } from '../domain/sync-plan.js';

/** The outbox event of a newly recorded anomaly (ids only; consumers read the rest). */
export const ANOMALY_DETECTED_EVENT = 'reporting.anomaly_detected';

const between = (range: { readonly from: LocalDate; readonly to: LocalDate }) =>
  sql`f.date BETWEEN ${range.from}::date AND ${range.to}::date`;

/** The connections a totals query reads: the tenant's, optionally one brand, optionally active. */
function connectionFilter(tenantId: TenantId, query: MetricTotalsQuery): RawBuilder<unknown> {
  return sql.join(
    [
      sql`c.tenant_id = ${tenantId}`,
      ...(query.brandId === undefined ? [] : [sql`c.brand_id = ${query.brandId}`]),
      ...(query.activeOnly ? [sql`c.status = 'active'`] : []),
    ],
    sql` AND `,
  );
}

interface TotalsRow {
  brand_id: string;
  date: string;
  currency: string | null;
  a: string;
  b: string;
  c: string | null;
}

/**
 * Brand-level daily totals of every metric, one query per fact table, each a range scan on the
 * fact table's primary key (tenant_id, connection_id, date, …) per connection.
 */
async function dailyTotals(
  trx: ScopedTransaction,
  tenantId: TenantId,
  query: MetricTotalsQuery,
): Promise<MetricPoint[]> {
  const filter = connectionFilter(tenantId, query);
  const join = sql`JOIN analytics.connections c ON c.tenant_id = f.tenant_id AND c.id = f.connection_id`;
  // One connection serves the transaction, so the three run one after another anyway.
  // Search Console: the site totals (anonymised queries included, migration 0053); a day whose
  // totals are not synced yet falls back to the sum of its query rows.
  const search = await sql<TotalsRow>`
      WITH totals AS (
        SELECT f.connection_id, f.date, f.clicks::numeric AS clicks,
               f.impressions::numeric AS impressions
          FROM analytics.search_console_site_daily f ${join}
         WHERE ${filter} AND ${between(query.range)}
      ), query_rows AS (
        SELECT f.connection_id, f.date, sum(f.clicks) AS clicks, sum(f.impressions) AS impressions
          FROM analytics.search_console_daily f ${join}
         WHERE ${filter} AND ${between(query.range)}
         GROUP BY f.connection_id, f.date
      )
      SELECT c.brand_id, s.date::text AS date, NULL::text AS currency,
             sum(s.clicks)::text AS a, sum(s.impressions)::text AS b, NULL::text AS c
        FROM (
          SELECT COALESCE(t.connection_id, q.connection_id) AS connection_id,
                 COALESCE(t.date, q.date) AS date,
                 COALESCE(t.clicks, q.clicks) AS clicks,
                 COALESCE(t.impressions, q.impressions) AS impressions
            FROM totals t
            FULL JOIN query_rows q ON q.connection_id = t.connection_id AND q.date = t.date
        ) s
        JOIN analytics.connections c ON c.tenant_id = ${tenantId} AND c.id = s.connection_id
       GROUP BY c.brand_id, s.date`.execute(trx);
  const site = await sql<TotalsRow>`
      SELECT c.brand_id, f.date::text AS date, f.currency,
             sum(f.sessions)::text AS a, sum(f.key_events)::text AS b,
             sum(f.revenue_minor)::text AS c
        FROM analytics.ga4_daily f ${join}
       WHERE ${filter} AND ${between(query.range)}
       GROUP BY c.brand_id, f.date, f.currency`.execute(trx);
  const ads = await sql<TotalsRow>`
      SELECT c.brand_id, f.date::text AS date, f.currency,
             sum(f.spend_minor)::text AS a, sum(f.leads)::text AS b, sum(f.purchases)::text AS c
        FROM analytics.meta_ads_daily f ${join}
       WHERE ${filter} AND ${between(query.range)}
       GROUP BY c.brand_id, f.date, f.currency`.execute(trx);
  const points: MetricPoint[] = [];
  const push = (row: TotalsRow, metric: MarketingMetric, value: string | null, money: boolean) => {
    points.push({
      brandId: row.brand_id as BrandId,
      metric,
      date: row.date as LocalDate,
      value: Number(value ?? 0),
      currency: money ? row.currency : null,
    });
  };
  for (const row of search.rows) {
    push(row, 'search_clicks', row.a, false);
    push(row, 'search_impressions', row.b, false);
  }
  for (const row of site.rows) {
    push(row, 'sessions', row.a, false);
    push(row, 'key_events', row.b, false);
    push(row, 'revenue', row.c, true);
  }
  for (const row of ads.rows) {
    push(row, 'meta_spend', row.a, true);
    push(row, 'meta_leads', row.b, false);
    push(row, 'meta_purchases', row.c, false);
  }
  return points;
}

const ANOMALY_COLUMNS = [
  'id',
  'brand_id',
  'metric',
  sql<string>`date::text`.as('date'),
  'value',
  'expected',
  'deviation_pct',
  'z_score',
  'baseline_size',
  'direction',
  'severity',
  'currency',
  'status',
  'acknowledged_by',
  'acknowledged_at',
  'created_at',
] as const;

interface AnomalyRow {
  id: string;
  brand_id: string;
  metric: string;
  date: string;
  value: string;
  expected: string;
  deviation_pct: number | null;
  z_score: number | null;
  baseline_size: string;
  direction: string;
  severity: string;
  currency: string | null;
  status: string;
  acknowledged_by: string | null;
  acknowledged_at: Date | null;
  created_at: Date;
}

function toView(row: AnomalyRow): AnomalyView {
  return {
    id: row.id as AnomalyId,
    brandId: row.brand_id as BrandId,
    metric: row.metric as MarketingMetric,
    date: row.date as LocalDate,
    value: Number(row.value),
    expected: Number(row.expected),
    deviationPct: row.deviation_pct,
    zScore: row.z_score,
    baselineSize: Number(row.baseline_size),
    direction: row.direction as Direction,
    severity: row.severity as Severity,
    currency: row.currency,
    status: row.status as AnomalyStatus,
    acknowledgedBy: row.acknowledged_by as UserId | null,
    acknowledgedAt: row.acknowledged_at,
    createdAt: row.created_at,
  };
}

/**
 * Anomalies in analytics.anomalies (agency_app, tenant scope), with their outbox events and audit
 * in the same transaction. The tenant list for the daily scan is the one cross-tenant read, made
 * as the scheduler role, which sees only tenant ids and statuses of active connections; only the
 * worker has that connection, so without it the list fails closed.
 */
export function createAnomalyStore(deps: {
  readonly db: Database;
  readonly scheduler?: Database;
  readonly ids: IdGenerator;
}): AnomalyStore {
  const scoped = <T>(tenantId: TenantId, work: (trx: ScopedTransaction) => Promise<T>) =>
    withAccessScope(deps.db, { tenantId }, work);

  return {
    async listScanTenants(page) {
      if (deps.scheduler === undefined) {
        throw new AppError('CONFIG_INVALID', 'The scheduler database is not configured');
      }
      let query = deps.scheduler
        .selectFrom('analytics.connections')
        .select('tenant_id')
        .distinct()
        .where('status', '=', 'active')
        .orderBy('tenant_id')
        .limit(page.limit);
      if (page.after !== undefined) query = query.where('tenant_id', '>', page.after);
      return (await query.execute()).map((row) => row.tenant_id as TenantId);
    },

    async activeConnections(tenantId) {
      const rows = await scoped(tenantId, (trx) =>
        trx
          .selectFrom('analytics.connections')
          .select([
            'brand_id',
            'provider',
            sql<string>`history_start::text`.as('history_start'),
            sql<string | null>`synced_through::text`.as('synced_through'),
          ])
          .where('tenant_id', '=', tenantId)
          .where('status', '=', 'active')
          .orderBy('id')
          .execute(),
      );
      return rows.map((row): ActiveConnection => ({
        brandId: row.brand_id as BrandId,
        provider: row.provider as Provider,
        historyStart: row.history_start as LocalDate,
        syncedThrough: row.synced_through as LocalDate | null,
      }));
    },

    dailyTotals: (tenantId, query) => scoped(tenantId, (trx) => dailyTotals(trx, tenantId, query)),

    async recordAnomalies(tenantId, anomalies, run) {
      return scoped(tenantId, async (trx) => {
        const inserted = await trx
          .insertInto('analytics.anomalies')
          .values(
            anomalies.map((anomaly) => ({
              id: deps.ids.next<'AnomalyId'>(),
              tenant_id: tenantId,
              brand_id: anomaly.brandId,
              metric: anomaly.metric,
              date: anomaly.date,
              value: anomaly.value,
              expected: anomaly.expected,
              deviation_pct: anomaly.deviationPct,
              z_score: anomaly.zScore,
              baseline_size: anomaly.baselineSize,
              direction: anomaly.direction,
              severity: anomaly.severity,
              currency: anomaly.currency,
              detected_by: run.workflowId,
              created_at: run.detectedAt,
            })),
          )
          .onConflict((conflict) =>
            conflict.columns(['tenant_id', 'brand_id', 'metric', 'date']).doNothing(),
          )
          .returning(['id', 'brand_id'])
          .execute();
        for (const row of inserted) {
          const queued = await enqueueOutboxEvent(
            trx,
            {
              tenantId,
              aggregateType: 'analytics_anomaly',
              aggregateId: row.id,
              eventType: ANOMALY_DETECTED_EVENT,
              payload: { anomalyId: row.id, brandId: row.brand_id },
              occurredAt: run.detectedAt,
            },
            deps.ids,
          );
          if (!queued.ok) throw queued.error;
        }
        return inserted.map((row) => row.id as AnomalyId);
      });
    },

    async listAnomalies(ref, query) {
      const rows = await scoped(ref.tenantId, (trx) => {
        let select = trx
          .selectFrom('analytics.anomalies')
          .select(ANOMALY_COLUMNS)
          .where('tenant_id', '=', ref.tenantId)
          .where('brand_id', '=', ref.brandId)
          .orderBy('id', 'desc')
          .limit(query.limit);
        if (query.status !== undefined) select = select.where('status', '=', query.status);
        if (query.after !== undefined) select = select.where('id', '<', query.after);
        return select.execute();
      });
      return rows.map(toView);
    },

    async acknowledge(ref, by) {
      const row = await scoped(ref.tenantId, async (trx) => {
        const updated = await trx
          .updateTable('analytics.anomalies')
          .set({ status: 'acknowledged', acknowledged_by: by.userId, acknowledged_at: by.at })
          .where('tenant_id', '=', ref.tenantId)
          .where('brand_id', '=', ref.brandId)
          .where('id', '=', ref.anomalyId)
          .where('status', '=', 'open')
          .returning(ANOMALY_COLUMNS)
          .executeTakeFirst();
        if (updated === undefined) {
          // Already acknowledged (returned as it is) or not this brand's at all.
          return trx
            .selectFrom('analytics.anomalies')
            .select(ANOMALY_COLUMNS)
            .where('tenant_id', '=', ref.tenantId)
            .where('brand_id', '=', ref.brandId)
            .where('id', '=', ref.anomalyId)
            .executeTakeFirst();
        }
        const recorded = await appendAuditEvent(
          trx,
          {
            tenantId: ref.tenantId,
            occurredAt: by.at,
            actor: { type: 'user', id: by.userId },
            action: 'analytics.anomaly_acknowledged',
            target: { type: 'analytics_anomaly', id: ref.anomalyId },
            metadata: { brand_id: ref.brandId, metric: updated.metric, date: updated.date },
          },
          deps.ids,
        );
        if (!recorded.ok) throw recorded.error;
        return updated;
      });
      return row === undefined ? undefined : toView(row);
    },
  };
}

const weekSums = (thisWeek: string, lastWeek: string) => ({
  thisWeek: Number(thisWeek),
  lastWeek: Number(lastWeek),
});

/** `sum(column)` over the days of one week, as text (bigint sums exceed int4). */
const weekSum = (column: string, week: DateWindow) =>
  sql<string>`coalesce(sum(${sql.ref(column)}) FILTER (WHERE f.date BETWEEN ${week.start}::date AND ${week.end}::date), 0)::text`;

/** The weekly summary's reads (agency_app, tenant scope). */
export function createWeeklyReportStore(deps: { readonly db: Database }): WeeklyReportStore {
  const scoped = <T>(tenantId: TenantId, work: (trx: ScopedTransaction) => Promise<T>) =>
    withAccessScope(deps.db, { tenantId }, work);

  return {
    async connections(ref) {
      const rows = await scoped(ref.tenantId, (trx) =>
        trx
          .selectFrom('analytics.connections')
          .select([
            'provider',
            'external_account',
            'status',
            sql<string | null>`synced_through::text`.as('synced_through'),
            'last_synced_at',
          ])
          .where('tenant_id', '=', ref.tenantId)
          .where('brand_id', '=', ref.brandId)
          .orderBy('id')
          .execute(),
      );
      return rows.map((row) => ({
        provider: row.provider as Provider,
        externalAccount: row.external_account,
        status: row.status as ConnectionStatus,
        syncedThrough: row.synced_through as LocalDate | null,
        lastSyncedAt: row.last_synced_at,
      }));
    },

    dailyTotals: (tenantId, query) => scoped(tenantId, (trx) => dailyTotals(trx, tenantId, query)),

    async channelWeeks(ref, weeks) {
      const rows = await scoped(ref.tenantId, (trx) =>
        trx
          .selectFrom('analytics.ga4_daily as f')
          .innerJoin('analytics.connections as c', (join) =>
            join.onRef('c.tenant_id', '=', 'f.tenant_id').onRef('c.id', '=', 'f.connection_id'),
          )
          .select([
            'f.channel_group',
            'f.currency',
            weekSum('f.sessions', weeks.week).as('sessions_this'),
            weekSum('f.sessions', weeks.previousWeek).as('sessions_last'),
            weekSum('f.key_events', weeks.week).as('key_events_this'),
            weekSum('f.key_events', weeks.previousWeek).as('key_events_last'),
            weekSum('f.revenue_minor', weeks.week).as('revenue_this'),
            weekSum('f.revenue_minor', weeks.previousWeek).as('revenue_last'),
          ])
          .where('c.tenant_id', '=', ref.tenantId)
          .where('c.brand_id', '=', ref.brandId)
          .where(
            sql<boolean>`f.date BETWEEN ${weeks.previousWeek.start}::date AND ${weeks.week.end}::date`,
          )
          .groupBy(['f.channel_group', 'f.currency'])
          .orderBy('f.channel_group')
          .orderBy('f.currency')
          .execute(),
      );
      return rows.map((row) => ({
        channel: row.channel_group,
        currency: row.currency,
        sessions: weekSums(row.sessions_this, row.sessions_last),
        keyEvents: weekSums(row.key_events_this, row.key_events_last),
        revenueMinor: weekSums(row.revenue_this, row.revenue_last),
      }));
    },

    async campaignWeeks(ref, weeks) {
      const rows = await scoped(ref.tenantId, (trx) =>
        trx
          .selectFrom('analytics.meta_ads_daily as f')
          .innerJoin('analytics.connections as c', (join) =>
            join.onRef('c.tenant_id', '=', 'f.tenant_id').onRef('c.id', '=', 'f.connection_id'),
          )
          .select([
            'c.external_account',
            'f.campaign_id',
            'f.currency',
            // A campaign renamed during the fortnight shows its latest name.
            sql<string>`(array_agg(f.campaign_name ORDER BY f.date DESC))[1]`.as('campaign_name'),
            weekSum('f.spend_minor', weeks.week).as('spend_this'),
            weekSum('f.spend_minor', weeks.previousWeek).as('spend_last'),
            weekSum('f.leads', weeks.week).as('leads_this'),
            weekSum('f.leads', weeks.previousWeek).as('leads_last'),
            weekSum('f.purchases', weeks.week).as('purchases_this'),
            weekSum('f.purchases', weeks.previousWeek).as('purchases_last'),
          ])
          .where('c.tenant_id', '=', ref.tenantId)
          .where('c.brand_id', '=', ref.brandId)
          .where(
            sql<boolean>`f.date BETWEEN ${weeks.previousWeek.start}::date AND ${weeks.week.end}::date`,
          )
          .groupBy(['c.external_account', 'f.campaign_id', 'f.currency'])
          .orderBy('c.external_account')
          .orderBy('f.campaign_id')
          .orderBy('f.currency')
          .execute(),
      );
      return rows.map((row) => ({
        adAccount: row.external_account,
        campaignId: row.campaign_id,
        campaignName: row.campaign_name,
        currency: row.currency,
        spendMinor: weekSums(row.spend_this, row.spend_last),
        leads: weekSums(row.leads_this, row.leads_last),
        purchases: weekSums(row.purchases_this, row.purchases_last),
      }));
    },
  };
}
