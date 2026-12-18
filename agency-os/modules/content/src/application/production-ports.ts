import type { TenantId } from '@agency-os/kernel';
import type { BrandId, ContentItemId } from '../domain/content-item.js';
import type { ContentIdea, CustomerGroups, IdeaBatch, IdeaId } from '../domain/ideas.js';
import type { PieceLook } from '../domain/production-plan.js';
import type { ProductionJob, ProductionJobId, ProductionKind } from '../domain/production.js';

/** Production orders of the transaction's tenant (RLS, ADR 0058). */
export interface ProductionJobStore {
  insert(job: ProductionJob): Promise<void>;
  update(job: ProductionJob): Promise<void>;
  /** The item's queued or working job, locked for the rest of the transaction. */
  openForUpdate(itemId: ContentItemId): Promise<ProductionJob | undefined>;
  /**
   * The brand's queued or working order for ideas, locked. Asking for one also keeps others from
   * asking until the transaction ends, so two people never start the same research.
   */
  openIdeasForUpdate(brandId: BrandId): Promise<ProductionJob | undefined>;
  /** The brand's newest order for ideas, whatever became of it. */
  latestIdeas(brandId: BrandId): Promise<ProductionJob | undefined>;
  findForUpdate(brandId: BrandId, jobId: ProductionJobId): Promise<ProductionJob | undefined>;
  /** The item's newest job, whatever became of it. */
  latest(brandId: BrandId, itemId: ContentItemId): Promise<ProductionJob | undefined>;
  /**
   * The oldest job of the workspace that is free at `now`, locked. Jobs another worker is taking
   * at this moment are skipped, never waited for.
   */
  /** The oldest job a worker may take now, of one of `kinds` when given. */
  nextFreeForUpdate(
    now: Date,
    kinds?: readonly ProductionKind[],
  ): Promise<ProductionJob | undefined>;
  /**
   * The newest job of each item of the brand, and its newest order for ideas, when they still
   * matter: waiting, being worked on, or blocked. Oldest order first, at most `limit`.
   */
  current(brandId: BrandId, limit: number): Promise<ProductionJob[]>;
  /** How the brand's newest planned pieces look, newest first; one look per piece. */
  looks(brandId: BrandId, limit: number, except?: ContentItemId): Promise<PieceLook[]>;
}

/** Ideas of the transaction's tenant (RLS, ADR 0058). */
export interface IdeaStore {
  insert(batch: IdeaBatch): Promise<void>;
  /** The brand's newest round, its ideas in order. */
  latest(brandId: BrandId): Promise<IdeaBatch | undefined>;
  /** Those of the ideas the brand has, locked, in order. */
  findForUpdate(brandId: BrandId, ids: readonly IdeaId[]): Promise<ContentIdea[]>;
  markOrdered(idea: IdeaId, itemId: ContentItemId, at: Date): Promise<void>;
}

/** Who the brand sells to, as a person confirmed it (insight and Brand Brain, composition root). */
export interface CustomerSource {
  customers(ref: {
    readonly tenantId: TenantId;
    readonly brandId: BrandId;
  }): Promise<CustomerGroups>;
}
