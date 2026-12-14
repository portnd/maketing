import type { ConnectionsService, LocalDate, MetricTotalsReader } from '@agency-os/analytics';
import type { BookingReportingFacts } from '@agency-os/booking';
import type { BrandBrainService } from '@agency-os/brand-brain';
import { map } from '@agency-os/kernel';
import type { ContentReportingFacts } from '@agency-os/content';
import type { LocalSearchReportingFacts } from '@agency-os/local-search';
import type { PipelineReportingFacts } from '@agency-os/pipeline';
import {
  combineRatings,
  type BaselineSummary,
  type BaselineView,
  type BrandDirectory,
  type BrandId,
  type EngineFacts,
  type Figure,
  type LocalSearchFacts,
  type AnalyticsFacts,
  type ObservationView,
  type Period,
  type ProgressReport,
  type ProgressRow,
  type ReportingService,
} from '@agency-os/reporting';
import type {
  BaselineDto,
  BaselineSummaryDto,
  MetricObservationDto,
  ProgressReportDto,
  ProgressRowDto,
  ReportFigureDto,
  ReportingPort,
  ReportPeriodDto,
  TenantAccessScope,
} from '../ports.js';

/**
 * Progress reporting in the composition root (ADR 0052): the report reads every engine only
 * through these adapters over their public reads, never their tables.
 */

type Day = Parameters<EngineFacts['activity']>[1]['from'];

/** Whether the tenant has the brand: Brand Brain answers NOT_FOUND; any other failure throws. */
export function createReportingBrands(
  brandBrain: Pick<BrandBrainService, 'getBrand'>,
): BrandDirectory {
  return {
    async exists(ref) {
      const brand = await brandBrain.getBrand({
        tenantId: ref.tenantId,
        brandId: ref.brandId,
      });
      if (brand.ok) return true;
      if (brand.error.code === 'NOT_FOUND') return false;
      throw brand.error;
    },
  };
}

/** The analytics warehouse: connections and brand-level daily totals of active connections. */
export function createReportingAnalytics(deps: {
  readonly connections: Pick<ConnectionsService, 'listConnections'>;
  readonly totals: MetricTotalsReader;
}): AnalyticsFacts {
  return {
    async connections(ref) {
      const views = await deps.connections.listConnections({
        tenantId: ref.tenantId,
        brandId: ref.brandId,
      });
      return views.map((view) => ({
        provider: view.provider,
        status: view.status,
        historyStart: view.historyStart as string as Day,
        syncedThrough: view.syncedThrough as string | null as Day | null,
      }));
    },
    async dailyPoints(ref, range) {
      const points = await deps.totals.dailyTotals(ref.tenantId, {
        brandId: ref.brandId,
        activeOnly: true,
        range: { from: range.from as string as LocalDate, to: range.to as string as LocalDate },
      });
      return points.map((point) => ({
        metric: point.metric,
        date: point.date as string as Day,
        value: point.value,
        currency: point.currency,
      }));
    },
  };
}

export function createReportingLocalSearch(facts: LocalSearchReportingFacts): LocalSearchFacts {
  return {
    async reviewActivity(ref, range) {
      const activity = await facts.reviewActivity(ref, range);
      return {
        firstReviewedOn: activity.firstReviewedOn as Day | null,
        lastImportedOn: activity.lastImportedOn as Day | null,
        reviewsInRange: activity.reviewsInRange,
      };
    },
    async ratingIn(ref, window) {
      const snapshots = await facts.latestSnapshots(ref, window);
      return combineRatings(
        snapshots.map((snapshot) => ({
          capturedOn: snapshot.capturedOn as Day,
          ratingX100: snapshot.ratingX100,
          reviewCount: snapshot.reviewCount,
        })),
      );
    },
  };
}

export function createReportingPipeline(facts: PipelineReportingFacts): EngineFacts {
  return {
    async activity(ref, range) {
      const activity = await facts.activity(ref, range);
      return {
        trackedFrom: activity.trackedFrom as Day | null,
        totals: [
          { metric: 'new_deals', currency: null, value: activity.dealsCreated },
          ...activity.won.flatMap((won) => [
            { metric: 'deals_won' as const, currency: null, value: won.deals },
            { metric: 'won_value' as const, currency: won.currency, value: won.valueMinor },
          ]),
        ],
      };
    },
  };
}

export function createReportingBooking(facts: BookingReportingFacts): EngineFacts {
  return {
    async activity(ref, range) {
      const activity = await facts.activity(ref, range);
      return {
        trackedFrom: activity.trackedFrom as Day | null,
        totals: [
          { metric: 'bookings_requested', currency: null, value: activity.requested },
          { metric: 'bookings_completed', currency: null, value: activity.completed },
        ],
      };
    },
  };
}

export function createReportingContent(facts: ContentReportingFacts): EngineFacts {
  return {
    async activity(ref, range) {
      const activity = await facts.activity(ref, range);
      return {
        trackedFrom: activity.trackedFrom as Day | null,
        totals: [{ metric: 'content_published', currency: null, value: activity.published }],
      };
    },
  };
}

// ---- DTOs -------------------------------------------------------------------------------------

