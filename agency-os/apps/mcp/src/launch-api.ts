import { z } from 'zod';

/**
 * The launch part of the Agency OS API (ADR 0044 as amended by ADR 0047), as the MCP server reads
 * it: the launch project, its next step and the brand research it waits on or consumed, and the
 * intake. Research lives in research-api.ts. Responses are passed on as the API gives them; only
 * the fields the tools rely on are checked.
 */

const uuid = z.uuid();

export const launchViewSchema = z.looseObject({
  project: z.looseObject({ id: uuid, stage: z.string() }),
  research: z.looseObject({ approved: z.boolean() }),
  next: z.looseObject({ prompt: z.string().nullable() }),
});
export type LaunchView = z.output<typeof launchViewSchema>;

interface LaunchRequest {
  readonly method: 'GET' | 'POST' | 'PUT';
  readonly path: string;
  readonly query?: Record<string, string>;
  readonly body?: unknown;
}

export type LaunchSend = <S extends z.ZodType>(
  token: string,
  request: LaunchRequest,
  schema: S,
) => Promise<z.output<S>>;

export interface LaunchIntake {
  readonly goals: readonly string[];
  readonly audiences: readonly {
    readonly audience: string;
    readonly primaryConversion: string;
    readonly description: string;
  }[];
  readonly currentSiteUrl?: string | null | undefined;
  readonly constraints?: readonly string[] | undefined;
}

export interface LaunchApi {
  getLaunchProject(token: string, tenantId: string, brandId: string): Promise<LaunchView>;
  saveLaunchIntake(
    token: string,
    tenantId: string,
    brandId: string,
    intake: LaunchIntake,
  ): Promise<LaunchView>;
}

/** Only fields with a value go in the body (the API refuses unknown and empty optional ones). */
export const defined = (fields: object): Record<string, unknown> =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));

export function createLaunchApi(send: LaunchSend): LaunchApi {
  const id = (value: string) => encodeURIComponent(uuid.parse(value));
  const base = (tenantId: string, brandId: string) =>
    `/v1/tenants/${id(tenantId)}/brands/${id(brandId)}/launch`;

  return {
    getLaunchProject: (token, tenantId, brandId) =>
      send(token, { method: 'GET', path: base(tenantId, brandId) }, launchViewSchema),

    saveLaunchIntake: (token, tenantId, brandId, intake) =>
      send(
        token,
        { method: 'PUT', path: `${base(tenantId, brandId)}/intake`, body: defined(intake) },
        launchViewSchema,
      ),
  };
}
