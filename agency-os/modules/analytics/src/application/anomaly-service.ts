import {
  AppError,
  err,
  ok,
  type Clock,
  type Id,
  type Result,
  type TenantId,
  type UserId,
} from '@agency-os/kernel';
import {
  ANOMALY_WINDOW_DAYS,
  detectAnomalies,
  type DetectedAnomaly,
  type Direction,
  type Severity,
} from '../domain/anomaly-detection.js';
import type { BrandId, Provider } from '../domain/connection.js';
import { addDays, dateInZone, type LocalDate } from '../domain/local-date.js';
import {
  buildSeries,
  coverageOf,
  type MarketingMetric,
  type MetricPoint,
} from '../domain/marketing-metrics.js';
import type { BrandRef } from './connections-service.js';

export type AnomalyId = Id<'AnomalyId'>;
export const ANOMALY_STATUSES = ['open', 'acknowledged'] as const;
export type AnomalyStatus = (typeof ANOMALY_STATUSES)[number];

/** The agency's day: the scan runs in the Bangkok morning (ADR 0033 §5). */
export const REPORTING_TIME_ZONE = 'Asia/Bangkok';

/** Anomalies per page in the API and the console. */
export const DEFAULT_ANOMALY_PAGE = 50;
export const MAX_ANOMALY_PAGE = 100;

/** Tenants listed per scheduler page. */
export const SCAN_TENANT_PAGE = 200;

/** A stored anomaly as people see it. */
export interface AnomalyView {
  readonly id: AnomalyId;
  readonly brandId: BrandId;
  readonly metric: MarketingMetric;
  readonly date: LocalDate;
  readonly value: number;
  readonly expected: number;
  readonly deviationPct: number | null;
  readonly zScore: number | null;
  readonly baselineSize: number;
  readonly direction: Direction;
  readonly severity: Severity;
  readonly currency: string | null;
  readonly status: AnomalyStatus;
  readonly acknowledgedBy: UserId | null;
  readonly acknowledgedAt: Date | null;
  readonly createdAt: Date;
}

/** An active connection, as the scan needs it to know which days are complete. */
export interface ActiveConnection {
  readonly brandId: BrandId;
  readonly provider: Provider;
  readonly historyStart: LocalDate;
  readonly syncedThrough: LocalDate | null;
}

export interface MetricTotalsQuery {
  /** One brand, or every brand of the tenant. */
  readonly brandId?: BrandId;
  /** Only facts of active connections: the scan's coverage only knows those. */
  readonly activeOnly: boolean;
  readonly range: { readonly from: LocalDate; readonly to: LocalDate };
}

/** Reads the brand-level daily totals of every metric (analytics facts), in the tenant's scope. */
export interface MetricTotalsReader {
  dailyTotals(tenantId: TenantId, query: MetricTotalsQuery): Promise<readonly MetricPoint[]>;
}

export interface AnomalyStore extends MetricTotalsReader {
  /** Tenants with at least one active connection, by id, after `after` (scheduler role). */
  listScanTenants(page: {
    readonly after?: TenantId;
    readonly limit: number;
  }): Promise<readonly TenantId[]>;
  activeConnections(tenantId: TenantId): Promise<readonly ActiveConnection[]>;
  /**
   * In one transaction: inserts the anomalies not recorded yet (unique per brand, metric and
   * day) and an outbox event `reporting.anomaly_detected` for each one inserted. Returns the ids
   * of the inserted ones.
   */
  recordAnomalies(
    tenantId: TenantId,
    anomalies: readonly DetectedAnomaly[],
    run: { readonly workflowId: string; readonly detectedAt: Date },
  ): Promise<readonly AnomalyId[]>;
  /** A brand's anomalies, newest first, after the `after` id; `limit` rows at most. */
  listAnomalies(
    ref: BrandRef,
    query: {
      readonly status?: AnomalyStatus;
      readonly limit: number;
      readonly after?: AnomalyId;
    },
  ): Promise<readonly AnomalyView[]>;
  /**
   * Marks an open anomaly acknowledged and audits it in the same transaction. An anomaly already
   * acknowledged comes back unchanged (and unaudited); an unknown one is undefined.
   */
  acknowledge(
    ref: BrandRef & { readonly anomalyId: AnomalyId },
    by: { readonly userId: UserId; readonly at: Date },
  ): Promise<AnomalyView | undefined>;
}

