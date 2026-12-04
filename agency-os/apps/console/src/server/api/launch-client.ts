import type { Client } from 'openapi-fetch';
import { ApiProblem } from './problem';
import type { paths } from './schema';

/**
 * The launch API (ADR 0044 as amended by ADR 0046) as the console uses it: intake and the stage
 * machine. Research is the brand research program (research-client).
 */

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
export type LaunchResearch = LaunchProjectView['research'];
export type StageChange = LaunchProjectView['history'][number];
export type IntakeInput = NonNullable<
  paths[`${typeof L}/intake`]['put']['requestBody']
>['content']['application/json'];
export type ReopenInput = NonNullable<
  paths[`${typeof L}/reopen`]['post']['requestBody']
>['content']['application/json'];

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
  /** Starts the strategy on the brand's approved research. */
  readonly startStrategy: (tenantId: string, brandId: string) => Promise<LaunchProjectView>;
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
  };
}
