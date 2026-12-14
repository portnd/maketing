import { AppError, err, ok, type Clock, type Result } from '@agency-os/kernel';
import {
  fromBaselineMetrics,
  toBaselineMetrics,
  validateBaselineRequest,
  type BaselineRequest,
} from '../domain/baseline.js';
import { isManualMetric, METRIC_KEYS } from '../domain/catalogue.js';
import { validateObservation, type ObservationInput } from '../domain/observation.js';
import {
  bangkokDate,
  daysBetween,
  lastCompletePeriod,
  minDate,
  parsePeriodStart,
  periodContaining,
  previousPeriod,
  type DateRange,
  type LocalDate,
  type Period,
  type PeriodKind,
} from '../domain/period.js';
import { progressRows, type ProgressRows } from '../domain/progress.js';
import { assembleReadings, levelWindow, type Readings } from '../domain/readings.js';
import {
  analyticsReadings,
  engineReadings,
  localSearchReadings,
  manualReadings,
} from '../domain/sources.js';
import type {
  Actor,
  BaselineSummary,
  BaselineView,
  BrandRef,
  ObservationId,
  ObservationView,
  ReportingSources,
  ReportingStore,
} from './ports.js';

export const DEFAULT_OBSERVATION_PAGE = 50;
export const MAX_OBSERVATION_PAGE = 200;
/** Superseded baselines listed with the current one. */
export const BASELINE_HISTORY = 20;

export interface ReportingServiceDependencies {
  readonly store: ReportingStore;
  readonly sources: ReportingSources;
  readonly clock: Clock;
}

export interface BaselineBoard {
  readonly current: BaselineView | null;
  /** Newest first, the current one included. */
  readonly history: readonly BaselineSummary[];
}

export interface ProgressReport extends ProgressRows {
  readonly period: Period;
  readonly previousPeriod: Period;
  /** The last day the report counts: the period's end, or today while it is still running. */
  readonly through: LocalDate;
  readonly inProgress: boolean;
  readonly baseline: BaselineSummary | null;
  /** Whole weeks from the marketing start to `through`; absent without a baseline or before it. */
  readonly weeksSinceStart?: number;
}

export interface ReportingService {
  /** Freezes the brand's numbers over the days before the marketing start (ADR 0052 §1). */
  captureBaseline(
    command: BrandRef & BaselineRequest & { readonly actor: Actor },
  ): Promise<Result<BaselineView, AppError>>;
  getBaselines(ref: BrandRef): Promise<Result<BaselineBoard, AppError>>;
  recordObservation(
    command: BrandRef & ObservationInput & { readonly actor: Actor },
  ): Promise<Result<{ readonly view: ObservationView; readonly corrected: boolean }, AppError>>;
  listObservations(
    ref: BrandRef,
    query: {
      readonly metric?: string | undefined;
      readonly limit?: number | undefined;
      readonly before?: string | undefined;
    },
  ): Promise<Result<readonly ObservationView[], AppError>>;
  /** A week or month against the one before and the baseline; without `start`, the last ended. */
  progressReport(
    request: BrandRef & { readonly period: PeriodKind; readonly start?: string | undefined },
  ): Promise<Result<ProgressReport, AppError>>;
}

const notFound = () => err(new AppError('NOT_FOUND', 'Brand not found'));
const invalid = (message: string, field: string) =>
  err(new AppError('VALIDATION_FAILED', message, { details: { field } }));

