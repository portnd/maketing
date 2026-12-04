export {
  createOnboardingService,
  type OnboardingService,
  type OnboardingServiceDependencies,
  type SetRequirementStatusCommand,
} from './application/onboarding-service.js';
export type {
  Actor,
  BrandFactsSource,
  BrandRef,
  ConnectionFactsSource,
  LocalSearchFactsSource,
  RequirementStatusStore,
  ResearchFactsSource,
} from './application/ports.js';
export {
  assessReadiness,
  deriveStatus,
  engineReadiness,
  isSatisfied,
  LEVEL_WEIGHTS,
  readinessScore,
  requirementReadiness,
  STATUS_CREDIT,
  STATUSES,
  type AutoFacts,
  type BrandFacts,
  type ConnectionFact,
  type LocalSearchFact,
  type EngineReadiness,
  type ReadinessReport,
  type RecordedStatus,
  type RequirementReadiness,
  type RequirementStatus,
  type ResearchFact,
} from './domain/readiness.js';
export * from './contract.js';
export {
  findRequirement,
  LEVELS,
  MANUAL_REQUIREMENT_KEYS,
  OWNERS,
  REQUIREMENT_KEY_FORMAT,
  REQUIREMENTS,
  requirementsFor,
  type AutoFact,
  type BrandId,
  type DocumentKindFact,
  type Level,
  type Owner,
  type ProviderFact,
  type Requirement,
  type RequirementSource,
} from './domain/registry.js';
export {
  MAX_EVIDENCE_URL_LENGTH,
  MAX_NOTE_CHARS,
  validateStatusChange,
  type StatusChange,
  type StatusChangeInput,
} from './domain/status-change.js';
export { createRequirementStatusStore } from './infrastructure/kysely-requirement-status-store.js';
