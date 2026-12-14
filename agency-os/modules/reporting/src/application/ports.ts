import type { AppError, Brand, Result, TenantId } from '@agency-os/kernel';
import type { BaselineMetric, BaselineStatus, BaselineWindowDays } from '../domain/baseline.js';
import type { ManualMetric } from '../domain/catalogue.js';
import type { Observation, ObservationSource } from '../domain/observation.js';
import type { DateRange, LocalDate } from '../domain/period.js';
import type { FlowObservation } from '../domain/readings.js';
import type {
  AnalyticsConnection,
  AnalyticsPoint,
  EngineActivity,
  LevelObservation,
  RatingReading,
  ReviewActivity,
} from '../domain/sources.js';

export type BrandId = Brand<string, 'BrandId'>;
export type BaselineId = Brand<string, 'BaselineId'>;
export type ObservationId = Brand<string, 'ObservationId'>;

export interface BrandRef {
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
}

export interface Actor {
  readonly type: 'user' | 'agent' | 'system';
  readonly id: string;
}

// ---- other engines, through their public APIs (adapters in the composition root) -------------

/** Whether the tenant has the brand (Brand Brain). */
export interface BrandDirectory {
  exists(ref: BrandRef): Promise<boolean>;
}

/** The analytics warehouse: the brand's connections and its daily totals (ADR 0028, 0034). */
export interface AnalyticsFacts {
  connections(ref: BrandRef): Promise<readonly AnalyticsConnection[]>;
  /** Brand-level daily totals of active connections over the range. */
  dailyPoints(ref: BrandRef, range: DateRange): Promise<readonly AnalyticsPoint[]>;
}

/** Local Search (ADR 0050): imported reviews and rating snapshots. */
export interface LocalSearchFacts {
  reviewActivity(ref: BrandRef, range: DateRange): Promise<ReviewActivity>;
  /** The newest snapshot of each listing within `window`, combined; null when there is none. */
  ratingIn(ref: BrandRef, window: DateRange): Promise<RatingReading | null>;
}

/**
 * An engine that records as things happen: when it started for the brand, and its counts over
 * the range (Bangkok days). Pipeline: `new_deals`, `deals_won`, `won_value`; booking:
 * `bookings_requested`, `bookings_completed`; content: `content_published`.
 */
export interface EngineFacts {
  activity(ref: BrandRef, range: DateRange): Promise<EngineActivity>;
}

export interface ReportingSources {
  readonly brands: BrandDirectory;
  readonly analytics: AnalyticsFacts;
  readonly localSearch: LocalSearchFacts;
  readonly pipeline: EngineFacts;
  readonly booking: EngineFacts;
  readonly content: EngineFacts;
}

// ---- this module's own records --------------------------------------------------------------

export interface BaselineSummary {
  readonly id: BaselineId;
  readonly marketingStart: LocalDate;
  readonly windowDays: BaselineWindowDays;
  readonly window: DateRange;
  readonly status: BaselineStatus;
  readonly capturedAt: Date;
  readonly capturedBy: Actor;
  readonly note: string | null;
  readonly supersededAt: Date | null;
  readonly supersededReason: string | null;
}

export interface BaselineView extends BaselineSummary {
  readonly metrics: readonly BaselineMetric[];
}

export interface NewBaseline {
  readonly marketingStart: LocalDate;
  readonly windowDays: BaselineWindowDays;
  readonly window: DateRange;
  readonly note: string | null;
  readonly replaceReason: string | null;
  readonly metrics: readonly BaselineMetric[];
}

export interface ObservationView {
  readonly id: ObservationId;
  readonly metric: ManualMetric;
  readonly range: DateRange;
  readonly value: number;
  readonly source: ObservationSource;
  readonly sourceUrl: string | null;
  readonly note: string | null;
  readonly recordedBy: Actor;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface ObservationQuery {
  readonly metric?: ManualMetric | undefined;
  readonly limit: number;
  /** Keyset: observations recorded before this one (ids are time-ordered). */
  readonly before?: ObservationId | undefined;
}

/**
 * The reporting schema, in the tenant's scope (RLS). Writes audit in the same transaction.
 * - `saveBaseline`: with `replaceReason`, supersedes the current baseline (`VALIDATION_FAILED`
 *   when there is none); without it, `CONFLICT` when one exists. `NOT_FOUND` for an unknown brand.
 * - `recordObservation`: the same metric and range again corrects the value; an overlapping
 *   range of the same metric is a `CONFLICT`.
 */
export interface ReportingStore {
  currentBaseline(ref: BrandRef): Promise<BaselineView | null>;
  baselineHistory(ref: BrandRef, limit: number): Promise<readonly BaselineSummary[]>;
  saveBaseline(
    ref: BrandRef,
    baseline: NewBaseline,
    actor: Actor,
  ): Promise<Result<BaselineView, AppError>>;
  recordObservation(
    ref: BrandRef,
    observation: Observation,
    actor: Actor,
  ): Promise<Result<{ readonly view: ObservationView; readonly corrected: boolean }, AppError>>;
  listObservations(ref: BrandRef, query: ObservationQuery): Promise<readonly ObservationView[]>;
  /** Flow observations inside `range` and level observations inside `levelWindow`. */
  manualFacts(
    ref: BrandRef,
    range: DateRange,
    levelWindow: DateRange,
  ): Promise<{
    readonly flows: readonly FlowObservation[];
    readonly levels: readonly LevelObservation[];
  }>;
}
