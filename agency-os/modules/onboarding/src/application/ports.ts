import type { AppError, Result, TenantId } from '@agency-os/kernel';
import type {
  BrandFacts,
  ConnectionFact,
  LocalSearchFact,
  RecordedStatus,
  ResearchFact,
} from '../domain/readiness.js';
import type { BrandId } from '../domain/registry.js';
import type { StatusChange } from '../domain/status-change.js';

export interface Actor {
  readonly type: 'user' | 'agent' | 'system';
  readonly id: string;
}

export interface BrandRef {
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
}

/**
 * Recorded statuses of manual requirements, in the tenant's scope (RLS).
 * - `record`: inserts or replaces the brand's row for the key and audits
 *   `onboarding.requirement_status_changed` in the same transaction; `NOT_FOUND` for a brand
 *   the tenant does not have
 */
export interface RequirementStatusStore {
  list(ref: BrandRef): Promise<readonly RecordedStatus[]>;
  record(
    ref: BrandRef,
    change: StatusChange & { readonly actor: Actor },
  ): Promise<Result<RecordedStatus, AppError>>;
}

/**
 * What Brand Brain knows about the brand (documents per kind, the approved profile), through
 * its public API. `NOT_FOUND` when the tenant has no such brand.
 */
export interface BrandFactsSource {
  brandFacts(ref: BrandRef): Promise<Result<BrandFacts, AppError>>;
}

/** The brand's data connections and how far they synced, through the analytics module. */
export interface ConnectionFactsSource {
  connections(ref: BrandRef): Promise<readonly ConnectionFact[]>;
}

/**
 * Where the brand's research program stands (the web module's public service, ADR 0047); a brand
 * with no program yet has a null stage.
 */
export interface ResearchFactsSource {
  research(ref: BrandRef): Promise<ResearchFact>;
}

/** The brand's Google Business Profile listings, through the Local Search engine (ADR 0050). */
export interface LocalSearchFactsSource {
  localSearch(ref: BrandRef): Promise<LocalSearchFact>;
}
