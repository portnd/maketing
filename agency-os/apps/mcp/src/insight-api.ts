import { z } from 'zod';

/**
 * The insight part of the Agency OS API (ADR 0035), as the MCP server reads it: evidence, findings,
 * personas, the owned-audience read model, leads per persona and Keyword Planner exports (ADR
 * 0045). Confirming or rejecting a persona, and approving or rejecting an export, is not here: a
 * person does it in the Ops Console. Who recorded or decided what is dropped while parsing; the
 * chat never needs it.
 */

const uuid = z.uuid();
const int = z.int();

export const evidenceSchema = z
  .object({
    id: uuid,
    sourceType: z.string(),
    method: z.string(),
    sourceUrl: z.string().optional(),
    dataset: z.string().optional(),
    excerpt: z.string(),
    redactedItems: int,
    metric: z.object({ label: z.string(), value: z.number() }).strip().optional(),
    observedOn: z.string(),
  })
  .strip();

const strengthSchema = z
  .object({
    evidence: int,
    sourceTypes: int,
    newestObservedOn: z.string().optional(),
    label: z.string(),
  })
  .strip();

export const findingSchema = z
  .object({
    id: uuid,
    kind: z.string(),
    audience: z.string().optional(),
    statement: z.string(),
    evidenceIds: z.array(uuid),
    strength: strengthSchema,
  })
  .strip();

export const personaSchema = z
  .object({
    id: uuid,
    name: z.string(),
    audience: z.string(),
    description: z.string(),
    leadGoal: z.string(),
    cta: z.string(),
    status: z.string(),
    lastConfirmedAt: z.string().optional(),
    staleSince: z.string().optional(),
    strength: strengthSchema,
    freshUntil: z.string().optional(),
    findings: z.array(findingSchema),
  })
  .strip();

const themeSchema = z
  .object({ theme: z.string(), queries: int, impressions: z.number(), clicks: z.number() })
  .strip();
const dimensionSchema = z
  .object({ value: z.string(), sessions: z.number(), keyEvents: z.number() })
  .strip();
const countSchema = z.object({ label: z.string(), count: int }).strip();

export const ownedAudienceSchema = z
  .object({
    from: z.string(),
    to: z.string(),
    searchConsole: z
      .object({
        totalQueries: int,
        droppedForPersonalData: int,
        topQueries: z.array(
          z
            .object({
              query: z.string(),
              impressions: z.number(),
              clicks: z.number(),
              mentionsHealthCondition: z.boolean(),
            })
            .strip(),
        ),
        intents: z.array(themeSchema),
        tokens: z.array(themeSchema),
      })
      .strip(),
    ga4: z
      .object({
        channels: z.array(dimensionSchema),
        devices: z.array(dimensionSchema),
        landingPages: z.array(dimensionSchema),
      })
      .strip(),
    metaAds: z
      .object({
        campaigns: z.array(
          z
            .object({
              campaignName: z.string(),
              impressions: z.number(),
              clicks: z.number(),
              leads: z.number(),
              spendMinor: int,
              currency: z.string(),
            })
            .strip(),
        ),
      })
      .strip(),
    booking: z
      .object({
        available: z.boolean(),
        total: int.optional(),
        services: z.array(countSchema).optional(),
        areas: z.array(countSchema).optional(),
        repeat: z
          .object({
            identifiedCustomers: int,
            repeatCustomers: int,
            rate: z.number().optional(),
          })
          .strip()
          .optional(),
      })
      .strip(),
    b2bIcp: z
      .object({
        industries: z.array(z.string()),
        sizeBands: z.array(z.string()),
        regions: z.array(z.string()),
        roles: z.array(z.string()),
        notes: z.string().optional(),
      })
      .strip()
      .optional(),
  })
  .strip();

