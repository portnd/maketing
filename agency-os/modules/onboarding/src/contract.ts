/**
 * The onboarding contract (ADR 0049): the engines and the business-model playbooks, with no
 * database code behind them. Other modules and the AI clients import this subpath to read a
 * brand's playbook (its conversions, guards, engine order and wording) instead of assuming one
 * vertical.
 */
export { ENGINE_LABELS, ENGINES, type Engine } from './domain/engines.js';
export {
  appliesHealthGuard,
  AUDIENCES,
  BUSINESS_MODEL_LABELS,
  BUSINESS_MODELS,
  CLAIM_PACK_LABELS,
  CLAIM_PACK_SEEDS,
  CLAIM_PACKS,
  CONVERSION_LABELS,
  CONVERSIONS,
  CONVERSIONS_BY_AUDIENCE,
  conversionFits,
  conversionsFor,
  LEAD_CONVERSIONS,
  LEGACY_PLAYBOOK,
  parseBusinessModel,
  playbookGuide,
  PLAYBOOKS,
  prohibitedClaimSeeds,
  resolvePlaybook,
  REVIEW_REQUEST_TRIGGERS,
  type Audience,
  type BrandModelFacts,
  type BusinessModel,
  type ClaimPack,
  type Conversion,
  type LeadConversion,
  type Playbook,
  type ResolvedPlaybook,
  type ReviewRequestTrigger,
} from './domain/playbooks.js';
