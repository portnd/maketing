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
const problemSchema = z.object({ code: z.string(), title: z.string().optional() }).loose();

export type Workspaces = z.output<typeof meSchema>['memberships'];
export type Brands = z.output<typeof brandsSchema>['items'];
export type DataConnections = z.output<typeof connectionsSchema>['items'];
export type MarketingDays = z.output<typeof marketingDailySchema>['items'];
export type PageTwoReport = z.output<typeof pageTwoSchema>;

/** A failed API call, described without echoing the response body. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(`The Agency OS API answered ${String(status)} (${code})`);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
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
  seoPageTwo(
    token: string,
    tenantId: string,
    brandId: string,
    days: number,
  ): Promise<PageTwoReport>;
}

/** Brands per request; a workspace with more brands than this is not expected in phase 1. */
const BRAND_PAGE = 100;
const TIMEOUT_MS = 15_000;

export function createAgencyApi(deps: {
  readonly baseUrl: URL;
  readonly fetch?: typeof fetch;
}): AgencyApi {
  const doFetch = deps.fetch ?? fetch;

  async function get<S extends z.ZodType>(
    token: string,
    path: string,
    query: Record<string, string>,
    schema: S,
  ): Promise<z.output<S>> {
    const url = new URL(path, deps.baseUrl);
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
    const response = await doFetch(url, {
      headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body: unknown = await response.json().catch(() => undefined);
    if (!response.ok) {
      const problem = problemSchema.safeParse(body);
      throw new ApiError(response.status, problem.success ? problem.data.code : 'UNKNOWN');
    }
    const parsed = schema.safeParse(body);
    if (!parsed.success) throw new ApiError(response.status, 'UNEXPECTED_RESPONSE');
    return parsed.data;
  }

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
    async seoPageTwo(token, tenantId, brandId, days) {
      return get(
        token,
        `${brandPath(tenantId, brandId)}/reports/seo-page-two`,
        { days: String(days), limit: '100' },
        pageTwoSchema,
      );
    },
  };
}
