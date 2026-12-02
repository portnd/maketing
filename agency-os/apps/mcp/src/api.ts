import { brandProfileSchema, type BrandProfile } from '@agency-os/brand-brain/contract';
import { z } from 'zod';

/**
 * The Agency OS API, called with the MCP caller's own bearer token (ADR 0029 §1): the API does
 * all authorization, tenant isolation, audit and rate limiting. Responses are validated, so a
 * contract change fails loudly here instead of reaching a model half-understood.
 */

const uuid = z.uuid();
const isoDate = z.iso.date();

const meSchema = z.object({
  memberships: z.array(z.object({ tenantId: uuid, tenantName: z.string(), role: z.string() })),
});
const brandsSchema = z.object({
  items: z.array(z.object({ id: uuid, name: z.string() })),
  nextCursor: z.string().optional(),
});
const connectionsSchema = z.object({
  items: z.array(
    z.object({
      id: uuid,
      provider: z.string(),
      externalAccount: z.string(),
      status: z.string(),
      historyStart: isoDate,
      syncedThrough: isoDate.optional(),
      lastSyncedAt: z.string().optional(),
      lastError: z.string().optional(),
    }),
  ),
});
const marketingDailySchema = z.object({
  items: z.array(
    z.object({
      date: isoDate,
      searchClicks: z.number(),
      searchImpressions: z.number(),
      sessions: z.number(),
      engagedSessions: z.number(),
      keyEvents: z.number(),
      revenueMinor: z.number(),
      currency: z.string().optional(),
    }),
  ),
});
const count = z.int().nonnegative();
const metaAdsDailySchema = z.object({
  items: z.array(
    z.object({
      date: isoDate,
      adAccount: z.string(),
      campaignId: z.string(),
      campaignName: z.string(),
      impressions: count,
      clicks: count,
      spendMinor: count,
      currency: z.string().regex(/^[A-Z]{3}$/),
      leads: count,
      purchases: count,
      purchaseValueMinor: count,
    }),
  ),
});
const pageTwoSchema = z.object({
  window: z.object({ start: isoDate, end: isoDate }).optional(),
  targetPosition: z.number(),
  items: z.array(
    z.object({
      query: z.string(),
      page: z.string(),
      clicks: z.number(),
      impressions: z.number(),
      ctr: z.number(),
      position: z.number(),
      potentialClicks: z.number(),
    }),
  ),
});
const documentsSchema = z.object({
  items: z.array(
    z.object({
      id: uuid,
      kind: z.string(),
      title: z.string(),
      sourceUri: z.string().optional(),
      charCount: z.number(),
      chunkCount: z.number(),
      status: z.string(),
      createdAt: z.string(),
    }),
  ),
  nextCursor: z.string().optional(),
});
const documentTextSchema = z.object({
  documentId: uuid,
  kind: z.string(),
  title: z.string(),
  sourceUri: z.string().optional(),
  totalChunks: z.number(),
  chunks: z.array(z.object({ ordinal: z.number(), content: z.string() })),
  nextChunk: z.number().optional(),
});
const searchSchema = z.object({
  hits: z.array(
    z.object({
      documentId: uuid,
      documentTitle: z.string(),
      documentKind: z.string(),
      content: z.string(),
      score: z.number(),
    }),
  ),
});
const author = z.object({ type: z.string(), id: z.string() });
const profileSummary = z.object({
  version: z.number(),
  status: z.string(),
  createdBy: author,
  approval: z.object({ by: z.string(), at: z.string() }).optional(),
  createdAt: z.string(),
});
const profilesSchema = z.object({ items: z.array(profileSummary) });
const profileSchema = profileSummary.extend({ profile: brandProfileSchema });
const problemSchema = z
  .object({
    code: z.string(),
    title: z.string().optional(),
    issues: z.array(z.object({ path: z.string() }).loose()).optional(),
  })
  .loose();

