import type { Client } from 'openapi-fetch';
import { ApiProblem } from './problem';
import type { paths } from './schema';

/** The insight API (ADR 0035) as the console uses it. */

type Json<P extends keyof paths, M extends keyof paths[P], S extends number> = paths[P][M] extends {
  responses: Record<S, { content: { 'application/json': infer T } }>;
}
  ? T
  : never;

const I = '/v1/tenants/{tenantId}/brands/{brandId}/insight' as const;

export type Evidence = Json<`${typeof I}/evidence`, 'get', 200>['items'][number];
export type EvidenceSourceType = Evidence['sourceType'];
export type Finding = Json<`${typeof I}/findings`, 'get', 200>['items'][number];
export type FindingKind = Finding['kind'];
export type Persona = Json<`${typeof I}/personas`, 'get', 200>['items'][number];
export type PersonaStatus = Persona['status'];
export type PersonaLeads = Json<`${typeof I}/persona-leads`, 'get', 200>;
/** A Keyword Planner export as listed, without its rows (ADR 0045). */
export type PlannerExport = Json<`${typeof I}/planner-exports`, 'get', 200>['items'][number];
export type PlannerExportStatus = PlannerExport['status'];
/** One export with every row exactly as Planner showed it, plus the parsed range. */
export type PlannerExportDetail = Json<`${typeof I}/planner-exports/{exportId}`, 'get', 200>;
export type PlannerExportRow = PlannerExportDetail['rows'][number];

/** Lists show the first page only; the API caps a page at 200 rows. */
const PAGE_SIZE = 200;

interface Outcome<T> {
  readonly data?: T;
  readonly error?: unknown;
  readonly response: Response;
}

function unwrap<T>(outcome: Outcome<T>): T {
  if (outcome.response.ok && outcome.data !== undefined) return outcome.data;
  throw ApiProblem.from(outcome.response, outcome.error);
}

export interface InsightClient {
  /** The brand's evidence, newest observation first. */
  readonly listEvidence: (tenantId: string, brandId: string) => Promise<readonly Evidence[]>;
  /** The brand's findings with their strength, newest first. */
  readonly listFindings: (tenantId: string, brandId: string) => Promise<readonly Finding[]>;
  /** Every persona, whatever its status, with its findings. */
  readonly listPersonas: (tenantId: string, brandId: string) => Promise<readonly Persona[]>;
  readonly personaLeads: (tenantId: string, brandId: string) => Promise<PersonaLeads>;
  readonly decidePersona: (
    tenantId: string,
    brandId: string,
    personaId: string,
    decision: 'approve' | 'reject',
    note: string | undefined,
  ) => Promise<Persona>;
  readonly retirePersona: (
    tenantId: string,
    brandId: string,
    personaId: string,
  ) => Promise<Persona>;
  /** The brand's Keyword Planner exports, newest first, without their rows (ADR 0045). */
  readonly listPlannerExports: (
    tenantId: string,
    brandId: string,
  ) => Promise<readonly PlannerExport[]>;
  readonly getPlannerExport: (
    tenantId: string,
    brandId: string,
    exportId: string,
  ) => Promise<PlannerExportDetail>;
  /** Approving records the export as evidence in the approver's name (brand.profile.approve). */
  readonly decidePlannerExport: (
    tenantId: string,
    brandId: string,
    exportId: string,
    decision: 'approve' | 'reject',
    note: string | undefined,
  ) => Promise<PlannerExportDetail>;
}

/** Plain functions over the typed client: safe to pass around unbound. */
export function createInsightClient(client: Client<paths>): InsightClient {
  const list = { query: { limit: PAGE_SIZE } };
  const brand = (tenantId: string, brandId: string) => ({ path: { tenantId, brandId } });
  return {
    async listEvidence(tenantId, brandId) {
      const page = unwrap(
        await client.GET(`${I}/evidence`, { params: { ...brand(tenantId, brandId), ...list } }),
      );
      return page.items;
    },
    async listFindings(tenantId, brandId) {
      const page = unwrap(
        await client.GET(`${I}/findings`, { params: { ...brand(tenantId, brandId), ...list } }),
      );
      return page.items;
    },
    async listPersonas(tenantId, brandId) {
      const page = unwrap(
        await client.GET(`${I}/personas`, { params: { ...brand(tenantId, brandId), ...list } }),
      );
      return page.items;
    },
    async personaLeads(tenantId, brandId) {
      return unwrap(
        await client.GET(`${I}/persona-leads`, {
          params: { ...brand(tenantId, brandId), query: {} },
        }),
      );
    },
    async decidePersona(tenantId, brandId, personaId, decision, note) {
      const options = {
        params: { path: { tenantId, brandId, personaId } },
        body: note === undefined ? {} : { note },
      };
      return unwrap(
        decision === 'approve'
          ? await client.POST(`${I}/personas/{personaId}/confirm`, options)
          : await client.POST(`${I}/personas/{personaId}/reject`, options),
      );
    },
    async retirePersona(tenantId, brandId, personaId) {
      return unwrap(
        await client.POST(`${I}/personas/{personaId}/retire`, {
          params: { path: { tenantId, brandId, personaId } },
        }),
      );
    },
    async listPlannerExports(tenantId, brandId) {
      const page = unwrap(
        await client.GET(`${I}/planner-exports`, {
          params: { ...brand(tenantId, brandId), ...list },
        }),
      );
      return page.items;
    },
    async getPlannerExport(tenantId, brandId, exportId) {
      return unwrap(
        await client.GET(`${I}/planner-exports/{exportId}`, {
          params: { path: { tenantId, brandId, exportId } },
        }),
      );
    },
    async decidePlannerExport(tenantId, brandId, exportId, decision, note) {
      const options = {
        params: { path: { tenantId, brandId, exportId } },
        body: note === undefined ? {} : { note },
      };
      return unwrap(
        decision === 'approve'
          ? await client.POST(`${I}/planner-exports/{exportId}/approve`, options)
          : await client.POST(`${I}/planner-exports/{exportId}/reject`, options),
      );
    },
  };
}
