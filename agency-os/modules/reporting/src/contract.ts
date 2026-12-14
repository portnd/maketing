/**
 * The reporting contract (ADR 0052): the metric catalogue, periods, verdicts and limits, with no
 * database code behind them. The API and the AI clients import this subpath for their schemas.
 */
export {
  BASELINE_STATUSES,
  BASELINE_WINDOW_DAYS,
  DEFAULT_BASELINE_WINDOW_DAYS,
  MAX_BASELINE_NOTE_CHARS,
  MAX_REPLACE_REASON_CHARS,
  MAX_START_AGE_DAYS,
} from './domain/baseline.js';
export {
  MANUAL_METRICS,
  METRIC_AREAS,
  METRIC_DIRECTIONS,
  METRIC_KEYS,
  METRIC_KINDS,
  METRIC_SOURCES,
  METRIC_UNITS,
  METRICS,
  type ManualMetric,
  type MetricArea,
  type MetricDefinition,
  type MetricDirection,
  type MetricKey,
  type MetricKind,
  type MetricSource,
  type MetricUnit,
} from './domain/catalogue.js';
export {
  MAX_OBSERVATION_AGE_DAYS,
  MAX_OBSERVATION_DAYS,
  MAX_OBSERVATION_NOTE_CHARS,
  MAX_OBSERVATION_VALUE,
  MAX_SOURCE_URL_LENGTH,
  OBSERVATION_SOURCES,
  type ObservationSource,
} from './domain/observation.js';
export { PERIOD_KINDS, REPORTING_TIME_ZONE, type PeriodKind } from './domain/period.js';
export {
  FIGURE_STATUSES,
  STEADY_PCT,
  VERDICTS,
  type FigureStatus,
  type Verdict,
} from './domain/progress.js';
export { MAX_LEVEL_AGE_DAYS } from './domain/readings.js';
