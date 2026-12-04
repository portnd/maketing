import { z } from 'zod';
import { defined, type LaunchIntake } from './launch-api.js';

/**
 * The brand research part of the Agency OS API (ADR 0046), as the MCP server reads it: the
 * brand's research program and its next step, the research scope, the research artefacts, the
 * GEO baseline and the Research Dossier. None of it needs a launch. Deciding the research gate is
 * not here: a person does it in the Ops Console. Responses are passed on as the API gives them
 * (they are already shaped for reading); only the fields the tools rely on are checked.
 */

const uuid = z.uuid();

/** The program is null until the first research write or scope save creates it. */
export const programViewSchema = z.looseObject({
  program: z.looseObject({ id: uuid, stage: z.string() }).nullable(),
  next: z.looseObject({ prompt: z.string().nullable() }),
});
export type ProgramView = z.output<typeof programViewSchema>;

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

export type ResearchRecord = Record<string, unknown>;

interface ResearchRequest {
  readonly method: 'GET' | 'POST' | 'PUT';
  readonly path: string;
  readonly query?: Record<string, string>;
  readonly body?: unknown;
}

export type ResearchSend = <S extends z.ZodType>(
  token: string,
  request: ResearchRequest,
  schema: S,
) => Promise<z.output<S>>;

/** The research scope: the launch brief's fields (D14). */
export type ResearchScope = LaunchIntake;

export interface ResearchApi {
  getResearchProgram(token: string, tenantId: string, brandId: string): Promise<ProgramView>;
  saveResearchScope(
    token: string,
    tenantId: string,
    brandId: string,
    scope: ResearchScope,
  ): Promise<ProgramView>;
  recordKeyword(
    token: string,
    tenantId: string,
    brandId: string,
    keyword: ResearchRecord,
  ): Promise<ResearchRecord>;
  listKeywordUniverse(
    token: string,
    tenantId: string,
    brandId: string,
    query: {
      readonly cluster?: string | undefined;
      readonly intent?: string | undefined;
      readonly limit: number;
    },
  ): Promise<ResearchRecord>;
  recordCompetitor(
    token: string,
    tenantId: string,
    brandId: string,
    competitor: ResearchRecord,
  ): Promise<ResearchRecord>;
  recordCompetitorGap(
    token: string,
    tenantId: string,
    brandId: string,
    competitorId: string,
    gap: ResearchRecord,
  ): Promise<ResearchRecord>;
  recordOpportunity(
    token: string,
    tenantId: string,
    brandId: string,
    opportunity: ResearchRecord,
  ): Promise<ResearchRecord>;
  listOpportunities(
    token: string,
    tenantId: string,
    brandId: string,
  ): Promise<readonly ResearchRecord[]>;
  sendOpportunityToContent(
    token: string,
    tenantId: string,
    brandId: string,
    opportunityId: string,
  ): Promise<ResearchRecord>;
  recordGeoObservation(
    token: string,
    tenantId: string,
    brandId: string,
    observation: ResearchRecord,
  ): Promise<ResearchRecord>;
  getGeoBaseline(token: string, tenantId: string, brandId: string): Promise<ResearchRecord>;
  captureGeoBaseline(token: string, tenantId: string, brandId: string): Promise<ResearchRecord>;
  getResearchDossier(token: string, tenantId: string, brandId: string): Promise<ResearchRecord>;
  submitResearchForApproval(token: string, tenantId: string, brandId: string): Promise<ProgramView>;
}

export function createResearchApi(send: ResearchSend): ResearchApi {
  const id = (value: string) => encodeURIComponent(uuid.parse(value));
  const base = (tenantId: string, brandId: string) =>
    `/v1/tenants/${id(tenantId)}/brands/${id(brandId)}/research`;
  const query = (fields: Record<string, string | number | undefined>) =>
    Object.fromEntries(
      Object.entries(fields).flatMap(([key, value]) =>
        value === undefined ? [] : [[key, String(value)]],
      ),
    );

  return {
    getResearchProgram: (token, tenantId, brandId) =>
      send(token, { method: 'GET', path: base(tenantId, brandId) }, programViewSchema),

    saveResearchScope: (token, tenantId, brandId, scope) =>
      send(
        token,
        { method: 'PUT', path: `${base(tenantId, brandId)}/scope`, body: defined(scope) },
        programViewSchema,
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
      send(token, { method: 'POST', path: `${base(tenantId, brandId)}/submit` }, programViewSchema),
  };
}
