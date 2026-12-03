import type { Client } from 'openapi-fetch';
import { ApiProblem } from './problem';
import type { paths } from './schema';

/** The launch API (ADR 0044) as the console uses it. */

type Json<P extends keyof paths, M extends keyof paths[P], S extends number> = paths[P][M] extends {
  responses: Record<S, { content: { 'application/json': infer T } }>;
}
  ? T
  : never;

const L = '/v1/tenants/{tenantId}/brands/{brandId}/launch' as const;

export type LaunchProjectView = Json<typeof L, 'get', 200>;
export type LaunchProject = LaunchProjectView['project'];
export type LaunchBrief = NonNullable<LaunchProjectView['brief']>;
export type LaunchStage = LaunchProject['stage'];
export type LaunchGate = NonNullable<LaunchProject['openGate']>;
export type StageChange = LaunchProjectView['history'][number];
export type ProgressItem = LaunchProjectView['progress'][number];
export type Collector = LaunchProjectView['collectors'][number];
export type Dossier = Json<`${typeof L}/dossier`, 'get', 200>;
export type DossierCheck = Dossier['checks'][number];
export type KeywordUniverse = Json<`${typeof L}/keywords`, 'get', 200>;
export type Keyword = KeywordUniverse['keywords'][number];
export type CompetitorBoard = Json<`${typeof L}/competitors`, 'get', 200>;
export type GapRow = CompetitorBoard['rows'][number];
export type Opportunity = Json<`${typeof L}/opportunities`, 'get', 200>['items'][number];
export type GeoBoard = Json<`${typeof L}/geo`, 'get', 200>;
export type GeoSummary = GeoBoard['summary'];
export type PerformanceBoard = Json<`${typeof L}/performance`, 'get', 200>;
export type PerformanceRun = PerformanceBoard['runs'][number];
export type IntakeInput = NonNullable<
  paths[`${typeof L}/intake`]['put']['requestBody']
>['content']['application/json'];
export type ReopenInput = NonNullable<
  paths[`${typeof L}/reopen`]['post']['requestBody']
>['content']['application/json'];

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

export interface LaunchClient {
  /** The brand's launch project, or null before its first intake. */
  readonly getProject: (tenantId: string, brandId: string) => Promise<LaunchProjectView | null>;
  readonly saveIntake: (
    tenantId: string,
    brandId: string,
    input: IntakeInput,
  ) => Promise<LaunchProjectView>;
  readonly approveIntake: (tenantId: string, brandId: string) => Promise<LaunchProjectView>;
  readonly reopen: (
    tenantId: string,
    brandId: string,
    input: ReopenInput,
  ) => Promise<LaunchProjectView>;
  readonly startStrategy: (tenantId: string, brandId: string) => Promise<LaunchProjectView>;
  /** Waives the performance baseline with a reason, or clears the waiver (null). */
  readonly setPerformanceWaiver: (
    tenantId: string,
    brandId: string,
    reason: string | null,
  ) => Promise<LaunchProjectView>;
  readonly dossier: (tenantId: string, brandId: string) => Promise<Dossier>;
  readonly submitGate: (
    tenantId: string,
    brandId: string,
    gate: LaunchGate,
  ) => Promise<LaunchProjectView>;
  readonly decideGate: (
    tenantId: string,
    brandId: string,
    gate: LaunchGate,
    decision: 'approve' | 'reject',
    note: string | undefined,
  ) => Promise<LaunchProjectView>;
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
export function createLaunchClient(client: Client<paths>): LaunchClient {
  const brand = (tenantId: string, brandId: string) => ({ path: { tenantId, brandId } });
  return {
    async getProject(tenantId, brandId) {
      const outcome = await client.GET(L, { params: brand(tenantId, brandId) });
      if (outcome.response.status === 404) {
        const problem = ApiProblem.from(outcome.response, outcome.error);
        if (problem.reason === 'launch_project_not_found') return null;
        throw problem;
      }
      return unwrap(outcome);
    },
    async saveIntake(tenantId, brandId, input) {
      return unwrap(
        await client.PUT(`${L}/intake`, { params: brand(tenantId, brandId), body: input }),
      );
    },
    async approveIntake(tenantId, brandId) {
      return unwrap(await client.POST(`${L}/intake/approve`, { params: brand(tenantId, brandId) }));
    },
    async reopen(tenantId, brandId, input) {
      return unwrap(
        await client.POST(`${L}/reopen`, { params: brand(tenantId, brandId), body: input }),
      );
    },
    async startStrategy(tenantId, brandId) {
      return unwrap(await client.POST(`${L}/strategy/start`, { params: brand(tenantId, brandId) }));
    },
    async setPerformanceWaiver(tenantId, brandId, reason) {
      return unwrap(
        await client.PUT(`${L}/performance/waiver`, {
          params: brand(tenantId, brandId),
          body: { reason },
        }),
      );
    },
    async dossier(tenantId, brandId) {
      return unwrap(await client.GET(`${L}/dossier`, { params: brand(tenantId, brandId) }));
    },
    async submitGate(tenantId, brandId, gate) {
      const options = { params: brand(tenantId, brandId) };
      return unwrap(
        gate === 'research_approved'
          ? await client.POST(`${L}/gates/research_approved/submit`, options)
          : await client.POST(`${L}/gates/personas_confirmed/submit`, options),
      );
    },
    async decideGate(tenantId, brandId, gate, decision, note) {
      const options = {
        params: brand(tenantId, brandId),
        body: note === undefined ? { decision } : { decision, note },
      };
      return unwrap(
        gate === 'research_approved'
          ? await client.POST(`${L}/gates/research_approved/decide`, options)
          : await client.POST(`${L}/gates/personas_confirmed/decide`, options),
      );
    },
    async listKeywords(tenantId, brandId) {
      return unwrap(
        await client.GET(`${L}/keywords`, {
          params: { ...brand(tenantId, brandId), query: { limit: KEYWORD_PAGE } },
        }),
      );
    },
    async listCompetitors(tenantId, brandId) {
      return unwrap(await client.GET(`${L}/competitors`, { params: brand(tenantId, brandId) }));
    },
    async listOpportunities(tenantId, brandId) {
      const page = unwrap(
        await client.GET(`${L}/opportunities`, { params: brand(tenantId, brandId) }),
      );
      return page.items;
    },
    async sendToContent(tenantId, brandId, opportunityId) {
      return unwrap(
        await client.POST(`${L}/opportunities/{opportunityId}/send-to-content`, {
          params: { path: { tenantId, brandId, opportunityId } },
        }),
      );
    },
    async geo(tenantId, brandId) {
      return unwrap(await client.GET(`${L}/geo`, { params: brand(tenantId, brandId) }));
    },
    async captureGeoBaseline(tenantId, brandId) {
      unwrap(await client.POST(`${L}/geo/baseline`, { params: brand(tenantId, brandId) }));
    },
    async performance(tenantId, brandId) {
      return unwrap(await client.GET(`${L}/performance`, { params: brand(tenantId, brandId) }));
    },
    async requestPerformanceRun(tenantId, brandId, strategy) {
      return unwrap(
        await client.POST(`${L}/performance/runs`, {
          params: brand(tenantId, brandId),
          body: { strategy },
        }),
      );
    },
  };
}
