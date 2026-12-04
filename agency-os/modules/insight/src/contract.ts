/**
 * The insight contract for AI clients (ADR 0035): closed lists, limits, the documented rules and
 * the health-condition guard, with no database code behind them. The MCP server imports this
 * subpath so what a chat records or proposes is refused before the call when it would be refused
 * after it.
 */
export { AUDIENCES, MAX_URL_LENGTH, type Audience } from './domain/common.js';
export {
  DATASET_METHODS,
  EVIDENCE_METHODS,
  EVIDENCE_SOURCE_TYPES,
  MAX_DATASET_CHARS,
  MAX_EVIDENCE_AGE_DAYS,
  MAX_EXCERPT_CHARS,
  MAX_METRIC_ABS,
  MAX_METRIC_LABEL_CHARS,
  residualPersonalMarker,
  SOURCE_METHODS,
  type EvidenceMethod,
  type EvidenceSourceType,
} from './domain/evidence.js';
export {
  FINDING_KINDS,
  FINDING_RULE,
  MAX_FINDING_EVIDENCE,
  MAX_FINDING_STATEMENT_CHARS,
  STRENGTH_LABELS,
  type FindingKind,
  type StrengthLabel,
} from './domain/finding.js';
export {
  checkHealthSegmentation,
  findHealthTerms,
  HEALTH_CONDITION_TERMS,
  HEALTH_REFRAME_HINT,
  type HealthMatch,
} from './domain/health-guard.js';
export {
  LEAD_GOALS,
  MAX_PERSONA_CTA_CHARS,
  MAX_PERSONA_DESCRIPTION_CHARS,
  MAX_PERSONA_FINDINGS,
  MAX_PERSONA_NAME_CHARS,
  PERSONA_APPROVAL_KIND,
  PERSONA_FRESHNESS,
  PERSONA_STATUSES,
  type InsightPlaybook,
  type LeadGoal,
  type PersonaStatus,
} from './domain/persona.js';
export {
  MAX_PENDING_PLANNER_EXPORTS,
  MAX_PLANNER_LABEL_CHARS,
  MAX_PLANNER_PERIOD_DAYS,
  MAX_PLANNER_QUERY_CHARS,
  MAX_PLANNER_ROWS,
  MAX_PLANNER_SHOWN_CHARS,
  MAX_PLANNER_TARGETING_CHARS,
  parseShownVolume,
  PLANNER_EXPORT_APPROVAL_KIND,
  PLANNER_EXPORT_STATUSES,
  queryKey,
  type PlannerExportStatus,
} from './domain/planner-export.js';
export {
  ATTRIBUTION_DAYS,
  DEFAULT_LEAD_DAYS,
  MAX_LEAD_DAYS,
  MIN_LEAD_DAYS,
} from './domain/persona-leads.js';
export {
  DEFAULT_OWNED_DAYS,
  MAX_OWNED_DAYS,
  MIN_GROUP_SIZE,
  MIN_OWNED_DAYS,
  SEARCH_INTENT_NAMES,
  type SearchIntent,
} from './domain/owned-audience.js';
