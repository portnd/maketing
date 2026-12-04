import { appliesHealthGuard, type ResolvedPlaybook } from '@agency-os/onboarding/contract';
import {
  err,
  expectOk,
  ok,
  type AppError,
  type JsonObject,
  type Result,
  type UserId,
} from '@agency-os/kernel';
import { createHash } from 'node:crypto';
import { bangkokDate, invalid, pickOne, type Actor } from '../domain/common.js';
import {
  assembleDossier,
  DOSSIER_THRESHOLDS,
  uncoveredAudiences,
  type DossierCheckId,
  type DossierInputs,
  type ResearchDossier,
} from '../domain/dossier.js';
import { checkWaiver } from '../domain/performance.js';
import {
  applyProgramCommand,
  canRecordResearch,
  PROGRAM_PROMPTS,
  PROGRAM_REOPEN_REASONS,
  type ProgramAction,
  type ProgramCommand,
  type ProgramMove,
  type ResearchProgram,
} from '../domain/program.js';
import { validateScope, type ResearchScope, type ResearchScopeInput } from '../domain/scope.js';
import { captureBaseline } from './baseline.js';
import {
  conflictOf,
  emit,
  ensureProgram,
  INSIGHT_PAGE,
  researchClosed,
  scopeOf,
  withBrand,
  withPlaybook,
  withProgram,
  type WebDependencies,
} from './context.js';
import type { BrandRef, CollectorStatus, LaunchTransaction, ResearchPersona } from './ports.js';
import {
  geoState,
  latestMeasured,
  rankAll,
  rankedKeywords,
  readSnapshot,
  type ResearchSnapshot,
} from './reads.js';

/** Excerpts the dossier's personal-data check reads (the newest). */
export const DOSSIER_EXCERPTS = 200;

/** Where research stands on the way to approval (cheap counts, not the full checks). */
export interface ProgressItem {
  readonly check: DossierCheckId;
  readonly done: boolean;
  readonly have: number;
  readonly need: number;
}

export interface CollectorView {
  readonly name: 'keyword_planner' | 'youtube' | 'pagespeed';
  readonly state: CollectorStatus['state'];
  readonly reason?: string;
}

/** What `get_research_program` answers: the stage, the scope, what is missing and what to do. */
export interface ResearchProgramView {
  /** Null until the first research write or scope save creates it. */
  readonly program: ResearchProgram | null;
  readonly scope: ResearchScope | null;
  readonly next: {
    /** The MCP prompt for this stage's work, or null when it waits on a person. */
    readonly prompt: string | null;
    readonly waitingOn: 'research_approval' | null;
  };
  readonly progress: readonly ProgressItem[];
  readonly collectors: readonly CollectorView[];
}

export interface ResearchProgramService {
  getProgram(ref: BrandRef): Promise<Result<ResearchProgramView, AppError>>;
  /** Saves a new scope version with its baseline; creates the program on the first save. */
  saveScope(
    ref: BrandRef,
    input: ResearchScopeInput,
    actor: Actor,
  ): Promise<Result<ResearchProgramView, AppError>>;
  dossier(ref: BrandRef): Promise<Result<ResearchDossier, AppError>>;
  /** Stores the dossier exactly as assembled and opens the research gate (every check passes). */
  submit(ref: BrandRef, actor: Actor): Promise<Result<ResearchProgramView, AppError>>;
  decide(
    ref: BrandRef,
    decision: 'approve' | 'reject',
    userId: UserId,
    note?: string,
  ): Promise<Result<ResearchProgramView, AppError>>;
  reopen(
    ref: BrandRef,
    reason: string,
    actor: Actor,
  ): Promise<Result<ResearchProgramView, AppError>>;
  setPerformanceWaiver(
    ref: BrandRef,
    reason: string | null,
    actor: Actor,
  ): Promise<Result<ResearchProgramView, AppError>>;
}

const PROGRAM_EVENTS: Readonly<Record<Exclude<ProgramAction, 'created'>, string>> = {
  submitted: 'web.research_submitted',
  approved: 'web.research_approved',
  rejected: 'web.research_rejected',
  reopened: 'web.research_reopened',
};

const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

/** The dossier as stored JSON: plain values only (no dates or undefined), deterministic. */
const toJson = (dossier: ResearchDossier) => JSON.parse(JSON.stringify(dossier)) as JsonObject;

/**
 * Brand research programs (ADR 0047): the scope, the Research Dossier, its one approval gate and
 * the performance waiver. Every engine builds on the approved dossier.
 */
