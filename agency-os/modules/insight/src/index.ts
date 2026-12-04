export * from './contract.js';
export {
  createInsightService,
  INSIGHT_TENANT_PAGE,
  MAX_KNOWN_EVIDENCE,
  MAX_PAGE,
  MAX_RECHECK_PERSONAS,
  type EvidenceSummary,
  type FindingView,
  type InsightService,
  type InsightServiceDependencies,
  type PersonaUse,
  type PersonaView,
  type RecheckOutcome,
  type TenantPage,
} from './application/insight-service.js';
export {
  createInsightReadModels,
  MAX_CAMPAIGN_DAYS,
  MAX_PERSONA_ITEMS,
  MAX_QUERY_ROWS,
  type InsightReadModels,
  type OwnedAudience,
  type PersonaLeadRow,
  type PersonaLeads,
  type ReadModelDependencies,
} from './application/read-models.js';
export type {
  BookingFacts,
  BrandFacts,
  BrandRef,
  CampaignRow,
  DimensionRow,
  IcpFacts,
  InsightScope,
  InsightTenantDirectory,
  InsightTransaction,
  InsightUnitOfWork,
  OwnedAudienceSource,
  PersonaLeadSource,
  PlannerExportGate,
  PlannerExportStore,
} from './application/ports.js';
export type { Actor, BrandId, EvidenceId, FindingId, PersonaId } from './domain/common.js';
export type { Evidence, EvidenceInput, EvidenceMetric } from './domain/evidence.js';
export type { Finding, FindingInput, Strength } from './domain/finding.js';
export type {
  CountRow,
  QueryRow,
  QuerySummary,
  QueryView,
  RepeatRate,
  ThemeRow,
} from './domain/owned-audience.js';
export type { Persona, PersonaInput } from './domain/persona.js';
export type { CampaignDay, MetaDay, PersonaItem } from './domain/persona-leads.js';
export type {
  PlannerExport,
  PlannerExportId,
  PlannerExportInput,
  PlannerExportWithRows,
  PlannerRow,
  PlannerRowInput,
  PlannerVolume,
} from './domain/planner-export.js';
export {
  createInsightTenantDirectory,
  createKyselyInsightUnitOfWork,
} from './infrastructure/kysely-insight.js';
export { createBrandFacts, type BrandBrainReader } from './infrastructure/sources.js';
