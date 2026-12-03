import { z } from 'zod';

/**
 * The launch part of the Agency OS API (ADR 0044), as the MCP server reads it: the launch project
 * and its next step, the intake, the research artefacts, the GEO baseline and the Research
 * Dossier. Deciding a gate is not here: a person does it in the Ops Console. Responses are
 * passed on as the API gives them (they are already shaped for reading); only the fields the
 * tools rely on are checked.
 */

const uuid = z.uuid();

export const launchViewSchema = z.looseObject({
  project: z.looseObject({ id: uuid, stage: z.string(), openGate: z.string().nullable() }),
  next: z.looseObject({ prompt: z.string().nullable() }),
});
export type LaunchView = z.output<typeof launchViewSchema>;

export const keywordSchema = z.looseObject({ id: uuid, query: z.string(), intent: z.string() });
export const universeSchema = z.looseObject({
  stats: z.looseObject({ total: z.int() }),
  keywords: z.array(keywordSchema),
});
export const competitorSchema = z.looseObject({ id: uuid, name: z.string(), host: z.string() });
export const gapSchema = z.looseObject({ id: uuid, competitorId: uuid, topic: z.string() });
export const opportunitySchema = z.looseObject({
  id: uuid,
  title: z.string(),
  status: z.string(),
  scoring: z.looseObject({ score: z.number() }),
});
export const geoRecordedSchema = z.looseObject({
  question: z.looseObject({ id: uuid }),
  observation: z.looseObject({ id: uuid }),
});
export const geoBoardSchema = z.looseObject({ summary: z.looseObject({ answers: z.int() }) });
export const geoBaselineSchema = z.looseObject({ id: uuid, capturedOn: z.string() });
export const dossierSchema = z.looseObject({
  passed: z.boolean(),
  checks: z.array(z.looseObject({ id: z.string(), pass: z.boolean(), reason: z.string() })),
});

export type LaunchRecord = Record<string, unknown>;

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
  recordKeyword(
    token: string,
    tenantId: string,
    brandId: string,
    keyword: LaunchRecord,
  ): Promise<LaunchRecord>;
  listKeywordUniverse(
    token: string,
    tenantId: string,
    brandId: string,
    query: {
      readonly cluster?: string | undefined;
      readonly intent?: string | undefined;
      readonly limit: number;
    },
  ): Promise<LaunchRecord>;
  recordCompetitor(
    token: string,
    tenantId: string,
    brandId: string,
    competitor: LaunchRecord,
  ): Promise<LaunchRecord>;
  recordCompetitorGap(
    token: string,
    tenantId: string,
    brandId: string,
    competitorId: string,
    gap: LaunchRecord,
  ): Promise<LaunchRecord>;
  recordOpportunity(
    token: string,
    tenantId: string,
    brandId: string,
    opportunity: LaunchRecord,
  ): Promise<LaunchRecord>;
  listOpportunities(
    token: string,
    tenantId: string,
    brandId: string,
  ): Promise<readonly LaunchRecord[]>;
  sendOpportunityToContent(
    token: string,
    tenantId: string,
    brandId: string,
    opportunityId: string,
  ): Promise<LaunchRecord>;
  recordGeoObservation(
    token: string,
    tenantId: string,
    brandId: string,
    observation: LaunchRecord,
  ): Promise<LaunchRecord>;
  getGeoBaseline(token: string, tenantId: string, brandId: string): Promise<LaunchRecord>;
  captureGeoBaseline(token: string, tenantId: string, brandId: string): Promise<LaunchRecord>;
  getResearchDossier(token: string, tenantId: string, brandId: string): Promise<LaunchRecord>;
  submitResearchForApproval(token: string, tenantId: string, brandId: string): Promise<LaunchView>;
}

/** Only fields with a value go in the body (the API refuses unknown and empty optional ones). */
const defined = (fields: object) =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));

export function createLaunchApi(send: LaunchSend): LaunchApi {
  const id = (value: string) => encodeURIComponent(uuid.parse(value));
  const base = (tenantId: string, brandId: string) =>
    `/v1/tenants/${id(tenantId)}/brands/${id(brandId)}/launch`;
  const query = (fields: Record<string, string | number | undefined>) =>
    Object.fromEntries(
      Object.entries(fields).flatMap(([key, value]) =>
        value === undefined ? [] : [[key, String(value)]],
      ),
    );

  return {
    getLaunchProject: (token, tenantId, brandId) =>
      send(token, { method: 'GET', path: base(tenantId, brandId) }, launchViewSchema),

    saveLaunchIntake: (token, tenantId, brandId, intake) =>
      send(
        token,
        { method: 'PUT', path: `${base(tenantId, brandId)}/intake`, body: defined(intake) },
        launchViewSchema,
      ),

    recordKeyword: (token, tenantId, brandId, keyword) =>
      send(
        token,
        { method: 'POST', path: `${base(tenantId, brandId)}/keywords`, body: defined(keyword) },
        keywordSchema,
      ),

    listKeywordUniverse: (token, tenantId, brandId, filter) =>
      send(
        token,
        { method: 'GET', path: `${base(tenantId, brandId)}/keywords`, query: query(filter) },
        universeSchema,
      ),

    recordCompetitor: (token, tenantId, brandId, competitor) =>
      send(
        token,
        {
          method: 'POST',
          path: `${base(tenantId, brandId)}/competitors`,
          body: defined(competitor),
        },
        competitorSchema,
      ),

    recordCompetitorGap: (token, tenantId, brandId, competitorId, gap) =>
      send(
        token,
        {
          method: 'POST',
          path: `${base(tenantId, brandId)}/competitors/${id(competitorId)}/gaps`,
          body: defined(gap),
        },
        gapSchema,
      ),

    recordOpportunity: (token, tenantId, brandId, opportunity) =>
      send(
        token,
        {
          method: 'POST',
          path: `${base(tenantId, brandId)}/opportunities`,
          body: defined(opportunity),
        },
        opportunitySchema,
      ),

    async listOpportunities(token, tenantId, brandId) {
      const page = await send(
        token,
        { method: 'GET', path: `${base(tenantId, brandId)}/opportunities` },
        z.object({ items: z.array(opportunitySchema) }),
      );
      return page.items;
    },

    sendOpportunityToContent: (token, tenantId, brandId, opportunityId) =>
      send(
        token,
        {
          method: 'POST',
          path: `${base(tenantId, brandId)}/opportunities/${id(opportunityId)}/send-to-content`,
        },
        opportunitySchema,
      ),

    recordGeoObservation: (token, tenantId, brandId, observation) =>
      send(
        token,
        {
          method: 'POST',
          path: `${base(tenantId, brandId)}/geo/observations`,
          body: defined(observation),
        },
        geoRecordedSchema,
      ),

    getGeoBaseline: (token, tenantId, brandId) =>
      send(token, { method: 'GET', path: `${base(tenantId, brandId)}/geo` }, geoBoardSchema),

    captureGeoBaseline: (token, tenantId, brandId) =>
      send(
        token,
        { method: 'POST', path: `${base(tenantId, brandId)}/geo/baseline` },
        geoBaselineSchema,
      ),

    getResearchDossier: (token, tenantId, brandId) =>
      send(token, { method: 'GET', path: `${base(tenantId, brandId)}/dossier` }, dossierSchema),

    submitResearchForApproval: (token, tenantId, brandId) =>
      send(
        token,
        { method: 'POST', path: `${base(tenantId, brandId)}/gates/research_approved/submit` },
        launchViewSchema,
      ),
  };
}