export function createResearchProgramService(deps: WebDependencies): ResearchProgramService {
  async function persistMove(
    tx: LaunchTransaction,
    move: ProgramMove,
    actor: Actor,
    now: Date,
  ): Promise<ResearchProgram> {
    const stored = await tx.programs.update(move.program);
    /* v8 ignore next 3 -- creation is recorded by ensureProgram, never through a command */
    if (move.change.action === 'created') {
      throw new Error('A program is created by ensureProgram');
    }
    await emit(tx, {
      action: PROGRAM_EVENTS[move.change.action],
      actor,
      target: { type: 'research_program', id: stored.id },
      metadata: {
        programId: stored.id,
        brandId: stored.brandId,
        from: move.change.from,
        to: move.change.to,
        approvalId: move.change.approvalId,
        reason: move.change.reason,
        submittedDossierVersion: stored.submittedDossierVersion,
        approvedDossierVersion: stored.approvedDossierVersion,
      },
      now,
    });
    return stored;
  }

  function collectors(lastKeyMode: string | null): CollectorView[] {
    const view = (name: CollectorView['name'], status: CollectorStatus): CollectorView => ({
      name,
      state: status.state,
      ...(status.state === 'not_configured' && { reason: status.reason }),
    });
    return [
      view('keyword_planner', deps.keywordPlanner.status),
      view('youtube', deps.youtube.status),
      {
        name: 'pagespeed',
        state: 'ready',
        ...(lastKeyMode !== null && { reason: `last run ${lastKeyMode}` }),
      },
    ];
  }

  const readCurrent = (ref: BrandRef): Promise<ResearchSnapshot> =>
    deps.uow.run(scopeOf(ref.tenantId), async (tx) =>
      readSnapshot(tx, (await tx.programs.find(ref.brandId, false)) ?? null),
    );

  async function view(ref: BrandRef): Promise<Result<ResearchProgramView, AppError>> {
    const snapshot = await readCurrent(ref);
    const { program, scope } = snapshot;
    const [evidence, personas] = [
      await deps.research.evidenceSummary(ref),
      await deps.research.personas(ref, INSIGHT_PAGE),
    ];
    const geo = geoState(snapshot, deps.clock.now());
    const competitorsWithGaps = new Set(snapshot.gaps.map((gap) => gap.competitorId)).size;
    const active = snapshot.opportunities.filter((row) => row.status === 'active').length;
    const types = evidence.bySourceType.filter((row) => row.count > 0).length;
    const missingPersonas =
      scope === null ? 1 : uncoveredAudiences(scope.audiences, personas).length;
    const performanceDone =
      latestMeasured(snapshot) !== null ||
      (program?.performanceWaiver ?? null) !== null ||
      (scope !== null && scope.currentSiteUrl === null);
    const item = (check: DossierCheckId, have: number, need: number, done = have >= need) => ({
      check,
      done,
      have,
      need,
    });
    const progress: ProgressItem[] = [
      item('scope_complete', program?.scopeVersion ?? 0, 1),
      item(
        'evidence_volume',
        evidence.total,
        DOSSIER_THRESHOLDS.minEvidence,
        evidence.total >= DOSSIER_THRESHOLDS.minEvidence &&
          types >= DOSSIER_THRESHOLDS.minEvidenceSourceTypes,
      ),
      item('personas_per_audience', missingPersonas === 0 ? 1 : 0, 1),
      item('keyword_universe', snapshot.keywords.length, DOSSIER_THRESHOLDS.minKeywords),
      item('competitor_gaps', competitorsWithGaps, DOSSIER_THRESHOLDS.minCompetitors),
      item('opportunities_ranked', active, DOSSIER_THRESHOLDS.minOpportunities),
      item(
        'geo_baseline',
        geo.summary.answeredQuestions,
        DOSSIER_THRESHOLDS.minGeoQuestions,
        geo.summary.answeredQuestions >= DOSSIER_THRESHOLDS.minGeoQuestions &&
          geo.summary.assistantsCovered >= DOSSIER_THRESHOLDS.minGeoAssistants &&
          geo.baseline !== null,
      ),
      item('performance_baseline', performanceDone ? 1 : 0, 1),
    ];
    const stage = program?.stage ?? 'collecting';
    return ok({
      program,
      scope,
      next: {
        prompt: PROGRAM_PROMPTS[stage],
        waitingOn: stage === 'submitted' ? 'research_approval' : null,
      },
      progress,
      collectors: collectors(
        snapshot.runs.find((run) => run.measurement !== null)?.measurement?.keyMode ?? null,
      ),
    });
  }

  async function assemble(ref: BrandRef, playbook: ResolvedPlaybook): Promise<ResearchDossier> {
    const snapshot = await readCurrent(ref);
    const { views } = await rankedKeywords(deps, ref, snapshot.keywords);
    const [evidence, excerpts, findings, personas] = [
      await deps.research.evidenceSummary(ref),
      await deps.research.recentExcerpts(ref, DOSSIER_EXCERPTS),
      await deps.research.findings(ref, INSIGHT_PAGE),
      await deps.research.personas(ref, INSIGHT_PAGE),
    ];
    const { ranked, gapRows } = rankAll(snapshot, views, personas);
    const geo = geoState(snapshot, deps.clock.now());
    const measured = latestMeasured(snapshot);
    const measurement = measured?.measurement ?? null;
    const gapsPer = new Map<string, number>();
    for (const gap of snapshot.gaps) {
      gapsPer.set(gap.competitorId, (gapsPer.get(gap.competitorId) ?? 0) + 1);
    }
    const { program, scope } = snapshot;
    const inputs: DossierInputs = {
      healthGuard: appliesHealthGuard(playbook),
      programId: program?.id ?? null,
      brandId: ref.brandId,
      stage: program?.stage ?? 'collecting',
      generatedAt: deps.clock.now().toISOString(),
      scope:
        scope === null
          ? null
          : {
              version: scope.version,
              goals: scope.goals,
              audiences: scope.audiences,
              currentSiteUrl: scope.currentSiteUrl,
              constraints: scope.constraints,
              baseline: scope.baseline,
            },
      evidence,
      evidenceExcerpts: excerpts,
      findings: findings.map((finding) => ({
        id: finding.id,
        kind: finding.kind,
        audience: finding.audience,
        statement: finding.statement,
        strength: finding.strength.label,
        evidence: finding.strength.evidence,
        sourceTypes: finding.strength.sourceTypes,
        evidenceIds: finding.evidenceIds,
      })),
      personas: personas.map((persona: ResearchPersona) => ({ ...persona })),
      keywords: views.map((keyword) => ({
        id: keyword.id,
        query: keyword.query,
        language: keyword.language,
        intent: keyword.intent,
        cluster: keyword.cluster,
        source: keyword.source,
        volume: keyword.volume,
        evidenceId: keyword.evidenceId,
        mentionsHealth: keyword.mentionsHealth,
        ranking: keyword.ranking,
        plannerExport: keyword.plannerExport,
      })),
      competitors: snapshot.competitors.map((competitor) => ({
        id: competitor.id,
        name: competitor.name,
        siteUrl: competitor.siteUrl,
        gaps: gapsPer.get(competitor.id) ?? 0,
      })),
      gaps: gapRows,
      gapNotes: snapshot.gaps.flatMap((gap) => gap.note ?? []),
      opportunities: ranked.map((row) => ({
        id: row.id,
        title: row.title,
        cluster: row.cluster,
        intent: row.intent,
        audience: row.audience,
        format: row.format,
        angle: row.angle,
        status: row.status,
        exclusionReason: row.exclusionReason,
        alternativeAngle: row.alternativeAngle,
        keywordIds: row.keywordIds,
        personaIds: row.personaIds,
        evidenceIds: row.evidenceIds,
        contentItemId: row.contentItemId,
        scoring: row.scoring,
      })),
      geo: {
        summary: geo.summary,
        baseline:
          geo.baseline === null
            ? null
            : { capturedOn: geo.baseline.capturedOn, summary: geo.baseline.summary },
        comparison: geo.comparison,
      },
      performance: {
        run:
          measured === null || measurement === null
            ? null
            : {
                url: measured.url,
                strategy: measured.strategy,
                measuredOn: bangkokDate(measurement.analysedAt),
                scores: measurement.scores,
                lab: measurement.lab,
                field: measurement.field,
              },
        waiver: program?.performanceWaiver ?? null,
      },
    };
    return assembleDossier(inputs);
  }

  /** A command on the locked program, persisted with audit and outbox. */
  function move(
    ref: BrandRef,
    command: ProgramCommand,
    actor: Actor,
  ): Promise<Result<ResearchProgramView, AppError>> {
    return withBrand(deps, ref, async () => {
      const moved = await withProgram(deps, ref, { forUpdate: true }, async (tx, program) => {
        const result = applyProgramCommand(program, command);
        if (!result.ok) return result;
        return ok(await persistMove(tx, result.value, actor, deps.clock.now()));
      });
      return moved.ok ? view(ref) : moved;
    });
  }

  return {
    getProgram: (ref) => withBrand(deps, ref, () => view(ref)),

    saveScope: (ref, input, actor) =>
      withPlaybook(deps, ref, async (playbook) => {
        const fields = validateScope(input, playbook);
        if (!fields.ok) return fields;
        const baseline = await captureBaseline(deps, ref);
        const saved = await deps.uow.run(scopeOf(ref.tenantId), async (tx) => {
          const program = await ensureProgram(deps, tx, ref, actor);
          if (!canRecordResearch(program)) {
            return err(
              conflictOf('The research scope can change only while research is collecting', {
                reason: 'scope_locked',
                stage: program.stage,
              }),
            );
          }
          const now = deps.clock.now();
          const version = program.scopeVersion + 1;
          const scope: ResearchScope = {
            id: deps.ids.next<'ResearchScopeId'>(),
            tenantId: ref.tenantId,
            programId: program.id,
            version,
            ...fields.value,
            baseline,
            createdBy: actor,
            createdAt: now,
          };
          await tx.scopes.insert(scope);
          const stored = await tx.programs.update({ ...program, scopeVersion: version });
          await emit(tx, {
            action: 'web.research_scope_saved',
            actor,
            target: { type: 'research_program', id: stored.id },
            metadata: {
              programId: stored.id,
              brandId: stored.brandId,
              version,
              goals: scope.goals.length,
              audiences: scope.audiences.map((audience) => audience.audience),
            },
            now,
          });
          return ok(stored);
        });
        return saved.ok ? view(ref) : saved;
      }),

    dossier: (ref) =>
      withPlaybook(deps, ref, async (playbook) => ok(await assemble(ref, playbook))),

    submit: (ref, actor) =>
      withPlaybook(deps, ref, async (playbook) => {
        const dossier = await assemble(ref, playbook);
        if (!dossier.passed) {
          return err(
            conflictOf('The Research Dossier does not pass its quality checks yet', {
              reason: 'dossier_checks_failed',
              failing: dossier.checks.filter((row) => !row.pass).map((row) => row.id),
            }),
          );
        }
        const content = toJson(dossier);
        const digest = sha256(JSON.stringify(content));
        const submitted = await withProgram(deps, ref, { forUpdate: true }, async (tx, program) => {
          const now = deps.clock.now();
          const approvalId = deps.ids.next<'ApprovalId'>();
          const version = (await tx.dossiers.latestVersion(program.id)) + 1;
          const result = applyProgramCommand(program, {
            type: 'submit',
            approvalId,
            dossierVersion: version,
          });
          if (!result.ok) return result;
          await tx.dossiers.insert(program.id, deps.ids.next<'ResearchDossierId'>(), {
            version,
            sha256: digest,
            content,
            createdBy: actor,
            createdAt: now,
          });
          expectOk(
            await tx.gate.open({
              approvalId,
              programId: program.id,
              requestedBy: actor,
              summary: {
                programId: program.id,
                brandId: program.brandId,
                dossierVersion: version,
                sha256: digest,
                checks: dossier.checks.length,
                keywords: dossier.keywords.length,
                opportunities: dossier.opportunities.length,
              },
            }),
          );
          return ok(await persistMove(tx, result.value, actor, now));
        });
        return submitted.ok ? view(ref) : submitted;
      }),

    decide: (ref, decision, userId, note) =>
      withBrand(deps, ref, async () => {
        const decided = await withProgram(
          deps,
          ref,
          { forUpdate: true, userId },
          async (tx, program) => {
            const result = applyProgramCommand(program, { type: 'decide', decision });
            if (!result.ok) return result;
            /* v8 ignore next 3 -- an open gate always has its approval (domain rule and CHECK) */
            if (program.openApprovalId === null) {
              throw new Error(
                `Research program ${program.id} has an open gate without an approval`,
              );
            }
            const gated = await tx.gate.decide({
              approvalId: program.openApprovalId,
              decision,
              by: userId,
              note,
            });
            if (!gated.ok) return gated;
            return ok(
              await persistMove(tx, result.value, { type: 'user', id: userId }, deps.clock.now()),
            );
          },
        );
        return decided.ok ? view(ref) : decided;
      }),

    reopen: (ref, reason, actor) => {
      const picked = pickOne(PROGRAM_REOPEN_REASONS, reason);
      if (picked === undefined) {
        return Promise.resolve(err(invalid('reopen', 'reason', 'a listed reason')));
      }
      return move(ref, { type: 'reopen', reason: picked }, actor);
    },

    setPerformanceWaiver: (ref, reason, actor) =>
      withBrand(deps, ref, async () => {
        let waiver: string | null = null;
        if (reason !== null) {
          const checked = checkWaiver(reason);
          if (!checked.ok) return checked;
          waiver = checked.value;
        }
        const saved = await deps.uow.run(scopeOf(ref.tenantId), async (tx) => {
          const program = await ensureProgram(deps, tx, ref, actor);
          if (!canRecordResearch(program)) return err(researchClosed(program));
          const now = deps.clock.now();
          const stored = await tx.programs.update({ ...program, performanceWaiver: waiver });
          await emit(tx, {
            action:
              waiver === null
                ? 'web.research_performance_waiver_cleared'
                : 'web.research_performance_waived',
            actor,
            target: { type: 'research_program', id: stored.id },
            metadata: { programId: stored.id, brandId: stored.brandId },
            now,
          });
          return ok(stored);
        });
        return saved.ok ? view(ref) : saved;
      }),
  };
}
