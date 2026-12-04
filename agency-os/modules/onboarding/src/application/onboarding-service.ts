import { ok, type AppError, type Result } from '@agency-os/kernel';
import {
  assessReadiness,
  requirementReadiness,
  type AutoFacts,
  type ReadinessReport,
  type RequirementReadiness,
} from '../domain/readiness.js';
import { findRequirement, REQUIREMENTS } from '../domain/registry.js';
import { validateStatusChange, type StatusChangeInput } from '../domain/status-change.js';
import type {
  Actor,
  BrandFactsSource,
  BrandRef,
  ConnectionFactsSource,
  LocalSearchFactsSource,
  RequirementStatusStore,
  ResearchFactsSource,
} from './ports.js';

export interface OnboardingServiceDependencies {
  readonly store: RequirementStatusStore;
  readonly brandFacts: BrandFactsSource;
  readonly connectionFacts: ConnectionFactsSource;
  readonly researchFacts: ResearchFactsSource;
  readonly localSearchFacts: LocalSearchFactsSource;
}

export type SetRequirementStatusCommand = BrandRef &
  StatusChangeInput & {
    readonly actor: Actor;
  };

export interface OnboardingService {
  /** The brand's Data Readiness report; `NOT_FOUND` when the tenant has no such brand. */
  getReadiness(ref: BrandRef): Promise<Result<ReadinessReport, AppError>>;
  /**
   * Records the status of a manual requirement and returns it as the report shows it.
   * Errors as {@link validateStatusChange}, and `NOT_FOUND` for an unknown brand.
   */
  setRequirementStatus(
    command: SetRequirementStatusCommand,
  ): Promise<Result<RequirementReadiness, AppError>>;
}

/** Manual requirements read nothing from the facts; this keeps the signature honest. */
const NO_FACTS: AutoFacts = {
  businessModel: null,
  claimPacks: [],
  documents: {},
  approvedProfileVersion: null,
  connections: [],
  research: { stage: null, approvedDossierVersion: null },
  localSearch: { locations: 0, managerAccess: 0, verified: 0 },
};

export function createOnboardingService(deps: OnboardingServiceDependencies): OnboardingService {
  return {
    async getReadiness(ref) {
      // Independent reads, each in its own module and transaction (no cross-module joins).
      const [brand, connections, research, localSearch, recorded] = await Promise.all([
        deps.brandFacts.brandFacts(ref),
        deps.connectionFacts.connections(ref),
        deps.researchFacts.research(ref),
        deps.localSearchFacts.localSearch(ref),
        deps.store.list(ref),
      ]);
      if (!brand.ok) return brand;
      return ok(
        assessReadiness(REQUIREMENTS, recorded, {
          ...brand.value,
          connections,
          research,
          localSearch,
        }),
      );
    },

    async setRequirementStatus(command) {
      const change = validateStatusChange(command);
      if (!change.ok) return change;
      const recorded = await deps.store.record(
        { tenantId: command.tenantId, brandId: command.brandId },
        { ...change.value, actor: command.actor },
      );
      if (!recorded.ok) return recorded;
      const requirement = findRequirement(change.value.key);
      /* v8 ignore next 3 -- validateStatusChange only accepts registry keys. */
      if (requirement === undefined) {
        throw new Error(`Validated requirement ${change.value.key} is not in the registry`);
      }
      return ok(requirementReadiness(requirement, recorded.value, NO_FACTS));
    },
  };
}
