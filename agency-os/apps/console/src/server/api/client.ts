import createClient from 'openapi-fetch';
import { ApiProblem } from './problem';
import type { paths } from './schema';

type Json<P extends keyof paths, M extends keyof paths[P], S extends number> = paths[P][M] extends {
  responses: Record<S, { content: { 'application/json': infer T } }>;
}
  ? T
  : never;

export type Me = Json<'/v1/me', 'get', 200>;
export type Membership = Me['memberships'][number];
export type Brand = Json<'/v1/tenants/{tenantId}/brands/{brandId}', 'get', 200>;
export type BrandDocument = Json<
  '/v1/tenants/{tenantId}/brands/{brandId}/documents',
  'get',
  200
>['items'][number];
export type DocumentKind = BrandDocument['kind'];
export type SearchHit = Json<
  '/v1/tenants/{tenantId}/brands/{brandId}/search',
  'post',
  200
>['hits'][number];
export type ProfileSummary = Json<
  '/v1/tenants/{tenantId}/brands/{brandId}/profiles',
  'get',
  200
>['items'][number];
export type ProfileVersion = Json<
  '/v1/tenants/{tenantId}/brands/{brandId}/profiles/{version}',
  'get',
  200
>;
export type ProfileExtraction = Json<
  '/v1/tenants/{tenantId}/brands/{brandId}/profile-extractions/{extractionId}',
  'get',
  200
>;
export type Approval = Json<'/v1/tenants/{tenantId}/approvals', 'get', 200>['items'][number];
export type PageTwoReport = Json<
  '/v1/tenants/{tenantId}/brands/{brandId}/reports/seo-page-two',
  'get',
  200
>;
export type PageTwoKeyword = PageTwoReport['items'][number];
export type DataConnection = Json<
  '/v1/tenants/{tenantId}/brands/{brandId}/connections',
  'get',
  200
>['items'][number];
export type Readiness = Json<
  '/v1/tenants/{tenantId}/brands/{brandId}/onboarding/readiness',
  'get',
  200
>;
export type ReadinessEngine = Readiness['engines'][number];
export type ReadinessRequirement = Readiness['requirements'][number];
export type RequirementStatus = ReadinessRequirement['status'];
export type RequirementOwner = ReadinessRequirement['owner'];
export interface RequirementStatusChange {
  readonly status: RequirementStatus;
  readonly owner: RequirementOwner;
  readonly note?: string;
  readonly evidenceUrl?: string;
}
export type WeeklySummary = Json<
  '/v1/tenants/{tenantId}/brands/{brandId}/reports/weekly',
  'get',
  200
>;
export type MetricSummary = WeeklySummary['metrics'][number];
export type Metric = MetricSummary['metric'];
export type ChannelMover = WeeklySummary['channels'][number];
export type CampaignMover = WeeklySummary['campaigns'][number];
export type SourceFreshness = WeeklySummary['freshness'][number];
export type WeekPair = ChannelMover['sessions'];
export type Anomaly = Json<
  '/v1/tenants/{tenantId}/brands/{brandId}/anomalies',
  'get',
  200
>['items'][number];
export type AnomalyStatus = Anomaly['status'];
export type ErasureReason = NonNullable<
  paths['/v1/tenants/{tenantId}/brands/{brandId}/documents/{documentId}']['delete']['parameters']['query']
>['reason'];

export interface NewDocument {
  readonly kind: DocumentKind;
  readonly title: string;
  readonly text: string;
  readonly sourceUri?: string;
}

/** Lists show the first page only; the API caps a page at 100 items. */
const PAGE_SIZE = 100;

interface Outcome<T> {
  readonly data?: T;
  readonly error?: unknown;
  readonly response: Response;
}

function unwrap<T>(outcome: Outcome<T>): T {
  if (outcome.response.ok && outcome.data !== undefined) return outcome.data;
  throw ApiProblem.from(outcome.response, outcome.error);
}

function expectNoContent(outcome: Outcome<unknown>): void {
  if (!outcome.response.ok) throw ApiProblem.from(outcome.response, outcome.error);
}

