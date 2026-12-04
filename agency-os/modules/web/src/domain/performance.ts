import { err, ok, type AppError, type Result, type TenantId } from '@agency-os/kernel';
import {
  boundedLine,
  conflict,
  invalid,
  type Actor,
  type ResearchProgramId,
  type PerformanceRunId,
} from './common.js';

export const PERFORMANCE_STRATEGIES = ['mobile', 'desktop'] as const;
export type PerformanceStrategy = (typeof PERFORMANCE_STRATEGIES)[number];

export const RUN_STATUSES = ['requested', 'succeeded', 'failed'] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

/**
 * Where field data (real Chrome users, p75) came from: the CrUX API (with a key), or the
 * PageSpeed response's own CrUX section for the page or, failing that, its origin.
 */
export const FIELD_SOURCES = ['crux_api', 'psi_page', 'psi_origin'] as const;
export type FieldSource = (typeof FIELD_SOURCES)[number];

/** Whether PageSpeed was called with the agency's API key or keyless (low shared quota). */
export const KEY_MODES = ['keyed', 'keyless'] as const;
export type KeyMode = (typeof KEY_MODES)[number];

/** Measurements one research program may request per Bangkok day. */
export const MAX_RUNS_PER_DAY = 10;
export const MIN_WAIVER_CHARS = 10;
export const MAX_WAIVER_CHARS = 500;

/** Core Web Vitals thresholds (web.dev): good up to the first, poor beyond the second. */
export const VITAL_THRESHOLDS = {
  lcpMs: [2_500, 4_000],
  inpMs: [200, 500],
  cls: [0.1, 0.25],
} as const;
export type Vital = keyof typeof VITAL_THRESHOLDS;
export type VitalRating = 'good' | 'needs_improvement' | 'poor';

export function rateVital(vital: Vital, value: number): VitalRating {
  const [good, poor] = VITAL_THRESHOLDS[vital];
  return value <= good ? 'good' : value <= poor ? 'needs_improvement' : 'poor';
}

/** Lighthouse category scores, 0–100. */
export interface CategoryScores {
  readonly performance: number;
  readonly accessibility: number | null;
  readonly bestPractices: number | null;
  readonly seo: number | null;
}

/** Lab metrics from the Lighthouse run (no INP in the lab; TBT stands in for it). */
export interface LabMetrics {
  readonly lcpMs: number | null;
  readonly cls: number | null;
  readonly tbtMs: number | null;
  readonly fcpMs: number | null;
}

/** p75 field metrics from real Chrome users over 28 days. */
export interface FieldMetrics {
  readonly source: FieldSource;
  readonly lcpP75Ms: number | null;
  readonly inpP75Ms: number | null;
  readonly clsP75: number | null;
}

export interface Measurement {
  readonly keyMode: KeyMode;
  readonly scores: CategoryScores;
  readonly lab: LabMetrics;
  /** Null when Chrome has too little traffic for the page or origin. */
  readonly field: FieldMetrics | null;
  readonly analysedAt: Date;
}

export interface PerformanceRun {
  readonly id: PerformanceRunId;
  readonly tenantId: TenantId;
  readonly programId: ResearchProgramId;
  readonly url: string;
  readonly strategy: PerformanceStrategy;
  readonly status: RunStatus;
  readonly requestedBy: Actor;
  readonly requestedAt: Date;
  readonly completedAt: Date | null;
  readonly measurement: Measurement | null;
  readonly failureCode: string | null;
}

/** A requested measurement of the research scope's current site. */
export function requestRun(context: {
  readonly id: PerformanceRunId;
  readonly tenantId: TenantId;
  readonly programId: ResearchProgramId;
  readonly url: string;
  readonly strategy: PerformanceStrategy;
  readonly requestedBy: Actor;
  readonly now: Date;
}): PerformanceRun {
  return {
    id: context.id,
    tenantId: context.tenantId,
    programId: context.programId,
    url: context.url,
    strategy: context.strategy,
    status: 'requested',
    requestedBy: context.requestedBy,
    requestedAt: context.now,
    completedAt: null,
    measurement: null,
    failureCode: null,
  };
}

const notRequested = (run: PerformanceRun) =>
  conflict('Only a requested measurement can complete', {
    reason: 'run_not_requested',
    status: run.status,
  });

export function completeRun(
  run: PerformanceRun,
  measurement: Measurement,
  now: Date,
): Result<PerformanceRun, AppError> {
  if (run.status !== 'requested') return err(notRequested(run));
  return ok({ ...run, status: 'succeeded', completedAt: now, measurement });
}

const FAILURE_CODE = /^[a-z][a-z0-9_]{0,63}$/;

/** Fails a run with a short snake_case code (never the provider's message, which may echo input). */
export function failRun(
  run: PerformanceRun,
  code: string,
  now: Date,
): Result<PerformanceRun, AppError> {
  if (run.status !== 'requested') return err(notRequested(run));
  return ok({
    ...run,
    status: 'failed',
    completedAt: now,
    failureCode: FAILURE_CODE.exec(code) === null ? 'measurement_failed' : code,
  });
}

/** A person's reason for researching without a performance baseline (10–500 characters). */
export function checkWaiver(reason: string): Result<string, AppError> {
  const line = boundedLine(reason, MAX_WAIVER_CHARS);
  if (line === undefined || Array.from(line).length < MIN_WAIVER_CHARS) {
    return err(
      invalid(
        'performance waiver',
        'reason',
        `${String(MIN_WAIVER_CHARS)}–${String(MAX_WAIVER_CHARS)} characters`,
      ),
    );
  }
  return ok(line);
}