export type Workspaces = z.output<typeof meSchema>['memberships'];
export type Brands = z.output<typeof brandsSchema>['items'];
export type DataConnections = z.output<typeof connectionsSchema>['items'];
export type MarketingDays = z.output<typeof marketingDailySchema>['items'];
export type MetaAdsCampaignDays = z.output<typeof metaAdsDailySchema>['items'];
export type PageTwoReport = z.output<typeof pageTwoSchema>;
export type BrandDocuments = z.output<typeof documentsSchema>['items'];
export type DocumentText = z.output<typeof documentTextSchema>;
export type SearchHits = z.output<typeof searchSchema>['hits'];
export type ProfileSummaries = z.output<typeof profilesSchema>['items'];
export type ProfileVersion = z.output<typeof profileSchema>;

/** A failed API call, described without echoing the response body. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  /** Field paths the API rejected (never the submitted values), at most ten. */
  readonly paths: readonly string[];

  constructor(status: number, code: string, paths: readonly string[] = []) {
    super(`The Agency OS API answered ${String(status)} (${code})`);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.paths = paths;
  }
}

export interface AgencyApi {
  workspaces(token: string): Promise<Workspaces>;
  brands(token: string, tenantId: string): Promise<Brands>;
  dataConnections(token: string, tenantId: string, brandId: string): Promise<DataConnections>;
  marketingDaily(
    token: string,
    tenantId: string,
    brandId: string,
    range: { readonly from: string; readonly to: string },
  ): Promise<MarketingDays>;
  metaAdsDaily(
    token: string,
    tenantId: string,
    brandId: string,
    range: { readonly from: string; readonly to: string },
  ): Promise<MetaAdsCampaignDays>;
  seoPageTwo(
    token: string,
    tenantId: string,
    brandId: string,
    days: number,
  ): Promise<PageTwoReport>;
  brandDocuments(token: string, tenantId: string, brandId: string): Promise<BrandDocuments>;
  documentText(
    token: string,
    tenantId: string,
    brandId: string,
    documentId: string,
    range: { readonly fromChunk: number; readonly maxChunks: number },
  ): Promise<DocumentText>;
  searchBrand(
    token: string,
    tenantId: string,
    brandId: string,
    query: { readonly text: string; readonly limit: number },
  ): Promise<SearchHits>;
  brandProfiles(token: string, tenantId: string, brandId: string): Promise<ProfileSummaries>;
  /** The approved profile, or one version when `version` is given. */
  brandProfile(
    token: string,
    tenantId: string,
    brandId: string,
    version?: number,
  ): Promise<ProfileVersion>;
  saveProfileDraft(
    token: string,
    tenantId: string,
    brandId: string,
    profile: BrandProfile,
  ): Promise<ProfileVersion>;
}

/** Brands per request; a workspace with more brands than this is not expected in phase 1. */
const BRAND_PAGE = 100;
/** Documents listed at once (the API's page maximum). */
const DOCUMENT_PAGE = 100;
const TIMEOUT_MS = 15_000;