export interface ApiClientOptions {
  readonly baseUrl: URL;
  readonly accessToken: string;
  /** Test seam. */
  readonly fetch?: (request: Request) => Promise<Response>;
}

/** What the console uses from the API. Plain functions: safe to pass around unbound. */
export interface ApiClient {
  readonly me: () => Promise<Me>;
  readonly listBrands: (tenantId: string) => Promise<readonly Brand[]>;
  readonly getBrand: (tenantId: string, brandId: string) => Promise<Brand>;
  readonly createBrand: (tenantId: string, name: string) => Promise<Brand>;
  readonly listDocuments: (tenantId: string, brandId: string) => Promise<readonly BrandDocument[]>;
  readonly addDocument: (
    tenantId: string,
    brandId: string,
    document: NewDocument,
  ) => Promise<BrandDocument>;
  readonly eraseDocument: (
    tenantId: string,
    brandId: string,
    documentId: string,
    reason: ErasureReason,
  ) => Promise<void>;
  readonly search: (
    tenantId: string,
    brandId: string,
    query: string,
  ) => Promise<readonly SearchHit[]>;
  readonly listProfiles: (tenantId: string, brandId: string) => Promise<readonly ProfileSummary[]>;
  readonly getProfile: (
    tenantId: string,
    brandId: string,
    version: number,
  ) => Promise<ProfileVersion>;
  readonly approveProfile: (tenantId: string, brandId: string, version: number) => Promise<void>;
  readonly requestProfileExtraction: (
    tenantId: string,
    brandId: string,
  ) => Promise<ProfileExtraction>;
  readonly getProfileExtraction: (
    tenantId: string,
    brandId: string,
    extractionId: string,
  ) => Promise<ProfileExtraction>;
  readonly listApprovals: (tenantId: string) => Promise<readonly Approval[]>;
  readonly decideApproval: (
    tenantId: string,
    approvalId: string,
    decision: 'approve' | 'reject',
    note: string | undefined,
  ) => Promise<Approval>;
  readonly listConnections: (
    tenantId: string,
    brandId: string,
  ) => Promise<readonly DataConnection[]>;
  readonly addConnection: (
    tenantId: string,
    brandId: string,
    provider: 'search_console' | 'ga4' | 'meta_ads',
    externalAccount: string,
    /** Meta's System User token; the API seals it into the vault and never returns it. */
    accessToken?: string,
  ) => Promise<DataConnection>;
  readonly setConnectionStatus: (
    tenantId: string,
    brandId: string,
    connectionId: string,
    status: 'active' | 'paused',
  ) => Promise<DataConnection>;
  /** The brand's Data Readiness report (ADR 0031). */
  readonly getReadiness: (tenantId: string, brandId: string) => Promise<Readiness>;
  /** Records the status of a manual data requirement; replaces what was recorded. */
  readonly setRequirementStatus: (
    tenantId: string,
    brandId: string,
    key: string,
    change: RequirementStatusChange,
  ) => Promise<ReadinessRequirement>;
  /** Search terms on Google page two over the last `days` synced days (7–90). */
  readonly pageTwoKeywords: (
    tenantId: string,
    brandId: string,
    days: number,
  ) => Promise<PageTwoReport>;
  /** The week starting on `weekStart` (a Monday); without it, the last week that has ended. */
  readonly weeklySummary: (
    tenantId: string,
    brandId: string,
    weekStart: string | undefined,
  ) => Promise<WeeklySummary>;
  /** The newest anomalies, open ones only or all. */
  readonly listAnomalies: (
    tenantId: string,
    brandId: string,
    status: AnomalyStatus | undefined,
  ) => Promise<readonly Anomaly[]>;
  readonly acknowledgeAnomaly: (
    tenantId: string,
    brandId: string,
    anomalyId: string,
  ) => Promise<Anomaly>;
}

/**
 * The API as the console uses it, called on the server with the user's access token. The API
 * authorizes every call; this client only shapes requests and turns failures into
 * {@link ApiProblem}s.
 */
