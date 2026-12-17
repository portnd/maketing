import type { Client } from 'openapi-fetch';
import { ApiProblem } from './problem';
import type { paths } from './schema';

/** The production queue and the ideas to pick from (ADR 0058) as the console uses them. */

const C = '/v1/tenants/{tenantId}/brands/{brandId}/content' as const;

export type IdeaBoard =
  paths[`${typeof C}/ideas`]['get']['responses'][200]['content']['application/json'];
export type IdeaBatch = NonNullable<IdeaBoard['batch']>;
export type IdeaGroup = IdeaBatch['groups'][number];
export type ContentIdea = IdeaGroup['ideas'][number];
export type ProductionJob =
  paths[`${typeof C}/production`]['get']['responses'][200]['content']['application/json']['jobs'][number];

interface Outcome<T> {
  readonly data?: T;
  readonly error?: unknown;
  readonly response: Response;
}

function unwrap<T>(outcome: Outcome<T>): T {
  if (outcome.response.ok && outcome.data !== undefined) return outcome.data;
  throw ApiProblem.from(outcome.response, outcome.error);
}

export interface ContentProductionClient {
  /** Orders that still matter: waiting, being worked on, or stuck. */
  readonly queue: (tenantId: string, brandId: string) => Promise<readonly ProductionJob[]>;
  readonly job: (
    tenantId: string,
    brandId: string,
    itemId: string,
  ) => Promise<ProductionJob | null>;
  readonly order: (tenantId: string, brandId: string, itemId: string) => Promise<void>;
  readonly cancel: (tenantId: string, brandId: string, itemId: string) => Promise<void>;
  readonly ideas: (tenantId: string, brandId: string) => Promise<IdeaBoard>;
  readonly askForIdeas: (tenantId: string, brandId: string) => Promise<void>;
  readonly cancelIdeas: (tenantId: string, brandId: string) => Promise<void>;
  readonly orderIdeas: (
    tenantId: string,
    brandId: string,
    ideaIds: readonly string[],
  ) => Promise<void>;
}

export function createContentProductionClient(client: Client<paths>): ContentProductionClient {
  const brand = (tenantId: string, brandId: string) => ({
    params: { path: { tenantId, brandId } },
  });
  const item = (tenantId: string, brandId: string, itemId: string) => ({
    params: { path: { tenantId, brandId, itemId } },
  });
  return {
    async queue(tenantId, brandId) {
      return unwrap(await client.GET(`${C}/production`, brand(tenantId, brandId))).jobs;
    },
    async job(tenantId, brandId, itemId) {
      const path = item(tenantId, brandId, itemId);
      return unwrap(await client.GET(`${C}/items/{itemId}/production`, path)).job;
    },
    async order(tenantId, brandId, itemId) {
      unwrap(await client.PUT(`${C}/items/{itemId}/production`, item(tenantId, brandId, itemId)));
    },
    async cancel(tenantId, brandId, itemId) {
      const path = item(tenantId, brandId, itemId);
      unwrap(await client.POST(`${C}/items/{itemId}/production/cancel`, path));
    },
    async ideas(tenantId, brandId) {
      return unwrap(await client.GET(`${C}/ideas`, brand(tenantId, brandId)));
    },
    async askForIdeas(tenantId, brandId) {
      unwrap(await client.PUT(`${C}/ideas/research`, brand(tenantId, brandId)));
    },
    async cancelIdeas(tenantId, brandId) {
      unwrap(await client.POST(`${C}/ideas/research/cancel`, brand(tenantId, brandId)));
    },
    async orderIdeas(tenantId, brandId, ideaIds) {
      unwrap(
        await client.POST(`${C}/ideas/order`, {
          ...brand(tenantId, brandId),
          body: { ideaIds: [...ideaIds] },
        }),
      );
    },
  };
}