export interface ScanOutcome {
  readonly series: number;
  readonly detected: number;
  /** Newly recorded: detected minus those already on record. */
  readonly recorded: number;
}

export interface AnomalyPage {
  readonly items: readonly AnomalyView[];
  /** The last item's id when more follow. */
  readonly nextAfter?: AnomalyId;
}

export interface AnomalyService {
  /** One page of tenants to scan, and where the next starts. */
  listScanTenants(after: TenantId | undefined): Promise<{
    readonly tenantIds: readonly TenantId[];
    readonly next?: TenantId;
  }>;
  /** Detects and records the anomalies of every brand of a tenant with active connections. */
  scanTenant(tenantId: TenantId, workflowId: string): Promise<ScanOutcome>;
  listAnomalies(
    request: BrandRef & {
      readonly status?: AnomalyStatus;
      readonly limit: number;
      readonly after?: AnomalyId;
    },
  ): Promise<Result<AnomalyPage, AppError>>;
  acknowledge(
    request: BrandRef & { readonly anomalyId: AnomalyId; readonly userId: UserId },
  ): Promise<Result<AnomalyView, AppError>>;
}

export function createAnomalyService(deps: {
  readonly store: AnomalyStore;
  readonly clock: Clock;
}): AnomalyService {
  return {
    async listScanTenants(after) {
      const tenantIds = await deps.store.listScanTenants({
        ...(after !== undefined && { after }),
        limit: SCAN_TENANT_PAGE,
      });
      const last = tenantIds.at(-1);
      return tenantIds.length === SCAN_TENANT_PAGE && last !== undefined
        ? { tenantIds, next: last }
        : { tenantIds };
    },

    async scanTenant(tenantId, workflowId) {
      const now = deps.clock.now();
      const today = dateInZone(now, REPORTING_TIME_ZONE);
      const windowFrom = addDays(today, -ANOMALY_WINDOW_DAYS);
      const coverage = coverageOf(await deps.store.activeConnections(tenantId));
      if (coverage.length === 0) return { series: 0, detected: 0, recorded: 0 };
      const points = await deps.store.dailyTotals(tenantId, {
        activeOnly: true,
        range: { from: windowFrom, to: today },
      });
      const series = buildSeries(points, coverage, windowFrom);
      const detected = detectAnomalies(series);
      const recorded =
        detected.length === 0
          ? []
          : await deps.store.recordAnomalies(tenantId, detected, { workflowId, detectedAt: now });
      return { series: series.length, detected: detected.length, recorded: recorded.length };
    },

    async listAnomalies(request) {
      if (
        !Number.isInteger(request.limit) ||
        request.limit < 1 ||
        request.limit > MAX_ANOMALY_PAGE
      ) {
        return err(
          new AppError('VALIDATION_FAILED', `limit must be 1–${String(MAX_ANOMALY_PAGE)}`, {
            details: { field: 'limit' },
          }),
        );
      }
      const rows = await deps.store.listAnomalies(
        { tenantId: request.tenantId, brandId: request.brandId },
        {
          ...(request.status !== undefined && { status: request.status }),
          ...(request.after !== undefined && { after: request.after }),
          limit: request.limit + 1,
        },
      );
      const items = rows.slice(0, request.limit);
      const last = items.at(-1);
      return ok(
        rows.length > request.limit && last !== undefined
          ? { items, nextAfter: last.id }
          : { items },
      );
    },

    async acknowledge(request) {
      const view = await deps.store.acknowledge(
        { tenantId: request.tenantId, brandId: request.brandId, anomalyId: request.anomalyId },
        { userId: request.userId, at: deps.clock.now() },
      );
      return view === undefined ? err(new AppError('NOT_FOUND', 'Anomaly not found')) : ok(view);
    },
  };
}