export const personaLeadsSchema = z
  .object({
    from: z.string(),
    to: z.string(),
    attributionDays: int,
    personas: z.array(
      z
        .object({
          personaId: uuid,
          name: z.string(),
          status: z.string(),
          items: int,
          sessions: int,
          keyEvents: int,
          metaLeads: int,
          leads: int,
        })
        .strip(),
    ),
  })
  .strip();

export const plannerExportSchema = z
  .object({
    id: uuid,
    label: z.string(),
    exportedOn: z.string(),
    periodFrom: z.string(),
    periodTo: z.string(),
    locations: z.string(),
    language: z.string(),
    rowCount: int,
    status: z.string(),
    evidenceId: uuid.optional(),
    rows: z
      .array(z.object({ query: z.string(), shown: z.string(), min: int, max: int }).strip())
      .optional(),
  })
  .strip();

export type Evidence = z.output<typeof evidenceSchema>;
export type PlannerExport = z.output<typeof plannerExportSchema>;
export type Finding = z.output<typeof findingSchema>;
export type Persona = z.output<typeof personaSchema>;
export type OwnedAudience = z.output<typeof ownedAudienceSchema>;
export type PersonaLeads = z.output<typeof personaLeadsSchema>;

export interface EvidenceDraft {
  readonly sourceType: string;
  readonly method: string;
  readonly sourceUrl?: string | undefined;
  readonly dataset?: string | undefined;
  readonly excerpt: string;
  readonly metric?: { readonly label: string; readonly value: number } | undefined;
  readonly observedOn: string;
}

export interface FindingDraft {
  readonly kind: string;
  readonly audience?: string | undefined;
  readonly statement: string;
  readonly evidenceIds: readonly string[];
}

export interface PersonaDraft {
  readonly name: string;
  readonly audience: string;
  readonly description: string;
  readonly leadGoal: string;
  readonly cta: string;
  readonly findingIds: readonly string[];
}

export interface PlannerExportDraft {
  readonly label: string;
  readonly exportedOn: string;
  readonly periodFrom: string;
  readonly periodTo: string;
  readonly locations: string;
  readonly language: string;
  readonly rows: readonly { readonly query: string; readonly shown: string }[];
}

export type InsightSend = <S extends z.ZodType>(
  token: string,
  request: {
    readonly method: 'GET' | 'POST';
    readonly path: string;
    readonly query?: Record<string, string>;
    readonly body?: unknown;
  },
  schema: S,
) => Promise<z.output<S>>;

export interface InsightApi {
  recordEvidence(
    token: string,
    tenantId: string,
    brandId: string,
    draft: EvidenceDraft,
  ): Promise<Evidence>;
  listEvidence(
    token: string,
    tenantId: string,
    brandId: string,
    query: { readonly sourceType?: string | undefined; readonly limit: number },
  ): Promise<readonly Evidence[]>;
  proposeFinding(
    token: string,
    tenantId: string,
    brandId: string,
    draft: FindingDraft,
  ): Promise<Finding>;
  addFindingEvidence(
    token: string,
    tenantId: string,
    brandId: string,
    findingId: string,
    evidenceIds: readonly string[],
  ): Promise<Finding>;
  listFindings(
    token: string,
    tenantId: string,
    brandId: string,
    query: { readonly kind?: string | undefined; readonly limit: number },
  ): Promise<readonly Finding[]>;
  /** Proposes the persona and opens its confirmation request at once. */
  proposePersona(
    token: string,
    tenantId: string,
    brandId: string,
    draft: PersonaDraft,
  ): Promise<Persona>;
  listPersonas(
    token: string,
    tenantId: string,
    brandId: string,
    query: { readonly status?: string | undefined; readonly limit: number },
  ): Promise<readonly Persona[]>;
  ownedAudience(
    token: string,
    tenantId: string,
    brandId: string,
    days: number,
  ): Promise<OwnedAudience>;
  personaLeads(
    token: string,
    tenantId: string,
    brandId: string,
    days: number,
  ): Promise<PersonaLeads>;
  /** Submits a person's Keyword Planner export; it stays pending until a person approves it. */
  recordPlannerExport(
    token: string,
    tenantId: string,
    brandId: string,
    draft: PlannerExportDraft,
  ): Promise<PlannerExport>;
  listPlannerExports(
    token: string,
    tenantId: string,
    brandId: string,
    limit: number,
  ): Promise<readonly PlannerExport[]>;
}