export function createAgencyApi(deps: {
  readonly baseUrl: URL;
  readonly fetch?: typeof fetch;
}): AgencyApi {
  const doFetch = deps.fetch ?? fetch;

  async function call<S extends z.ZodType>(
    token: string,
    request: {
      readonly method: 'GET' | 'POST';
      readonly path: string;
      readonly query?: Record<string, string>;
      readonly body?: unknown;
    },
    schema: S,
  ): Promise<z.output<S>> {
    const url = new URL(request.path, deps.baseUrl);
    for (const [key, value] of Object.entries(request.query ?? {})) {
      url.searchParams.set(key, value);
    }
    const headers: Record<string, string> = {
      authorization: `Bearer ${token}`,
      accept: 'application/json',
    };
    if (request.body !== undefined) headers['content-type'] = 'application/json';
    const response = await doFetch(url, {
      method: request.method,
      headers,
      ...(request.body !== undefined && { body: JSON.stringify(request.body) }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body: unknown = await response.json().catch(() => undefined);
    if (!response.ok) {
      const problem = problemSchema.safeParse(body);
      if (!problem.success) throw new ApiError(response.status, 'UNKNOWN');
      const paths = (problem.data.issues ?? []).slice(0, 10).map((issue) => issue.path);
      throw new ApiError(response.status, problem.data.code, paths);
    }
    const parsed = schema.safeParse(body);
    if (!parsed.success) throw new ApiError(response.status, 'UNEXPECTED_RESPONSE');
    return parsed.data;
  }

  const get = <S extends z.ZodType>(
    token: string,
    path: string,
    query: Record<string, string>,
    schema: S,
  ) => call(token, { method: 'GET', path, query }, schema);

  const id = (value: string) => encodeURIComponent(uuid.parse(value));
  const brandPath = (tenantId: string, brandId: string) =>
    `/v1/tenants/${id(tenantId)}/brands/${id(brandId)}`;

  return {
    async workspaces(token) {
      return (await get(token, '/v1/me', {}, meSchema)).memberships;
    },
    async brands(token, tenantId) {
      const page = await get(
        token,
        `/v1/tenants/${id(tenantId)}/brands`,
        { limit: String(BRAND_PAGE) },
        brandsSchema,
      );
      return page.items;
    },
    async dataConnections(token, tenantId, brandId) {
      return (
        await get(token, `${brandPath(tenantId, brandId)}/connections`, {}, connectionsSchema)
      ).items;
    },
    async marketingDaily(token, tenantId, brandId, range) {
      return (
        await get(
          token,
          `${brandPath(tenantId, brandId)}/reports/marketing-daily`,
          { from: range.from, to: range.to },
          marketingDailySchema,
        )
      ).items;
    },
    async metaAdsDaily(token, tenantId, brandId, range) {
      return (
        await get(
          token,
          `${brandPath(tenantId, brandId)}/reports/meta-ads-daily`,
          { from: range.from, to: range.to },
          metaAdsDailySchema,
        )
      ).items;
    },
    async seoPageTwo(token, tenantId, brandId, days) {
      return get(
        token,
        `${brandPath(tenantId, brandId)}/reports/seo-page-two`,
        { days: String(days), limit: '100' },
        pageTwoSchema,
      );
    },
    async brandDocuments(token, tenantId, brandId) {
      return (
        await get(
          token,
          `${brandPath(tenantId, brandId)}/documents`,
          { limit: String(DOCUMENT_PAGE) },
          documentsSchema,
        )
      ).items;
    },
    async documentText(token, tenantId, brandId, documentId, range) {
      return get(
        token,
        `${brandPath(tenantId, brandId)}/documents/${id(documentId)}/text`,
        { fromChunk: String(range.fromChunk), maxChunks: String(range.maxChunks) },
        documentTextSchema,
      );
    },
    async searchBrand(token, tenantId, brandId, query) {
      return (
        await call(
          token,
          {
            method: 'POST',
            path: `${brandPath(tenantId, brandId)}/search`,
            body: { query: query.text, limit: query.limit },
          },
          searchSchema,
        )
      ).hits;
    },
    async brandProfiles(token, tenantId, brandId) {
      return (await get(token, `${brandPath(tenantId, brandId)}/profiles`, {}, profilesSchema))
        .items;
    },
    async brandProfile(token, tenantId, brandId, version) {
      const which = version === undefined ? 'approved' : String(z.int().min(1).parse(version));
      return get(token, `${brandPath(tenantId, brandId)}/profiles/${which}`, {}, profileSchema);
    },
    async saveProfileDraft(token, tenantId, brandId, profile) {
      return call(
        token,
        {
          method: 'POST',
          path: `${brandPath(tenantId, brandId)}/profiles`,
          body: { profile },
        },
        profileSchema,
      );
    },
  };
}
