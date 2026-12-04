import type { ConnectionsService } from '@agency-os/analytics';
import type { BrandBrainService } from '@agency-os/brand-brain';
import { map } from '@agency-os/kernel';
import type { ResearchProgramService } from '@agency-os/web';
import {
  REQUIREMENTS,
  type BrandFactsSource,
  type BrandId,
  type ConnectionFactsSource,
  type DocumentKindFact,
  type OnboardingService,
  type ProviderFact,
  type ReadinessReport,
  type RequirementReadiness,
  type ResearchFactsSource,
} from '@agency-os/onboarding';
import type {
  OnboardingPort,
  ReadinessDto,
  ReadinessRequirementDto,
  TenantAccessScope,
} from '../ports.js';

/**
 * Onboarding in the composition root (ADR 0031): the readiness service reads other modules'
 * facts only through these adapters over their public services, never their tables.
 */

/** Document kinds the registry counts; every other kind (notes) is not a requirement. */
const COUNTED_KINDS: ReadonlySet<string> = new Set(
  REQUIREMENTS.flatMap((requirement) =>
    requirement.source === 'auto' && requirement.fact.kind === 'documents'
      ? [requirement.fact.documentKind]
      : [],
  ),
);

const isCountedKind = (kind: string): kind is DocumentKindFact => COUNTED_KINDS.has(kind);

/** Brand Brain facts: documents per kind (failed ones do not count) and the approved profile. */
export function createBrandBrainFacts(
  brandBrain: Pick<BrandBrainService, 'summarizeBrand'>,
): BrandFactsSource {
  return {
    async brandFacts(ref) {
      const summary = await brandBrain.summarizeBrand(ref);
      return map(summary, (value) => {
        const documents: Partial<Record<DocumentKindFact, number>> = {};
        for (const { kind, status, count } of value.documents) {
          if (status === 'failed' || !isCountedKind(kind)) continue;
          documents[kind] = (documents[kind] ?? 0) + count;
        }
        return {
          businessModel: value.businessModel,
          claimPacks: value.claimPacks,
          documents,
          approvedProfileVersion: value.approvedProfileVersion,
        };
      });
    },
  };
}

const PROVIDERS: ReadonlySet<string> = new Set<ProviderFact>(['search_console', 'ga4', 'meta_ads']);
const isProvider = (provider: string): provider is ProviderFact => PROVIDERS.has(provider);

/** The brand's data connections, as the analytics module reports them. */
export function createAnalyticsFacts(
  connections: Pick<ConnectionsService, 'listConnections'>,
): ConnectionFactsSource {
  return {
    async connections(ref) {
      const views = await connections.listConnections(ref);
      return views.flatMap((view) =>
        isProvider(view.provider)
          ? [{ provider: view.provider, status: view.status, syncedThrough: view.syncedThrough }]
          : [],
      );
    },
  };
}

/**
 * The brand's research program as onboarding sees it (ADR 0047): its stage and approved dossier
 * version, through the web module's program service. A failed read counts as no research yet.
 */
export function createResearchFacts(
  programs: Pick<ResearchProgramService, 'getProgram'>,
): ResearchFactsSource {
  return {
    async research(ref) {
      const view = await programs.getProgram(ref);
      const program = view.ok ? view.value.program : null;
      return {
        stage: program?.stage ?? null,
        approvedDossierVersion: program?.approvedDossierVersion ?? null,
      };
    },
  };
}

export function toRequirementDto(requirement: RequirementReadiness): ReadinessRequirementDto {
  return {
    key: requirement.key,
    engine: requirement.engine,
    label: requirement.label,
    howToObtain: requirement.howToObtain,
    level: requirement.level,
    source: requirement.source,
    status: requirement.status,
    owner: requirement.owner,
    ...(requirement.note !== null && { note: requirement.note }),
    ...(requirement.evidenceUrl !== null && { evidenceUrl: requirement.evidenceUrl }),
    ...(requirement.updatedAt !== null && { updatedAt: requirement.updatedAt.toISOString() }),
  };
}

export function toReadinessDto(report: ReadinessReport): ReadinessDto {
  return {
    businessModel: report.businessModel,
    claimPacks: [...report.claimPacks],
    engineOrder: [...report.engineOrder],
    score: report.score,
    engines: report.engines.map((engine) => ({
      engine: engine.engine,
      label: engine.label,
      ready: engine.ready,
      score: engine.score,
      openBlockers: [...engine.openBlockers],
    })),
    requirements: report.requirements.map(toRequirementDto),
  };
}

const actorOf = (scope: TenantAccessScope) => ({ type: 'user' as const, id: scope.userId });

/** Adapts the onboarding service to the HTTP layer's port. */
export function createOnboardingAdapter(service: OnboardingService): OnboardingPort {
  const ref = (scope: TenantAccessScope, brandId: string) => ({
    tenantId: scope.tenantId,
    brandId: brandId as BrandId,
  });
  return {
    async getReadiness(scope, brandId) {
      return map(await service.getReadiness(ref(scope, brandId)), toReadinessDto);
    },
    async setRequirementStatus(scope, brandId, key, change) {
      const result = await service.setRequirementStatus({
        ...ref(scope, brandId),
        key,
        status: change.status,
        owner: change.owner,
        note: change.note,
        evidenceUrl: change.evidenceUrl,
        actor: actorOf(scope),
      });
      return map(result, toRequirementDto);
    },
  };
}
