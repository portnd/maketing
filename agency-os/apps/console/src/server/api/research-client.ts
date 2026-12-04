import type { Client } from 'openapi-fetch';
import { ApiProblem } from './problem';
import type { paths } from './schema';

/** The brand research API (ADR 0046) as the console uses it: one program per brand. */

type Json<P extends keyof paths, M extends keyof paths[P], S extends number> = paths[P][M] extends {
  responses: Record<S, { content: { 'application/json': infer T } }>;
}
  ? T
  : never;

const R = '/v1/tenants/{tenantId}/brands/{brandId}/research' as const;

export type ResearchProgramView = Json<typeof R, 'get', 200>;
export type ResearchProgram = NonNullable<ResearchProgramView['program']>;
export type ResearchScope = NonNullable<ResearchProgramView['scope']>;
export type ProgramStage = ResearchProgram['stage'];
export type ProgressItem = ResearchProgramView['progress'][number];
export type Collector = ResearchProgramView['collectors'][number];
export type Dossier = Json<`${typeof R}/dossier`, 'get', 200>;
export type DossierCheck = Dossier['checks'][number];
export type KeywordUniverse = Json<`${typeof R}/keywords`, 'get', 200>;
export type Keyword = KeywordUniverse['keywords'][number];
export type CompetitorBoard = Json<`${typeof R}/competitors`, 'get', 200>;
export type GapRow = CompetitorBoard['rows'][number];
export type Opportunity = Json<`${typeof R}/opportunities`, 'get', 200>['items'][number];
export type GeoBoard = Json<`${typeof R}/geo`, 'get', 200>;
export type GeoSummary = GeoBoard['summary'];
export type PerformanceBoard = Json<`${typeof R}/performance`, 'get', 200>;
export type PerformanceRun = PerformanceBoard['runs'][number];
export type ScopeInput = NonNullable<
  paths[`${typeof R}/scope`]['put']['requestBody']
>['content']['application/json'];
export type ProgramReopenReason = NonNullable<
  paths[`${typeof R}/reopen`]['post']['requestBody']
>['content']['application/json']['reason'];

/** Rows the keyword table shows at most (the API's cap is 2,000). */
const KEYWORD_PAGE = 2_000;

interface Outcome<T> {
  readonly data?: T;
  readonly error?: unknown;
  readonly response: Response;
}

function unwrap<T>(outcome: Outcome<T>): T {
  if (outcome.response.ok && outcome.data !== undefined) return outcome.data;
  throw ApiProblem.from(outcome.response, outcome.error);
}

export interface ResearchClient {
  /** The brand's research program; `program` is null until the first research write. */
  readonly getProgram: (tenantId: string, brandId: string) => Promise<ResearchProgramView>;
  readonly saveScope: (
    tenantId: string,
    brandId: string,
    input: ScopeInput,
  ) => Promise<ResearchProgramView>;
  /** Waives the performance baseline with a reason, or clears the waiver (null). */
  readonly setPerformanceWaiver: (
    tenantId: string,
    brandId: string,
    reason: string | null,
  ) => Promise<ResearchProgramView>;
  readonly dossier: (tenantId: string, brandId: string) => Promise<Dossier>;
  readonly submit: (tenantId: string, brandId: string) => Promise<ResearchProgramView>;
  readonly decide: (
    tenantId: string,
    brandId: string,
    decision: 'approve' | 'reject',
    note: string | undefined,
  ) => Promise<ResearchProgramView>;
  readonly reopen: (
    tenantId: string,
    brandId: string,
    reason: ProgramReopenReason,
  ) => Promise<ResearchProgramView>;
  readonly listKeywords: (tenantId: string, brandId: string) => Promise<KeywordUniverse>;
  readonly listCompetitors: (tenantId: string, brandId: string) => Promise<CompetitorBoard>;
  readonly listOpportunities: (
    tenantId: string,
    brandId: string,
  ) => Promise<readonly Opportunity[]>;
  readonly sendToContent: (
    tenantId: string,
    brandId: string,
    opportunityId: string,
  ) => Promise<Opportunity>;
  readonly geo: (tenantId: string, brandId: string) => Promise<GeoBoard>;
  readonly captureGeoBaseline: (tenantId: string, brandId: string) => Promise<void>;
  readonly performance: (tenantId: string, brandId: string) => Promise<PerformanceBoard>;
  readonly requestPerformanceRun: (
    tenantId: string,
    brandId: string,
    strategy: 'mobile' | 'desktop',
  ) => Promise<PerformanceRun>;
}

/** Plain functions over the typed client: safe to pass around unbound. */
export function createResearchClient(client: Client<paths>): ResearchClient {
  const brand = (tenantId: string, brandId: string) => ({ path: { tenantId, brandId } });
  return {
    async getProgram(tenantId, brandId) {
      return unwrap(await client.GET(R, { params: brand(tenantId, brandId) }));
    },
    async saveScope(tenantId, brandId, input) {
      return unwrap(
        await client.PUT(`${R}/scope`, { params: brand(tenantId, brandId), body: input }),
      );
    },
    async setPerformanceWaiver(tenantId, brandId, reason) {
      return unwrap(
        await client.PUT(`${R}/performance/waiver`, {
          params: brand(tenantId, brandId),
          body: { reason },
        }),
      );
    },
    async dossier(tenantId, brandId) {
      return unwrap(await client.GET(`${R}/dossier`, { params: brand(tenantId, brandId) }));
    },
    async submit(tenantId, brandId) {
      return unwrap(await client.POST(`${R}/submit`, { params: brand(tenantId, brandId) }));
    },
    async decide(tenantId, brandId, decision, note) {
      return unwrap(
        await client.POST(`${R}/decide`, {
          params: brand(tenantId, brandId),
          body: note === undefined ? { decision } : { decision, note },
        }),
      );
    },
    async reopen(tenantId, brandId, reason) {
      return unwrap(
        await client.POST(`${R}/reopen`, { params: brand(tenantId, brandId), body: { reason } }),
      );
    },
    async listKeywords(tenantId, brandId) {
      return unwrap(
        await client.GET(`${R}/keywords`, {
          params: { ...brand(tenantId, brandId), query: { limit: KEYWORD_PAGE } },
        }),
      );
    },
    async listCompetitors(tenantId, brandId) {
      return unwrap(await client.GET(`${R}/competitors`, { params: brand(tenantId, brandId) }));
    },
    async listOpportunities(tenantId, brandId) {
      const page = unwrap(
        await client.GET(`${R}/opportunities`, { params: brand(tenantId, brandId) }),
      );
      return page.items;
    },
    async sendToContent(tenantId, brandId, opportunityId) {
      return unwrap(
        await client.POST(`${R}/opportunities/{opportunityId}/send-to-content`, {
          params: { path: { tenantId, brandId, opportunityId } },
        }),
      );
    },
    async geo(tenantId, brandId) {
      return unwrap(await client.GET(`${R}/geo`, { params: brand(tenantId, brandId) }));
    },
    async captureGeoBaseline(tenantId, brandId) {
      unwrap(await client.POST(`${R}/geo/baseline`, { params: brand(tenantId, brandId) }));
    },
    async performance(tenantId, brandId) {
      return unwrap(await client.GET(`${R}/performance`, { params: brand(tenantId, brandId) }));
    },
    async requestPerformanceRun(tenantId, brandId, strategy) {
      return unwrap(
        await client.POST(`${R}/performance/runs`, {
          params: brand(tenantId, brandId),
          body: { strategy },
        }),
      );
    },
  };
}
