import {
  appliesHealthGuard,
  resolvePlaybook,
  type ResolvedPlaybook,
} from '@agency-os/onboarding/contract';
import {
  AppError,
  err,
  expectOk,
  ok,
  type Clock,
  type IdGenerator,
  type JsonObject,
  type Result,
  type TenantId,
  type UserId,
} from '@agency-os/kernel';
import {
  addDays,
  bangkokDate,
  type Actor,
  type Audience,
  type BrandId,
  type PersonaId,
} from '../domain/common.js';
import {
  prepareEvidence,
  type Evidence,
  type EvidenceInput,
  type EvidenceSourceType,
} from '../domain/evidence.js';
import {
  evidenceIdsOf,
  MAX_FINDING_EVIDENCE,
  prepareFinding,
  strengthOf,
  type Finding,
  type FindingInput,
  type FindingKind,
  type Strength,
} from '../domain/finding.js';
import {
  checkFindingsFit,
  decidePersona,
  isUsable,
  PERSONA_FRESHNESS,
  preparePersona,
  recheckPersona,
  retirePersona,
  submitPersona,
  type Persona,
  type PersonaInput,
  type PersonaStatus,
} from '../domain/persona.js';
import {
  decidePlannerExport,
  MAX_PENDING_PLANNER_EXPORTS,
  MAX_PLANNER_ROWS,
  plannerEvidenceInput,
  preparePlannerExport,
  queryKey,
  type PlannerExport,
  type PlannerExportId,
  type PlannerExportInput,
  type PlannerExportWithRows,
  type PlannerVolume,
} from '../domain/planner-export.js';
import { MAX_EVIDENCE_AGE_DAYS } from '../domain/evidence.js';
import type {
  BrandFacts,
  BrandRef,
  InsightTenantDirectory,
  InsightTransaction,
  InsightUnitOfWork,
} from './ports.js';

export const MAX_PAGE = 200;
/** Confirmed personas one tenant's weekly re-check takes at most. */
export const MAX_RECHECK_PERSONAS = 1_000;
/** Tenants listed per scheduler page. */
export const INSIGHT_TENANT_PAGE = 200;

const RECHECKER: Actor = { type: 'system', id: 'insight-persona-recheck' };

export interface FindingView extends Finding {
  readonly strength: Strength;
}

/** How much evidence the brand has, per source type (the Research Dossier's volume check). */
export interface EvidenceSummary {
  readonly total: number;
  readonly bySourceType: readonly {
    readonly sourceType: EvidenceSourceType;
    readonly count: number;
  }[];
}

/** Evidence ids one `knownEvidence` call checks at most. */
export const MAX_KNOWN_EVIDENCE = 200;

export interface PersonaView extends Persona {
  /** Over the evidence behind all its findings: supported, or weak (a hypothesis). */
  readonly strength: Strength;
  /** The last day its newest evidence counts as fresh, or null with no evidence. */
  readonly freshUntil: string | null;
  readonly findings: readonly FindingView[];
}

/** Whether content may newly name a persona (founder rule: a person confirmed it). */
export type PersonaUse =
  | { readonly usable: true; readonly name: string; readonly audience: Audience }
  | { readonly usable: false; readonly status: PersonaStatus | 'not_found' };

export interface RecheckOutcome {
  readonly checked: number;
  readonly stale: number;
}

export interface TenantPage {
  readonly tenantIds: readonly TenantId[];
  readonly next?: TenantId;
}

