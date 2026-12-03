import type { GrowthDataStore } from '@agency-os/analytics';
import type { ContentInsights } from '@agency-os/content';
import type { Database } from '@agency-os/db';
import type { AppError, Result, TenantId } from '@agency-os/kernel';
import type {
  BrandFacts,
  BrandRef,
  ContentFacts,
  GrowthTenantDirectory,
  OwnedData,
} from '../application/ports.js';

/**
 * Adapters from the growth loop's ports to the other modules' public APIs (ADR 0040): content's
 * insights reader, analytics' growth data store and Brand Brain's service. No other module's
 * tables are read here.
 */

export function createContentFacts(reader: ContentInsights): ContentFacts {
  return {
    publishedItems: (ref, window, limit) => reader.publishedItems(ref, window, limit),
    itemsUsingTrends: (ref, limit) => reader.itemsUsingTrends(ref, limit),
    reviewRounds: (ref, window, limit) => reader.reviewRounds(ref, window, limit),
    similarPublished: (ref, vector, limit) => reader.similarPublished(ref, vector, limit),
    embeddingCoverage: (ref) => reader.embeddingCoverage(ref),
  };
}

type LocalDateOf<T> = T extends { readonly end: infer D } ? D : never;
type AnalyticsDate = LocalDateOf<Parameters<GrowthDataStore['searchQueryWindows']>[1]>;

export function createOwnedData(store: GrowthDataStore): OwnedData {
  // The analytics LocalDate is a branded YYYY-MM-DD string; the growth domain checks dates itself.
  const date = (value: string) => value as AnalyticsDate;
  return {
    searchConsoleBrands: async (tenantId) =>
      (await store.searchConsoleBrands(tenantId)).map((brand) => ({
        brandId: brand.brandId,
        syncedThrough: brand.syncedThrough,
      })),
    searchQueryWindows: (ref, query) =>
      store.searchQueryWindows(ref, {
        end: date(query.end),
        minRecentImpressions: query.minRecentImpressions,
        ...(query.queries !== undefined && { queries: query.queries }),
        limit: query.limit,
      }),
    contentCampaignDays: (ref, range, limit) =>
      store.contentCampaignDays(ref, { from: date(range.from), to: date(range.to) }, limit),
    metaCampaignDays: (ref, range, limit) =>
      store.metaCampaignDays(ref, { from: date(range.from), to: date(range.to) }, limit),
  };
}

/** The parts of Brand Brain's service the growth loop uses. */
export interface BrandBrainReader {
  getBrand(ref: BrandRef): Promise<Result<unknown, AppError>>;
  getApprovedProfile(ref: BrandRef): Promise<
    Result<
      {
        readonly version: number;
        readonly profile: {
          readonly offers: readonly { readonly name: string }[];
          readonly audiences: readonly { readonly name: string }[];
          readonly voice: { readonly avoidTerms: readonly string[] };
          readonly guardrails: {
            readonly prohibitedClaims: readonly string[];
            readonly requiredDisclaimers: readonly string[];
          };
        };
      },
      AppError
    >
  >;
}

export function createBrandFacts(brandBrain: BrandBrainReader): BrandFacts {
  /** NOT_FOUND is an answer here; any other failure is not, so it propagates. */
  function orNull<T>(result: Result<T, AppError>): T | null {
    if (result.ok) return result.value;
    if (result.error.code === 'NOT_FOUND') return null;
    throw result.error;
  }
  return {
    async brandExists(ref) {
      return orNull(await brandBrain.getBrand(ref)) !== null;
    },
    async approvedProfile(ref) {
      const approved = orNull(await brandBrain.getApprovedProfile(ref));
      if (approved === null) return null;
      return {
        version: approved.version,
        offers: approved.profile.offers.map((offer) => offer.name),
        audiences: approved.profile.audiences.map((audience) => audience.name),
        prohibitedClaims: approved.profile.guardrails.prohibitedClaims,
        avoidTerms: approved.profile.voice.avoidTerms,
        requiredDisclaimers: approved.profile.guardrails.requiredDisclaimers,
      };
    },
  };
}

/**
 * Cross-tenant lists for the scheduler (the outbox relay's role, which sees only the tenant id
 * and state or status of matching rows). Tenants with owned data come from analytics.
 */
export function createGrowthTenantDirectory(deps: {
  readonly scheduler: Database;
  readonly ownedDataTenants: (page: {
    readonly after?: TenantId;
    readonly limit: number;
  }) => Promise<readonly TenantId[]>;
}): GrowthTenantDirectory {
  return {
    withOwnedData: deps.ownedDataTenants,
    async withLiveTrends(page) {
      let query = deps.scheduler
        .selectFrom('growth.trend_signals')
        .select('tenant_id')
        .distinct()
        .where('state', '<>', 'faded')
        .orderBy('tenant_id')
        .limit(page.limit);
      if (page.after !== undefined) query = query.where('tenant_id', '>', page.after);
      return (await query.execute()).map((row) => row.tenant_id as TenantId);
    },
    async withApprovedLessons(page) {
      let query = deps.scheduler
        .selectFrom('growth.lessons')
        .select('tenant_id')
        .distinct()
        .where('status', '=', 'approved')
        .orderBy('tenant_id')
        .limit(page.limit);
      if (page.after !== undefined) query = query.where('tenant_id', '>', page.after);
      return (await query.execute()).map((row) => row.tenant_id as TenantId);
    },
  };
}