export function createReportingService(deps: ReportingServiceDependencies): ReportingService {
  const { store, sources } = deps;
  const today = () => bangkokDate(deps.clock.now());

  /**
   * Every engine's readings over `range`, levels as of `levelDate`. One read after another: a
   * request never holds several pool connections at once.
   */
  async function collect(
    ref: BrandRef,
    range: DateRange,
    levelDate: LocalDate,
    now: LocalDate,
  ): Promise<Readings> {
    const connections = await sources.analytics.connections(ref);
    const points = await sources.analytics.dailyPoints(ref, range);
    const reviews = await sources.localSearch.reviewActivity(ref, range);
    const rating = await sources.localSearch.ratingIn(ref, levelWindow(levelDate));
    const pipeline = await sources.pipeline.activity(ref, range);
    const booking = await sources.booking.activity(ref, range);
    const content = await sources.content.activity(ref, range);
    const manual = await store.manualFacts(ref, range, levelWindow(levelDate));
    const local = localSearchReadings(range, reviews, rating);
    const own = manualReadings(range, levelDate, manual.flows, manual.levels);
    return assembleReadings(
      range,
      [
        ...analyticsReadings(range, connections, points),
        ...local.flows,
        ...engineReadings('pipeline', range, now, pipeline),
        ...engineReadings('booking', range, now, booking),
        ...engineReadings('content', range, now, content),
        ...own.flows,
      ],
      [...local.levels, ...own.levels],
      METRIC_KEYS,
    );
  }

  const summaryOf = (view: BaselineView): BaselineSummary => {
    const { metrics: _metrics, ...summary } = view;
    return summary;
  };

  return {
    async captureBaseline(command) {
      const now = today();
      const request = validateBaselineRequest(command, now);
      if (!request.ok) return request;
      const ref: BrandRef = { tenantId: command.tenantId, brandId: command.brandId };
      if (!(await sources.brands.exists(ref))) return notFound();
      const { window, marketingStart } = request.value;
      // Levels as of the start day: the last reading before marketing changed anything.
      const readings = await collect(ref, window, marketingStart, now);
      return store.saveBaseline(
        ref,
        { ...request.value, metrics: toBaselineMetrics(readings) },
        command.actor,
      );
    },

    async getBaselines(ref) {
      if (!(await sources.brands.exists(ref))) return notFound();
      const current = await store.currentBaseline(ref);
      const history = await store.baselineHistory(ref, BASELINE_HISTORY);
      return ok({ current, history });
    },

    async recordObservation(command) {
      const observation = validateObservation(command, today());
      if (!observation.ok) return observation;
      const ref: BrandRef = { tenantId: command.tenantId, brandId: command.brandId };
      return store.recordObservation(ref, observation.value, command.actor);
    },

    async listObservations(ref, query) {
      if (query.metric !== undefined && !isManualMetric(query.metric)) {
        return invalid('metric must be a manually recorded metric', 'metric');
      }
      const limit = query.limit ?? DEFAULT_OBSERVATION_PAGE;
      if (!Number.isInteger(limit) || limit < 1 || limit > MAX_OBSERVATION_PAGE) {
        return invalid(`limit must be 1–${String(MAX_OBSERVATION_PAGE)}`, 'limit');
      }
      if (!(await sources.brands.exists(ref))) return notFound();
      return ok(
        await store.listObservations(ref, {
          metric: query.metric,
          limit,
          before: query.before as ObservationId | undefined,
        }),
      );
    },

    async progressReport(request) {
      const now = today();
      let period = lastCompletePeriod(request.period, now);
      if (request.start !== undefined) {
        const parsed = parsePeriodStart(request.period, request.start);
        if (parsed === undefined) {
          return invalid(
            request.period === 'week'
              ? 'start must be a Monday (YYYY-MM-DD)'
              : 'start must be the first day of a month (YYYY-MM-01)',
            'start',
          );
        }
        if (parsed.from > periodContaining(request.period, now).from) {
          return invalid('start cannot be in a future period', 'start');
        }
        period = parsed;
      }
      const ref: BrandRef = { tenantId: request.tenantId, brandId: request.brandId };
      if (!(await sources.brands.exists(ref))) return notFound();
      const through = minDate(period.to, now);
      const previous = previousPeriod(period);
      const current = await collect(ref, { from: period.from, to: through }, through, now);
      const before = await collect(ref, previous, previous.to, now);
      const baselineView = await store.currentBaseline(ref);
      const baseline =
        baselineView === null
          ? null
          : fromBaselineMetrics(baselineView.window, baselineView.metrics);
      const rows = progressRows(current, before, baseline, period.days);
      const sinceStart =
        baselineView === null ? -1 : daysBetween(baselineView.marketingStart, through);
      return ok({
        period,
        previousPeriod: previous,
        through,
        inProgress: through < period.to,
        baseline: baselineView === null ? null : summaryOf(baselineView),
        ...(sinceStart >= 0 && { weeksSinceStart: Math.floor((sinceStart + 1) / 7) }),
        ...rows,
      });
    },
  };
}
