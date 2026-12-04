import type { AppError, Result, TenantId } from '@agency-os/kernel';
import {
  validateBriefFields,
  type Baseline,
  type BriefAudience,
  type BriefFields,
  type BriefPlaybook,
  type LaunchBriefInput,
} from './brief.js';
import type { Actor, ResearchProgramId } from './common.js';

/** One audience the brand's research targets, with the conversion it is measured by (D14). */
export type ScopeAudience = BriefAudience;

/**
 * What a brand's market research covers (ADR 0047): the launch brief's fields, moved to the
 * brand's research program so every engine shares them. Each save is a new version.
 */
export interface ResearchScope {
  readonly id: string;
  readonly tenantId: TenantId;
  readonly programId: ResearchProgramId;
  readonly version: number;
  readonly goals: readonly string[];
  readonly audiences: readonly ScopeAudience[];
  readonly currentSiteUrl: string | null;
  readonly constraints: readonly string[];
  readonly baseline: Baseline;
  readonly createdBy: Actor;
  readonly createdAt: Date;
}

/** A scope as the chat or a person writes it: untrusted. */
export type ResearchScopeInput = LaunchBriefInput;

/**
 * Checks a research scope with the brief's rules for the brand's playbook (D14, ADR 0049:
 * conversions per audience; no health segmentation with health_wellness).
 */
export function validateScope(
  input: ResearchScopeInput,
  playbook: BriefPlaybook,
): Result<BriefFields, AppError> {
  return validateBriefFields(input, 'research scope', playbook);
}