export interface InsightServiceDependencies {
  readonly uow: InsightUnitOfWork;
  readonly brands: BrandFacts;
  /** The scheduler's cross-tenant list; only the worker has it. */
  readonly tenants?: InsightTenantDirectory;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

export interface InsightService {
  recordEvidence(
    ref: BrandRef,
    input: EvidenceInput,
    actor: Actor,
  ): Promise<Result<Evidence, AppError>>;
  listEvidence(
    ref: BrandRef,
    query: { readonly sourceType?: EvidenceSourceType | undefined; readonly limit: number },
  ): Promise<Result<readonly Evidence[], AppError>>;
  proposeFinding(
    ref: BrandRef,
    input: FindingInput,
    actor: Actor,
  ): Promise<Result<FindingView, AppError>>;
  addFindingEvidence(
    ref: BrandRef,
    findingId: string,
    evidenceIds: readonly string[],
    actor: Actor,
  ): Promise<Result<FindingView, AppError>>;
  evidenceSummary(ref: BrandRef): Promise<Result<EvidenceSummary, AppError>>;
  /** Which of these ids are the brand's evidence (for other modules that cite it). */
  knownEvidence(
    ref: BrandRef,
    ids: readonly string[],
  ): Promise<Result<readonly string[], AppError>>;
  listFindings(
    ref: BrandRef,
    query: { readonly kind?: FindingKind | undefined; readonly limit: number },
  ): Promise<Result<readonly FindingView[], AppError>>;
  proposePersona(
    ref: BrandRef,
    input: PersonaInput,
    actor: Actor,
    options: { readonly submit: boolean },
  ): Promise<Result<PersonaView, AppError>>;
  submitPersona(
    ref: BrandRef,
    personaId: string,
    actor: Actor,
  ): Promise<Result<PersonaView, AppError>>;
  decidePersona(
    ref: BrandRef,
    personaId: string,
    decision: 'approve' | 'reject',
    userId: UserId,
    note?: string,
  ): Promise<Result<PersonaView, AppError>>;
  retirePersona(
    ref: BrandRef,
    personaId: string,
    actor: Actor,
  ): Promise<Result<PersonaView, AppError>>;
  getPersona(ref: BrandRef, personaId: string): Promise<Result<PersonaView, AppError>>;
  listPersonas(
    ref: BrandRef,
    query: { readonly status?: PersonaStatus | undefined; readonly limit: number },
  ): Promise<Result<readonly PersonaView[], AppError>>;
  /** For the Content Engine: may an item newly name this persona? */
  personaUse(ref: BrandRef, personaId: string): Promise<PersonaUse>;
  /**
   * Submits a person's own Keyword Planner export (ADR 0045): always pending until a person
   * approves it in the Console.
   */
  recordPlannerExport(
    ref: BrandRef,
    input: PlannerExportInput,
    actor: Actor,
  ): Promise<Result<PlannerExportWithRows, AppError>>;
  listPlannerExports(
    ref: BrandRef,
    query: { readonly limit: number },
  ): Promise<Result<readonly PlannerExport[], AppError>>;
  getPlannerExport(
    ref: BrandRef,
    exportId: string,
  ): Promise<Result<PlannerExportWithRows, AppError>>;
  /** A person's decision: approval records the export's evidence in the same transaction. */
  decidePlannerExport(
    ref: BrandRef,
    exportId: string,
    decision: 'approve' | 'reject',
    userId: UserId,
    note?: string,
  ): Promise<Result<PlannerExportWithRows, AppError>>;
  /** The newest approved, fresh Planner row of each query (for the keyword universe). */
  plannerVolumes(
    ref: BrandRef,
    queries: readonly string[],
  ): Promise<Result<readonly PlannerVolume[], AppError>>;
  /** The weekly freshness re-check for one tenant (ADR 0035 §4). */
  recheckTenant(tenantId: TenantId): Promise<RecheckOutcome>;
  listRecheckTenants(after?: TenantId): Promise<TenantPage>;
}

const notFound = (what: string) => new AppError('NOT_FOUND', `${what} not found`);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const isUuid = (value: string) => UUID.exec(value) !== null;

function pageError(limit: number): AppError | undefined {
  return Number.isInteger(limit) && limit >= 1 && limit <= MAX_PAGE
    ? undefined
    : new AppError('VALIDATION_FAILED', 'Invalid page size', { details: { field: 'limit' } });
}

const personaIds = (persona: Persona): JsonObject => ({
  personaId: persona.id,
  brandId: persona.brandId,
});

/** What the approvals queue shows: ids, the name, the audience, the goal and the strength. */
function summaryOf(view: PersonaView): JsonObject {
  return {
    ...personaIds(view),
    name: view.name,
    audience: view.audience,
    leadGoal: view.leadGoal,
    findings: view.findingIds.length,
    strength: view.strength.label,
    ...(view.lastConfirmedAt !== null && { reconfirmation: true }),
  };
}

const plannerIds = (plannerExport: PlannerExport): JsonObject => ({
  plannerExportId: plannerExport.id,
  brandId: plannerExport.brandId,
});

/** What the approvals queue and the audit trail show: ids, label, counts and dates, no rows. */
const plannerSummary = (plannerExport: PlannerExport): JsonObject => ({
  ...plannerIds(plannerExport),
  label: plannerExport.label,
  rows: plannerExport.rowCount,
  exportedOn: plannerExport.exportedOn,
  periodFrom: plannerExport.periodFrom,
  periodTo: plannerExport.periodTo,
});

/** Insight (ADR 0035): research evidence, findings and personas confirmed by a person. */
export function createInsightService(deps: InsightServiceDependencies): InsightService {
  const scope = (tenantId: TenantId, userId?: UserId) => ({
    tenantId,
    ...(userId !== undefined && { userId }),
  });

  async function withBrand<T>(
    ref: BrandRef,
    work: () => Promise<Result<T, AppError>>,
  ): Promise<Result<T, AppError>> {
    return (await deps.brands.brandExists(ref)) ? work() : err(notFound('Brand'));
  }

  /** Runs `work` with the brand's playbook (ADR 0049); NOT_FOUND for an unknown brand. */
  async function withPlaybook<T>(
    ref: BrandRef,
    work: (playbook: ResolvedPlaybook) => Promise<Result<T, AppError>>,
  ): Promise<Result<T, AppError>> {
    const model = await deps.brands.brandModel(ref);
    return model === null ? err(notFound('Brand')) : work(resolvePlaybook(model));
  }

  /** Findings with their strength, from one read of all their evidence (no N+1). */
  async function findingViews(
    tx: InsightTransaction,
    brandId: BrandId,
    findings: readonly Finding[],
  ): Promise<FindingView[]> {
    const ids = [...new Set(findings.flatMap((finding) => finding.evidenceIds))];
    const evidence = ids.length === 0 ? [] : await tx.evidence.byIds(brandId, ids);
    const byId = new Map(evidence.map((row) => [row.id, row]));
    return findings.map((finding) => ({
      ...finding,
      strength: strengthOf(
        finding.evidenceIds.flatMap((id) => {
          const row = byId.get(id);
          return row === undefined ? [] : [row];
        }),
      ),
    }));
  }

  async function personaViews(
    tx: InsightTransaction,
    brandId: BrandId,
    personas: readonly Persona[],
  ): Promise<PersonaView[]> {
    const ids = [...new Set(personas.flatMap((persona) => persona.findingIds))];
    const findings = await findingViews(
      tx,
      brandId,
      ids.length === 0 ? [] : await tx.findings.byIds(brandId, ids),
    );
    const evidenceIds = [...new Set(findings.flatMap((finding) => finding.evidenceIds))];
    const evidence = evidenceIds.length === 0 ? [] : await tx.evidence.byIds(brandId, evidenceIds);
    const findingById = new Map(findings.map((finding) => [finding.id, finding]));
    const evidenceById = new Map(evidence.map((row) => [row.id, row]));
    return personas.map((persona) => {
      const own = persona.findingIds.flatMap((id) => {
        const finding = findingById.get(id);
        return finding === undefined ? [] : [finding];
      });
      const strength = strengthOf(
        own.flatMap((finding) =>
          finding.evidenceIds.flatMap((id) => {
            const row = evidenceById.get(id);
            return row === undefined ? [] : [row];
          }),
        ),
      );
      return {
        ...persona,
        strength,
        freshUntil:
          strength.newestObservedOn === null
            ? null
            : addDays(strength.newestObservedOn, PERSONA_FRESHNESS.staleAfterWeeks * 7),
        findings: own,
      };
    });
  }

  async function oneView(tx: InsightTransaction, persona: Persona): Promise<PersonaView> {
    const [view] = await personaViews(tx, persona.brandId, [persona]);
    /* v8 ignore next -- one persona in, one view out */
    if (view === undefined) throw new Error('A persona view was lost');
    return view;
  }

  async function lockPersona(
    tx: InsightTransaction,
    ref: BrandRef,
    personaId: string,
  ): Promise<Persona | undefined> {
    return isUuid(personaId)
      ? tx.personas.find(ref.brandId, personaId as PersonaId, true)
      : undefined;
  }

  async function emit(
    tx: InsightTransaction,
    event: {
      readonly action: string;
      readonly actor: Actor;
      readonly target: { readonly type: string; readonly id: string };
      readonly metadata: JsonObject;
      readonly now: Date;
    },
  ): Promise<void> {
    expectOk(
      await tx.effects.audit({
        occurredAt: event.now,
        actor: event.actor,
        action: event.action,
        target: event.target,
        metadata: event.metadata,
      }),
    );
    expectOk(
      await tx.effects.publish({
        aggregateType: event.target.type,
        aggregateId: event.target.id,
        eventType: event.action,
        payload: event.metadata,
        occurredAt: event.now,
      }),
    );
  }

  async function openConfirmation(
    tx: InsightTransaction,
    persona: Persona,
    actor: Actor,
    now: Date,
  ): Promise<Result<PersonaView, AppError>> {
    const view = await oneView(tx, persona);
    const approvalId = deps.ids.next<'ApprovalId'>();
    const pending = submitPersona(
      persona,
      approvalId,
      view.strength.newestObservedOn,
      bangkokDate(now),
      now,
    );
    if (!pending.ok) return pending;
    // Opened before the persona points at it (foreign key); a failure rolls everything back.
    expectOk(
      await tx.gate.open({
        approvalId,
        persona: pending.value,
        requestedBy: actor,
        summary: summaryOf({ ...view, ...pending.value }),
      }),
    );
    const stored = await tx.personas.update(pending.value);
    await emit(tx, {
      action: 'insight.persona_submitted',
      actor,
      target: { type: 'persona', id: stored.id },
      metadata: { ...personaIds(stored), approvalId, from: persona.status },
      now,
    });
    return ok({ ...view, ...stored });
  }

  async function lockPlannerExport(
    tx: InsightTransaction,
    ref: BrandRef,
    exportId: string,
    forUpdate: boolean,
  ): Promise<PlannerExport | undefined> {
    return isUuid(exportId)
      ? tx.plannerExports.find(ref.brandId, exportId as PlannerExportId, forUpdate)
      : undefined;
  }

  const listCheck = <T>(limit: number): Promise<Result<T, AppError>> | undefined => {
    const problem = pageError(limit);
    return problem === undefined ? undefined : Promise.resolve(err(problem));
  };

  return {
    recordEvidence: (ref, input, actor) =>
      withBrand(ref, () => {
        const now = deps.clock.now();
        const prepared = prepareEvidence(input, {
          id: deps.ids.next<'EvidenceId'>(),
          tenantId: ref.tenantId,
          brandId: ref.brandId,
          recordedBy: actor,
          today: bangkokDate(now),
          now,
        });
        if (!prepared.ok) return Promise.resolve(prepared);
        const evidence = prepared.value;
        return deps.uow.run(scope(ref.tenantId), async (tx) => {
          await tx.evidence.insert(evidence);
          await emit(tx, {
            action: 'insight.evidence_recorded',
            actor,
            target: { type: 'evidence', id: evidence.id },
            metadata: {
              evidenceId: evidence.id,
              brandId: evidence.brandId,
              sourceType: evidence.sourceType,
              method: evidence.method,
              redactedItems: evidence.redactedItems,
            },
            now,
          });
          return ok(evidence);
        });
      }),

    listEvidence: (ref, query) =>
      listCheck<readonly Evidence[]>(query.limit) ??
      withBrand(ref, async () =>
        ok(await deps.uow.run(scope(ref.tenantId), (tx) => tx.evidence.list(ref.brandId, query))),
      ),

    evidenceSummary: (ref) =>
      withBrand(ref, async () => {
        const bySourceType = await deps.uow.run(scope(ref.tenantId), (tx) =>
          tx.evidence.countBySourceType(ref.brandId),
        );
        return ok({
          total: bySourceType.reduce((sum, row) => sum + row.count, 0),
          bySourceType,
        });
      }),

    knownEvidence: (ref, ids) => {
      const wanted = evidenceIdsOf(ids);
      if (wanted === undefined || wanted.length > MAX_KNOWN_EVIDENCE) {
        return Promise.resolve(
          err(
            new AppError(
              'VALIDATION_FAILED',
              `Invalid evidence ids: at most ${String(MAX_KNOWN_EVIDENCE)} UUIDs`,
              { details: { field: 'evidenceIds' } },
            ),
          ),
        );
      }
      return withBrand(ref, async () =>
        ok(
          wanted.length === 0
            ? []
            : (
                await deps.uow.run(scope(ref.tenantId), (tx) =>
                  tx.evidence.byIds(ref.brandId, wanted),
                )
              ).map((row) => row.id),
        ),
      );
    },

    proposeFinding: (ref, input, actor) =>
      withPlaybook(ref, (playbook) => {
        const now = deps.clock.now();
        const prepared = prepareFinding(input, {
          id: deps.ids.next<'FindingId'>(),
          tenantId: ref.tenantId,
          brandId: ref.brandId,
          createdBy: actor,
          now,
          healthGuard: appliesHealthGuard(playbook),
        });
        if (!prepared.ok) return Promise.resolve(prepared);
        const finding = prepared.value;
        return deps.uow.run(scope(ref.tenantId), async (tx) => {
          const known = await tx.evidence.byIds(ref.brandId, finding.evidenceIds);
          if (known.length !== finding.evidenceIds.length) {
            return err(
              new AppError(
                'VALIDATION_FAILED',
                'Invalid finding: names evidence the brand does not have',
                {
                  details: { field: 'evidenceIds' },
                },
              ),
            );
          }
          await tx.findings.insert(finding);
          await emit(tx, {
            action: 'insight.finding_proposed',
            actor,
            target: { type: 'finding', id: finding.id },
            metadata: {
              findingId: finding.id,
              brandId: finding.brandId,
              kind: finding.kind,
              evidence: finding.evidenceIds.length,
            },
            now,
          });
          return ok({ ...finding, strength: strengthOf(known) });
        });
      }),

    addFindingEvidence: (ref, findingId, evidenceIds, actor) =>
      withBrand(ref, () => {
        const ids = evidenceIdsOf(evidenceIds);
        if (ids === undefined || ids.length === 0 || ids.length > MAX_FINDING_EVIDENCE) {
          return Promise.resolve(
            err(
              new AppError(
                'VALIDATION_FAILED',
                `Invalid finding: 1–${String(MAX_FINDING_EVIDENCE)} evidence ids`,
                {
                  details: { field: 'evidenceIds' },
                },
              ),
            ),
          );
        }
        return deps.uow.run(scope(ref.tenantId), async (tx) => {
          const finding = isUuid(findingId)
            ? await tx.findings.find(ref.brandId, findingId as Finding['id'])
            : undefined;
          if (finding === undefined) return err(notFound('Finding'));
          const merged = new Set([...finding.evidenceIds, ...ids]);
          if (merged.size > MAX_FINDING_EVIDENCE) {
            return err(
              new AppError(
                'VALIDATION_FAILED',
                `Invalid finding: at most ${String(MAX_FINDING_EVIDENCE)} evidence ids`,
                {
                  details: { field: 'evidenceIds' },
                },
              ),
            );
          }
          const known = await tx.evidence.byIds(ref.brandId, ids);
          if (known.length !== ids.length) {
            return err(
              new AppError(
                'VALIDATION_FAILED',
                'Invalid finding: names evidence the brand does not have',
                {
                  details: { field: 'evidenceIds' },
                },
              ),
            );
          }
          const stored = await tx.findings.addEvidence(finding, ids);
          const now = deps.clock.now();
          await emit(tx, {
            action: 'insight.finding_evidence_added',
            actor,
            target: { type: 'finding', id: stored.id },
            metadata: {
              findingId: stored.id,
              brandId: stored.brandId,
              evidence: stored.evidenceIds.length,
            },
            now,
          });
          const [view] = await findingViews(tx, ref.brandId, [stored]);
          /* v8 ignore next -- one finding in, one view out */
          if (view === undefined) throw new Error('A finding view was lost');
          return ok(view);
        });
      }),

    listFindings: (ref, query) =>
      listCheck<readonly FindingView[]>(query.limit) ??
      withBrand(ref, async () =>
        ok(
          await deps.uow.run(scope(ref.tenantId), async (tx) =>
            findingViews(tx, ref.brandId, await tx.findings.list(ref.brandId, query)),
          ),
        ),
      ),

    proposePersona: (ref, input, actor, options) =>
      withPlaybook(ref, (playbook) => {
        const now = deps.clock.now();
        const prepared = preparePersona(input, {
          id: deps.ids.next<'PersonaId'>(),
          tenantId: ref.tenantId,
          brandId: ref.brandId,
          createdBy: actor,
          now,
          playbook,
        });
        if (!prepared.ok) return Promise.resolve(prepared);
        const persona = prepared.value;
        return deps.uow
          .run(scope(ref.tenantId), async (tx) => {
            const findings = await tx.findings.byIds(ref.brandId, persona.findingIds);
            const misfit = checkFindingsFit(persona, findings);
            if (misfit !== undefined) return err(misfit);
            await tx.personas.insert(persona);
            await emit(tx, {
              action: 'insight.persona_proposed',
              actor,
              target: { type: 'persona', id: persona.id },
              metadata: {
                ...personaIds(persona),
                audience: persona.audience,
                leadGoal: persona.leadGoal,
                findings: persona.findingIds.length,
              },
              now,
            });
            if (!options.submit) return ok(await oneView(tx, persona));
            const submitted = await openConfirmation(tx, persona, actor, now);
            // Refusing to submit (stale evidence) refuses the proposal too: nothing is half-saved.
            if (!submitted.ok) throw submitted.error;
            return submitted;
          })
          .catch((error: unknown) => {
            if (error instanceof AppError && error.code === 'CONFLICT') return err(error);
            throw error;
          });
      }),

    submitPersona: (ref, personaId, actor) =>
      withBrand(ref, () =>
        deps.uow.run(scope(ref.tenantId), async (tx) => {
          const persona = await lockPersona(tx, ref, personaId);
          if (persona === undefined) return err(notFound('Persona'));
          return openConfirmation(tx, persona, actor, deps.clock.now());
        }),
      ),

    decidePersona: (ref, personaId, decision, userId, note) =>
      deps.uow.run(scope(ref.tenantId, userId), async (tx) => {
        const persona = await lockPersona(tx, ref, personaId);
        if (persona === undefined) return err(notFound('Persona'));
        const now = deps.clock.now();
        const decided = decidePersona(persona, decision, userId, now);
        if (!decided.ok) return decided;
        /* v8 ignore next 3 -- a pending persona always has its request (domain rule and CHECK) */
        if (persona.openApprovalId === null) {
          throw new Error(`Persona ${persona.id} is pending without an approval`);
        }
        const gated = await tx.gate.decide({
          approvalId: persona.openApprovalId,
          decision,
          by: userId,
          note,
        });
        if (!gated.ok) return gated;
        const stored = await tx.personas.update(decided.value);
        const action =
          stored.status === 'confirmed'
            ? 'insight.persona_confirmed'
            : stored.status === 'rejected'
              ? 'insight.persona_rejected'
              : 'insight.persona_retired';
        await emit(tx, {
          action,
          actor: { type: 'user', id: userId },
          target: { type: 'persona', id: stored.id },
          metadata: {
            ...personaIds(stored),
            approvalId: persona.openApprovalId,
            from: persona.status,
            to: stored.status,
          },
          now,
        });
        return ok(await oneView(tx, stored));
      }),

    recordPlannerExport: (ref, input, actor) =>
      withBrand(ref, () => {
        const now = deps.clock.now();
        const today = bangkokDate(now);
        const approvalId = deps.ids.next<'ApprovalId'>();
        const prepared = preparePlannerExport(input, {
          id: deps.ids.next<'PlannerExportId'>(),
          tenantId: ref.tenantId,
          brandId: ref.brandId,
          approvalId,
          requestedBy: actor,
          today,
          now,
        });
        if (!prepared.ok) return Promise.resolve(prepared);
        const plannerExport = prepared.value;
        // The evidence its approval will record must be valid now, not only when approved.
        const evidence = prepareEvidence(plannerEvidenceInput(plannerExport), {
          id: deps.ids.next<'EvidenceId'>(),
          tenantId: ref.tenantId,
          brandId: ref.brandId,
          recordedBy: actor,
          today,
          now,
          viaPlannerExport: true,
        });
        if (!evidence.ok) return Promise.resolve(evidence);
        return deps.uow.run(scope(ref.tenantId), async (tx) => {
          if ((await tx.plannerExports.countPending(ref.brandId)) >= MAX_PENDING_PLANNER_EXPORTS) {
            return err(
              new AppError(
                'CONFLICT',
                `At most ${String(MAX_PENDING_PLANNER_EXPORTS)} Keyword Planner exports wait for a decision at once`,
                { details: { reason: 'too_many_pending', limit: MAX_PENDING_PLANNER_EXPORTS } },
              ),
            );
          }
          // Opened before the export points at it (foreign key); a failure rolls everything back.
          expectOk(
            await tx.plannerGate.open({
              approvalId,
              plannerExport,
              requestedBy: actor,
              summary: plannerSummary(plannerExport),
            }),
          );
          await tx.plannerExports.insert(plannerExport);
          await emit(tx, {
            action: 'insight.planner_export_submitted',
            actor,
            target: { type: 'planner_export', id: plannerExport.id },
            metadata: { ...plannerSummary(plannerExport), approvalId },
            now,
          });
          return ok(plannerExport);
        });
      }),

    listPlannerExports: (ref, query) =>
      listCheck<readonly PlannerExport[]>(query.limit) ??
      withBrand(ref, async () =>
        ok(
          await deps.uow.run(scope(ref.tenantId), (tx) =>
            tx.plannerExports.list(ref.brandId, query.limit),
          ),
        ),
      ),

    getPlannerExport: (ref, exportId) =>
      withBrand(ref, () =>
        deps.uow.run(scope(ref.tenantId), async (tx) => {
          const plannerExport = await lockPlannerExport(tx, ref, exportId, false);
          if (plannerExport === undefined) return err(notFound('Keyword Planner export'));
          return ok({ ...plannerExport, rows: await tx.plannerExports.rows(plannerExport.id) });
        }),
      ),

    decidePlannerExport: (ref, exportId, decision, userId, note) =>
      deps.uow.run(scope(ref.tenantId, userId), async (tx) => {
        const plannerExport = await lockPlannerExport(tx, ref, exportId, true);
        if (plannerExport === undefined) return err(notFound('Keyword Planner export'));
        const now = deps.clock.now();
        const by: Actor = { type: 'user', id: userId };
        let evidence: Evidence | null = null;
        if (decision === 'approve' && plannerExport.status === 'pending_approval') {
          const prepared = prepareEvidence(plannerEvidenceInput(plannerExport), {
            id: deps.ids.next<'EvidenceId'>(),
            tenantId: ref.tenantId,
            brandId: ref.brandId,
            recordedBy: by,
            today: bangkokDate(now),
            now,
            viaPlannerExport: true,
          });
          if (!prepared.ok) return prepared;
          evidence = prepared.value;
        }
        const decided = decidePlannerExport(
          plannerExport,
          decision,
          userId,
          evidence?.id ?? null,
          now,
        );
        if (!decided.ok) return decided;
        /* v8 ignore next 3 -- a pending export always has its request (domain rule and CHECK) */
        if (plannerExport.openApprovalId === null) {
          throw new Error(`Planner export ${plannerExport.id} is pending without an approval`);
        }
        const gated = await tx.plannerGate.decide({
          approvalId: plannerExport.openApprovalId,
          decision,
          by: userId,
          note,
        });
        if (!gated.ok) return gated;
        if (evidence !== null) {
          await tx.evidence.insert(evidence);
          await emit(tx, {
            action: 'insight.evidence_recorded',
            actor: by,
            target: { type: 'evidence', id: evidence.id },
            metadata: {
              evidenceId: evidence.id,
              brandId: evidence.brandId,
              sourceType: evidence.sourceType,
              method: evidence.method,
              redactedItems: evidence.redactedItems,
            },
            now,
          });
        }
        const stored = await tx.plannerExports.update(decided.value);
        await emit(tx, {
          action:
            stored.status === 'approved'
              ? 'insight.planner_export_approved'
              : 'insight.planner_export_rejected',
          actor: by,
          target: { type: 'planner_export', id: stored.id },
          metadata: {
            ...plannerSummary(stored),
            approvalId: plannerExport.openApprovalId,
            ...(stored.evidenceId !== null && { evidenceId: stored.evidenceId }),
          },
          now,
        });
        return ok({ ...stored, rows: await tx.plannerExports.rows(stored.id) });
      }),

    plannerVolumes: (ref, queries) => {
      const keys = [...new Set(queries.map(queryKey))].filter((key) => key !== '');
      if (keys.length > MAX_PLANNER_ROWS) {
        return Promise.resolve(
          err(
            new AppError(
              'VALIDATION_FAILED',
              `Invalid queries: at most ${String(MAX_PLANNER_ROWS)}`,
              { details: { field: 'queries' } },
            ),
          ),
        );
      }
      const since = addDays(bangkokDate(deps.clock.now()), -MAX_EVIDENCE_AGE_DAYS);
      return withBrand(ref, async () =>
        ok(
          keys.length === 0
            ? []
            : await deps.uow.run(scope(ref.tenantId), (tx) =>
                tx.plannerExports.volumes(ref.brandId, keys, since),
              ),
        ),
      );
    },

    retirePersona: (ref, personaId, actor) =>
      withBrand(ref, () =>
        deps.uow.run(scope(ref.tenantId), async (tx) => {
          const persona = await lockPersona(tx, ref, personaId);
          if (persona === undefined) return err(notFound('Persona'));
          const now = deps.clock.now();
          const retired = retirePersona(persona, now);
          if (!retired.ok) return retired;
          const stored = await tx.personas.update(retired.value);
          await emit(tx, {
            action: 'insight.persona_retired',
            actor,
            target: { type: 'persona', id: stored.id },
            metadata: { ...personaIds(stored), from: persona.status, to: stored.status },
            now,
          });
          return ok(await oneView(tx, stored));
        }),
      ),

    getPersona: (ref, personaId) =>
      withBrand(ref, () =>
        deps.uow.run(scope(ref.tenantId), async (tx) => {
          const persona = isUuid(personaId)
            ? await tx.personas.find(ref.brandId, personaId as PersonaId, false)
            : undefined;
          return persona === undefined ? err(notFound('Persona')) : ok(await oneView(tx, persona));
        }),
      ),

    listPersonas: (ref, query) =>
      listCheck<readonly PersonaView[]>(query.limit) ??
      withBrand(ref, async () =>
        ok(
          await deps.uow.run(scope(ref.tenantId), async (tx) =>
            personaViews(tx, ref.brandId, await tx.personas.list(ref.brandId, query)),
          ),
        ),
      ),

    async personaUse(ref, personaId) {
      if (!isUuid(personaId)) return { usable: false, status: 'not_found' };
      const persona = await deps.uow.run(scope(ref.tenantId), (tx) =>
        tx.personas.find(ref.brandId, personaId as PersonaId, false),
      );
      if (persona === undefined) return { usable: false, status: 'not_found' };
      return isUsable(persona)
        ? { usable: true, name: persona.name, audience: persona.audience }
        : { usable: false, status: persona.status };
    },

    async recheckTenant(tenantId) {
      const now = deps.clock.now();
      const today = bangkokDate(now);
      return deps.uow.run(scope(tenantId), async (tx) => {
        const personas = await tx.personas.confirmedForRecheck(MAX_RECHECK_PERSONAS);
        let stale = 0;
        const brands = [...new Set(personas.map((persona) => persona.brandId))];
        for (const brandId of brands) {
          const views = await personaViews(
            tx,
            brandId,
            personas.filter((persona) => persona.brandId === brandId),
          );
          for (const view of views) {
            const locked = await tx.personas.find(brandId, view.id, true);
            if (locked === undefined) continue;
            const checked = recheckPersona(locked, view.strength.newestObservedOn, today, now);
            if (checked === undefined) continue;
            const stored = await tx.personas.update(checked);
            stale += 1;
            await emit(tx, {
              action: 'insight.persona_stale',
              actor: RECHECKER,
              target: { type: 'persona', id: stored.id },
              metadata: {
                ...personaIds(stored),
                newestObservedOn: view.strength.newestObservedOn,
              },
              now,
            });
          }
        }
        return { checked: personas.length, stale };
      });
    },

    async listRecheckTenants(after) {
      if (deps.tenants === undefined) {
        throw new Error('The insight tenant directory is not configured');
      }
      const tenantIds = await deps.tenants.withConfirmedPersonas({
        ...(after !== undefined && { after }),
        limit: INSIGHT_TENANT_PAGE,
      });
      const last = tenantIds.at(-1);
      return tenantIds.length >= INSIGHT_TENANT_PAGE && last !== undefined
        ? { tenantIds, next: last }
        : { tenantIds };
    },
  };
}