const page = <S extends z.ZodType>(item: S) => z.object({ items: z.array(item) }).strip();

/** Only fields with a value go in the body (the API refuses unknown and empty optional ones). */
const defined = (fields: object) =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));

export function createInsightApi(send: InsightSend): InsightApi {
  const id = (value: string) => encodeURIComponent(uuid.parse(value));
  const base = (tenantId: string, brandId: string) =>
    `/v1/tenants/${id(tenantId)}/brands/${id(brandId)}/insight`;
  const query = (fields: Record<string, string | number | undefined>) =>
    Object.fromEntries(
      Object.entries(fields).flatMap(([key, value]) =>
        value === undefined ? [] : [[key, String(value)]],
      ),
    );

  return {
    recordEvidence: (token, tenantId, brandId, draft) =>
      send(
        token,
        { method: 'POST', path: `${base(tenantId, brandId)}/evidence`, body: defined(draft) },
        evidenceSchema,
      ),

    async listEvidence(token, tenantId, brandId, filter) {
      const result = await send(
        token,
        { method: 'GET', path: `${base(tenantId, brandId)}/evidence`, query: query(filter) },
        page(evidenceSchema),
      );
      return result.items;
    },

    proposeFinding: (token, tenantId, brandId, draft) =>
      send(
        token,
        { method: 'POST', path: `${base(tenantId, brandId)}/findings`, body: defined(draft) },
        findingSchema,
      ),

    addFindingEvidence: (token, tenantId, brandId, findingId, evidenceIds) =>
      send(
        token,
        {
          method: 'POST',
          path: `${base(tenantId, brandId)}/findings/${id(findingId)}/evidence`,
          body: { evidenceIds },
        },
        findingSchema,
      ),

    async listFindings(token, tenantId, brandId, filter) {
      const result = await send(
        token,
        { method: 'GET', path: `${base(tenantId, brandId)}/findings`, query: query(filter) },
        page(findingSchema),
      );
      return result.items;
    },

    proposePersona: (token, tenantId, brandId, draft) =>
      send(
        token,
        {
          method: 'POST',
          path: `${base(tenantId, brandId)}/personas`,
          body: { ...draft, submit: true },
        },
        personaSchema,
      ),

    async listPersonas(token, tenantId, brandId, filter) {
      const result = await send(
        token,
        { method: 'GET', path: `${base(tenantId, brandId)}/personas`, query: query(filter) },
        page(personaSchema),
      );
      return result.items;
    },

    ownedAudience: (token, tenantId, brandId, days) =>
      send(
        token,
        {
          method: 'GET',
          path: `${base(tenantId, brandId)}/owned-audience`,
          query: { days: String(days) },
        },
        ownedAudienceSchema,
      ),

    personaLeads: (token, tenantId, brandId, days) =>
      send(
        token,
        {
          method: 'GET',
          path: `${base(tenantId, brandId)}/persona-leads`,
          query: { days: String(days) },
        },
        personaLeadsSchema,
      ),

    recordPlannerExport: (token, tenantId, brandId, draft) =>
      send(
        token,
        { method: 'POST', path: `${base(tenantId, brandId)}/planner-exports`, body: draft },
        plannerExportSchema,
      ),

    async listPlannerExports(token, tenantId, brandId, limit) {
      const result = await send(
        token,
        {
          method: 'GET',
          path: `${base(tenantId, brandId)}/planner-exports`,
          query: { limit: String(limit) },
        },
        page(plannerExportSchema),
      );
      return result.items;
    },
  };
}