export function createApiClient(options: ApiClientOptions): ApiClient {
  const client = createClient<paths>({
    baseUrl: options.baseUrl.href.replace(/\/$/, ''),
    headers: { Authorization: `Bearer ${options.accessToken}` },
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    // Every page shows live data; never serve another user's cached response.
    cache: 'no-store',
  });

  const brandPath = (
    tenantId: string,
    brandId: string,
  ): { path: { tenantId: string; brandId: string } } => ({
    path: { tenantId, brandId },
  });

  return {
    async me(): Promise<Me> {
      return unwrap(await client.GET('/v1/me'));
    },

    async listBrands(tenantId: string): Promise<readonly Brand[]> {
      const page = unwrap(
        await client.GET('/v1/tenants/{tenantId}/brands', {
          params: { path: { tenantId }, query: { limit: PAGE_SIZE } },
        }),
      );
      return page.items;
    },

    async getBrand(tenantId: string, brandId: string): Promise<Brand> {
      return unwrap(
        await client.GET('/v1/tenants/{tenantId}/brands/{brandId}', {
          params: brandPath(tenantId, brandId),
        }),
      );
    },

    async createBrand(tenantId: string, name: string): Promise<Brand> {
      return unwrap(
        await client.POST('/v1/tenants/{tenantId}/brands', {
          params: { path: { tenantId } },
          body: { name },
        }),
      );
    },

    async listDocuments(tenantId: string, brandId: string): Promise<readonly BrandDocument[]> {
      const page = unwrap(
        await client.GET('/v1/tenants/{tenantId}/brands/{brandId}/documents', {
          params: { path: { tenantId, brandId }, query: { limit: PAGE_SIZE } },
        }),
      );
      return page.items;
    },

    async addDocument(
      tenantId: string,
      brandId: string,
      document: NewDocument,
    ): Promise<BrandDocument> {
      return unwrap(
        await client.POST('/v1/tenants/{tenantId}/brands/{brandId}/documents', {
          params: brandPath(tenantId, brandId),
          body: {
            kind: document.kind,
            title: document.title,
            text: document.text,
            ...(document.sourceUri === undefined ? {} : { sourceUri: document.sourceUri }),
          },
        }),
      );
    },

    async eraseDocument(
      tenantId: string,
      brandId: string,
      documentId: string,
      reason: ErasureReason,
    ): Promise<void> {
      expectNoContent(
        await client.DELETE('/v1/tenants/{tenantId}/brands/{brandId}/documents/{documentId}', {
          params: { path: { tenantId, brandId, documentId }, query: { reason } },
        }),
      );
    },

    async search(tenantId: string, brandId: string, query: string): Promise<readonly SearchHit[]> {
      const result = unwrap(
        await client.POST('/v1/tenants/{tenantId}/brands/{brandId}/search', {
          params: brandPath(tenantId, brandId),
          body: { query, limit: 8 },
        }),
      );
      return result.hits;
    },

    async listProfiles(tenantId: string, brandId: string): Promise<readonly ProfileSummary[]> {
      const page = unwrap(
        await client.GET('/v1/tenants/{tenantId}/brands/{brandId}/profiles', {
          params: brandPath(tenantId, brandId),
        }),
      );
      return page.items;
    },

    async getProfile(tenantId: string, brandId: string, version: number): Promise<ProfileVersion> {
      return unwrap(
        await client.GET('/v1/tenants/{tenantId}/brands/{brandId}/profiles/{version}', {
          params: { path: { tenantId, brandId, version } },
        }),
      );
    },

    async approveProfile(tenantId: string, brandId: string, version: number): Promise<void> {
      expectNoContent(
        await client.POST('/v1/tenants/{tenantId}/brands/{brandId}/profiles/{version}/approval', {
          params: { path: { tenantId, brandId, version } },
        }),
      );
    },

    async requestProfileExtraction(tenantId: string, brandId: string): Promise<ProfileExtraction> {
      return unwrap(
        await client.POST('/v1/tenants/{tenantId}/brands/{brandId}/profile-extractions', {
          params: brandPath(tenantId, brandId),
        }),
      );
    },

    async getProfileExtraction(
      tenantId: string,
      brandId: string,
      extractionId: string,
    ): Promise<ProfileExtraction> {
      return unwrap(
        await client.GET(
          '/v1/tenants/{tenantId}/brands/{brandId}/profile-extractions/{extractionId}',
          { params: { path: { tenantId, brandId, extractionId } } },
        ),
      );
    },

    async listApprovals(tenantId: string): Promise<readonly Approval[]> {
      const page = unwrap(
        await client.GET('/v1/tenants/{tenantId}/approvals', {
          params: { path: { tenantId }, query: { limit: PAGE_SIZE } },
        }),
      );
      return page.items;
    },

    async decideApproval(
      tenantId: string,
      approvalId: string,
      decision: 'approve' | 'reject',
      note: string | undefined,
    ): Promise<Approval> {
      return unwrap(
        await client.POST('/v1/tenants/{tenantId}/approvals/{approvalId}/decision', {
          params: { path: { tenantId, approvalId } },
          body: { decision, ...(note === undefined ? {} : { note }) },
        }),
      );
    },

    async listConnections(tenantId, brandId) {
      const result = unwrap(
        await client.GET('/v1/tenants/{tenantId}/brands/{brandId}/connections', {
          params: brandPath(tenantId, brandId),
        }),
      );
      return result.items;
    },

    async addConnection(tenantId, brandId, provider, externalAccount, accessToken) {
      return unwrap(
        await client.POST('/v1/tenants/{tenantId}/brands/{brandId}/connections', {
          params: brandPath(tenantId, brandId),
          body: { provider, externalAccount, ...(accessToken !== undefined && { accessToken }) },
        }),
      );
    },

    async setConnectionStatus(tenantId, brandId, connectionId, status) {
      return unwrap(
        await client.POST(
          '/v1/tenants/{tenantId}/brands/{brandId}/connections/{connectionId}/status',
          { params: { path: { tenantId, brandId, connectionId } }, body: { status } },
        ),
      );
    },

    async getReadiness(tenantId, brandId) {
      return unwrap(
        await client.GET('/v1/tenants/{tenantId}/brands/{brandId}/onboarding/readiness', {
          params: brandPath(tenantId, brandId),
        }),
      );
    },

    async setRequirementStatus(tenantId, brandId, key, change) {
      return unwrap(
        await client.PUT('/v1/tenants/{tenantId}/brands/{brandId}/onboarding/requirements/{key}', {
          params: { path: { tenantId, brandId, key } },
          body: {
            status: change.status,
            owner: change.owner,
            ...(change.note === undefined ? {} : { note: change.note }),
            ...(change.evidenceUrl === undefined ? {} : { evidenceUrl: change.evidenceUrl }),
          },
        }),
      );
    },

    async pageTwoKeywords(tenantId, brandId, days) {
      return unwrap(
        await client.GET('/v1/tenants/{tenantId}/brands/{brandId}/reports/seo-page-two', {
          params: { path: { tenantId, brandId }, query: { days, limit: 500 } },
        }),
      );
    },

    async weeklySummary(tenantId, brandId, weekStart) {
      return unwrap(
        await client.GET('/v1/tenants/{tenantId}/brands/{brandId}/reports/weekly', {
          params: {
            path: { tenantId, brandId },
            query: weekStart === undefined ? {} : { weekStart },
          },
        }),
      );
    },

    async listAnomalies(tenantId, brandId, status) {
      const page = unwrap(
        await client.GET('/v1/tenants/{tenantId}/brands/{brandId}/anomalies', {
          params: {
            path: { tenantId, brandId },
            query: { limit: PAGE_SIZE, ...(status === undefined ? {} : { status }) },
          },
        }),
      );
      return page.items;
    },

    async acknowledgeAnomaly(tenantId, brandId, anomalyId) {
      return unwrap(
        await client.POST(
          '/v1/tenants/{tenantId}/brands/{brandId}/anomalies/{anomalyId}/acknowledge',
          { params: { path: { tenantId, brandId, anomalyId } } },
        ),
      );
    },
  };
}