const periodDto = (period: Period): ReportPeriodDto => ({
  kind: period.kind,
  start: period.from,
  end: period.to,
  days: period.days,
});

export function toFigureDto(figure: Figure): ReportFigureDto {
  return {
    status: figure.status,
    ...(figure.value !== undefined && { value: figure.value }),
    ...(figure.coveredDays !== undefined && { coveredDays: figure.coveredDays }),
    ...(figure.perDay !== undefined && { perDay: figure.perDay }),
    ...(figure.observedOn !== undefined && { observedOn: figure.observedOn }),
  };
}

function toRowDto(row: ProgressRow): ProgressRowDto {
  return {
    metric: row.metric,
    label: row.label,
    area: row.area,
    kind: row.kind,
    unit: row.unit,
    direction: row.direction,
    currency: row.currency,
    current: toFigureDto(row.current),
    previous: toFigureDto(row.previous),
    baseline: row.baseline === null ? null : toFigureDto(row.baseline),
    ...(row.vsPrevious !== undefined && { vsPrevious: row.vsPrevious }),
    ...(row.vsBaseline !== undefined && { vsBaseline: row.vsBaseline }),
    ...(row.baselinePace !== undefined && { baselinePace: row.baselinePace }),
    comparedWith: row.comparedWith,
    verdict: row.verdict,
  };
}

export function toBaselineSummaryDto(baseline: BaselineSummary): BaselineSummaryDto {
  return {
    id: baseline.id,
    marketingStart: baseline.marketingStart,
    windowDays: baseline.windowDays,
    window: { start: baseline.window.from, end: baseline.window.to },
    status: baseline.status,
    capturedAt: baseline.capturedAt.toISOString(),
    capturedBy: baseline.capturedBy,
    ...(baseline.note !== null && { note: baseline.note }),
    ...(baseline.supersededAt !== null && { supersededAt: baseline.supersededAt.toISOString() }),
    ...(baseline.supersededReason !== null && { supersededReason: baseline.supersededReason }),
  };
}

export function toBaselineDto(baseline: BaselineView): BaselineDto {
  return {
    ...toBaselineSummaryDto(baseline),
    metrics: baseline.metrics.map((metric) => ({
      metric: metric.metric,
      currency: metric.currency,
      status: metric.status,
      ...(metric.value !== null && { value: metric.value }),
      ...(metric.coveredDays !== null && { coveredDays: metric.coveredDays }),
      ...(metric.observedOn !== null && { observedOn: metric.observedOn }),
    })),
  };
}

export function toObservationDto(observation: ObservationView): MetricObservationDto {
  return {
    id: observation.id,
    metric: observation.metric,
    from: observation.range.from,
    to: observation.range.to,
    value: observation.value,
    source: observation.source,
    ...(observation.sourceUrl !== null && { sourceUrl: observation.sourceUrl }),
    ...(observation.note !== null && { note: observation.note }),
    recordedBy: observation.recordedBy,
    createdAt: observation.createdAt.toISOString(),
    updatedAt: observation.updatedAt.toISOString(),
  };
}

export function toProgressReportDto(report: ProgressReport): ProgressReportDto {
  return {
    period: periodDto(report.period),
    previousPeriod: periodDto(report.previousPeriod),
    through: report.through,
    inProgress: report.inProgress,
    baseline: report.baseline === null ? null : toBaselineSummaryDto(report.baseline),
    ...(report.weeksSinceStart !== undefined && { weeksSinceStart: report.weeksSinceStart }),
    rows: report.rows.map(toRowDto),
    untracked: [...report.untracked],
    improved: [...report.improved],
    declined: [...report.declined],
  };
}

const actorOf = (scope: TenantAccessScope) => ({ type: 'user' as const, id: scope.userId });
const ref = (scope: TenantAccessScope, brandId: string) => ({
  tenantId: scope.tenantId,
  brandId: brandId as BrandId,
});

/** Adapts the reporting service to the HTTP layer's port. */
export function createReportingAdapter(service: ReportingService): ReportingPort {
  return {
    async getBaselines(scope, brandId) {
      return map(await service.getBaselines(ref(scope, brandId)), (board) => ({
        current: board.current === null ? null : toBaselineDto(board.current),
        history: board.history.map(toBaselineSummaryDto),
      }));
    },
    async captureBaseline(scope, brandId, body) {
      return map(
        await service.captureBaseline({ ...ref(scope, brandId), ...body, actor: actorOf(scope) }),
        toBaselineDto,
      );
    },
    async recordObservation(scope, brandId, body) {
      return map(
        await service.recordObservation({ ...ref(scope, brandId), ...body, actor: actorOf(scope) }),
        (saved) => ({ observation: toObservationDto(saved.view), corrected: saved.corrected }),
      );
    },
    async listObservations(scope, brandId, query) {
      return map(await service.listObservations(ref(scope, brandId), query), (rows) =>
        rows.map(toObservationDto),
      );
    },
    async progressReport(scope, brandId, query) {
      return map(
        await service.progressReport({
          ...ref(scope, brandId),
          period: query.period,
          start: query.start,
        }),
        toProgressReportDto,
      );
    },
  };
}
