import type { IdeaGroupInput, Learned, ProductionReport } from '@agency-os/content/contract';
import { z } from 'zod';

/** The production queue in the Agency OS API (ADR 0058), as the MCP server uses it. */

const uuid = z.uuid();

const productionJobSchema = z
  .object({
    id: uuid,
    brandId: uuid,
    itemId: uuid.optional(),
    kind: z.string(),
    status: z.string(),
    attempt: z.int(),
    note: z.string().optional(),
    requestedAt: z.string(),
  })
  .strip();
export type ProductionJob = z.output<typeof productionJobSchema>;

const savedSchema = z.object({ saved: z.int() }).strip();
const maybeJobSchema = z.object({ job: productionJobSchema.nullable() }).strip();

export interface ContentProductionApi {
  /** The workspace's oldest waiting order, now the caller's; null when nothing waits. */
  takeProductionJob(token: string, tenantId: string): Promise<ProductionJob | null>;
  reportProductionJob(
    token: string,
    tenantId: string,
    brandId: string,
    jobId: string,
    report: ProductionReport & { readonly attempt: number },
  ): Promise<ProductionJob>;
  /** Saves what an order for ideas found, and closes the order. */
  saveContentIdeas(
    token: string,
    tenantId: string,
    brandId: string,
    found: {
      readonly jobId: string;
      readonly attempt: number;
      readonly learned: Learned;
      readonly groups: readonly IdeaGroupInput[];
    },
  ): Promise<{ readonly saved: number }>;
}

type Send = <S extends z.ZodType>(
  token: string,
  request: { readonly method: 'POST'; readonly path: string; readonly body?: unknown },
  schema: S,
) => Promise<z.output<S>>;

export function createContentProductionApi(send: Send): ContentProductionApi {
  const id = (value: string) => encodeURIComponent(uuid.parse(value));
  return {
    takeProductionJob: async (token, tenantId) =>
      (
        await send(
          token,
          { method: 'POST', path: `/v1/tenants/${id(tenantId)}/content/production/take` },
          maybeJobSchema,
        )
      ).job,

    reportProductionJob: async (token, tenantId, brandId, jobId, report) =>
      send(
        token,
        {
          method: 'POST',
          path: `/v1/tenants/${id(tenantId)}/brands/${id(brandId)}/content/production/${id(jobId)}/report`,
          body: report,
        },
        productionJobSchema,
      ),

    saveContentIdeas: async (token, tenantId, brandId, found) =>
      send(
        token,
        {
          method: 'POST',
          path: `/v1/tenants/${id(tenantId)}/brands/${id(brandId)}/content/ideas`,
          body: found,
        },
        savedSchema,
      ),
  };
}
