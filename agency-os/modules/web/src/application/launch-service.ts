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
import {
  BASELINE_WINDOWS,
  baselineRange,
  baselineWindow,
  validateBrief,
  type Baseline,
  type LaunchBrief,
  type LaunchBriefInput,
} from '../domain/brief.js';
import {
  addDays,
  bangkokDate,
  boundedLine,
  cleanLine,
  invalid,
  pickOne,
  type Actor,
} from '../domain/common.js';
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
  applyStageCommand,
  canEditBrief,
  canRecordResearch,
  isLocked,
  newLaunchProject,
  nextStage,
  REOPEN_REASONS,
  REOPEN_TARGETS,
  STAGE_PROMPTS,
  type Gate,
  type LaunchProject,
  type LaunchStage,
  type StageAction,
  type StageCommand,
  type StageMove,
} from '../domain/stage.js';
import {
  conflictOf,
  emit,
  INSIGHT_PAGE,
  noProject,
  researchClosed,
  scopeOf,
  withBrand,
  withProject,
  type WebDependencies,
} from './context.js';
import type {
  BrandRef,
  CollectorStatus,
  LaunchTransaction,
  ResearchPersona,
  StageChangeRecord,
} from './ports.js';
import { geoState, latestMeasured, rankAll, rankedKeywords, readSnapshot } from './reads.js';

/** Stage changes a project view shows at most (oldest first). */
export const MAX_HISTORY = 200;
/** Excerpts the dossier's personal-data check reads (the newest). */
export const DOSSIER_EXCERPTS = 200;
/** Search Console queries a baseline window reads at most for its page-one count. */
export const BASELINE_QUERIES = 5_000;
export const MAX_NOTE_CHARS = 500;

/** Where a launch stands on the way to the research gates (cheap counts, not the full checks). */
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

/** What `get_launch_project` answers: the stage, what is missing and what to do next. */
export interface LaunchProjectView {
  readonly project: LaunchProject;
  readonly brief: LaunchBrief | null;
  readonly history: readonly StageChangeRecord[];
  readonly next: {
    readonly stage: LaunchStage | null;
    readonly locked: boolean;
    /** The MCP prompt for this stage's work, or null when it waits on a person. */
    readonly prompt: string | null;
    readonly waitingOn: 'research_approval' | 'client_confirmation' | null;
  };
  readonly progress: readonly ProgressItem[];
  readonly collectors: readonly CollectorView[];
}

export interface LaunchService {
  getProject(ref: BrandRef): Promise<Result<LaunchProjectView, AppError>>;
  /** Saves a new brief version with its baseline; creates the project on the first save. */
  saveIntake(
    ref: BrandRef,
    input: LaunchBriefInput,
    actor: Actor,
  ): Promise<Result<LaunchProjectView, AppError>>;
  approveIntake(ref: BrandRef, actor: Actor): Promise<Result<LaunchProjectView, AppError>>;
  reopen(
    ref: BrandRef,
    command: { readonly to: string; readonly reason: string; readonly note?: string | undefined },
    actor: Actor,
  ): Promise<Result<LaunchProjectView, AppError>>;
  startStrategy(ref: BrandRef, actor: Actor): Promise<Result<LaunchProjectView, AppError>>;
  dossier(ref: BrandRef): Promise<Result<ResearchDossier, AppError>>;
  submitResearch(ref: BrandRef, actor: Actor): Promise<Result<LaunchProjectView, AppError>>;
  submitPersonas(ref: BrandRef, actor: Actor): Promise<Result<LaunchProjectView, AppError>>;
  decideGate(
    ref: BrandRef,
    gate: Gate,
    decision: 'approve' | 'reject',
    userId: UserId,
    note?: string,
  ): Promise<Result<LaunchProjectView, AppError>>;
  setPerformanceWaiver(
    ref: BrandRef,
    reason: string | null,
    actor: Actor,
  ): Promise<Result<LaunchProjectView, AppError>>;
}

const STAGE_EVENTS: Readonly<Record<StageAction, string>> = {
  created: 'web.launch_created',
  intake_approved: 'web.launch_intake_approved',
  gate_submitted: 'web.launch_gate_submitted',
  gate_approved: 'web.launch_gate_approved',
  gate_rejected: 'web.launch_gate_rejected',
  strategy_started: 'web.launch_strategy_started',
  reopened: 'web.launch_reopened',
};

const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

/** The dossier as stored JSON: plain values only (no dates or undefined), deterministic. */
const toJson = (dossier: ResearchDossier) => JSON.parse(JSON.stringify(dossier)) as JsonObject;

function personasMissing(missing: readonly string[]): AppError {
  return conflictOf('Every targeted audience needs a confirmed persona first', {
    reason: 'personas_not_confirmed',
    missing: [...missing],
  });
}

/** Launch projects (ADR 0044): intake, the stage machine, the research gates and the dossier. */
export function createLaunchService(deps: WebDependencies): LaunchService {
  async function persistMove(
    tx: LaunchTransaction,
    move: StageMove,
    actor: Actor,
    now: Date,
    note: string | null = null,
  ): Promise<LaunchProject> {
    const stored = await tx.launches.update(move.project);
    await tx.launches.recordChange({
      id: deps.ids.next<'StageChangeId'>(),
      projectId: stored.id,
      ...move.change,
      note,
      actor,
      occurredAt: now,
    });
    await emit(tx, {
      action: STAGE_EVENTS[move.change.action],
      actor,
      target: { type: 'launch_project', id: stored.id },
      metadata: {
        projectId: stored.id,
        brandId: stored.brandId,
        from: move.change.from,
        to: move.change.to,
        gate: move.change.gate,
        approvalId: move.change.approvalId,
        reason: move.change.reason,
      },
      now,
    });
    return stored;
  }

  async function captureBaseline(ref: BrandRef): Promise<Baseline> {
    const now = deps.clock.now();
    const through = addDays(bangkokDate(now), -1);
    const windows = [];
    for (const days of BASELINE_WINDOWS) {
      const range = baselineRange(days, through);
      const totals = await deps.analytics.windowTotals(ref, range);
      const positions = await deps.analytics.queryRankings(ref, range, {
        limit: BASELINE_QUERIES,
      });
      windows.push(baselineWindow(days, through, { ...totals, queryPositions: positions }));
    }
    return {
      capturedAt: now.toISOString(),
      through,
      searchConsoleSyncedThrough: await deps.analytics.searchConsoleSyncedThrough(ref),
      windows,
    };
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

  async function view(ref: BrandRef): Promise<Result<LaunchProjectView, AppError>> {
    const read = await deps.uow.run(scopeOf(ref.tenantId), async (tx) => {
      const project = await tx.launches.find(ref.brandId, false);
      if (project === undefined) return undefined;
      return {
        snapshot: await readSnapshot(tx, project),
        history: await tx.launches.changes(project.id, MAX_HISTORY),
      };
    });
    if (read === undefined) return err(noProject());
    const { snapshot, history } = read;
    const { project, brief } = snapshot;
    const [evidence, personas] = [
      await deps.research.evidenceSummary(ref),
      await deps.research.personas(ref, INSIGHT_PAGE),
    ];
    const geo = geoState(snapshot, deps.clock.now());
    const competitorsWithGaps = new Set(snapshot.gaps.map((gap) => gap.competitorId)).size;
    const active = snapshot.opportunities.filter((row) => row.status === 'active').length;
    const types = evidence.bySourceType.filter((row) => row.count > 0).length;
    const missingPersonas =
      brief === null ? 1 : uncoveredAudiences(brief.audiences, personas).length;
    const performanceDone =
      latestMeasured(snapshot) !== null ||
      project.performanceWaiver !== null ||
      (brief !== null && brief.currentSiteUrl === null);
    const item = (check: DossierCheckId, have: number, need: number, done = have >= need) => ({
      check,
      done,
      have,
      need,
    });
    const progress: ProgressItem[] = [
      item('brief_complete', project.briefVersion, 1),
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
    const following = nextStage(project.stage);
    return ok({
      project,
      brief,
      history,
      next: {
        stage: following,
        locked: following !== null && isLocked(following),
        prompt: project.openGate === null ? STAGE_PROMPTS[project.stage] : null,
        waitingOn:
          project.openGate === 'research_approved'
            ? 'research_approval'
            : project.openGate === 'personas_confirmed'
              ? 'client_confirmation'
              : null,
      },
      progress,
      collectors: collectors(
        snapshot.runs.find((run) => run.measurement !== null)?.measurement?.keyMode ?? null,
      ),
    });
  }

  async function assemble(ref: BrandRef): Promise<Result<ResearchDossier, AppError>> {
    const snapshot = await deps.uow.run(scopeOf(ref.tenantId), async (tx) => {
      const project = await tx.launches.find(ref.brandId, false);
      return project === undefined ? undefined : readSnapshot(tx, project);
    });
    if (snapshot === undefined) return err(noProject());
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
    const inputs: DossierInputs = {
      projectId: snapshot.project.id,
      brandId: snapshot.project.brandId,
      stage: snapshot.project.stage,
      generatedAt: deps.clock.now().toISOString(),
      brief:
        snapshot.brief === null
          ? null
          : {
              version: snapshot.brief.version,
              goals: snapshot.brief.goals,
              audiences: snapshot.brief.audiences,
              currentSiteUrl: snapshot.brief.currentSiteUrl,
              constraints: snapshot.brief.constraints,
              baseline: snapshot.brief.baseline,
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
        waiver: snapshot.project.performanceWaiver,
      },
    };
    return ok(assembleDossier(inputs));
  }

  /** A stage command on the locked project, persisted with its change, audit and outbox. */
  function move(
    ref: BrandRef,
    command: StageCommand,
    actor: Actor,
    note: string | null = null,
  ): Promise<Result<LaunchProjectView, AppError>> {
    return withBrand(deps, ref, async () => {
      const moved = await withProject(deps, ref, { forUpdate: true }, async (tx, project) => {
        const result = applyStageCommand(project, command);
        if (!result.ok) return result;
        return ok(await persistMove(tx, result.value, actor, deps.clock.now(), note));
      });
      return moved.ok ? view(ref) : moved;
    });
  }

  async function confirmedCoverage(ref: BrandRef): Promise<{
    readonly missing: readonly string[];
    readonly personas: readonly ResearchPersona[];
  }> {
    const brief = await deps.uow.run(scopeOf(ref.tenantId), async (tx) => {
      const project = await tx.launches.find(ref.brandId, false);
      return project === undefined ? undefined : tx.briefs.latest(project.id);
    });
    const personas = await deps.research.personas(ref, INSIGHT_PAGE);
    return {
      missing: brief === undefined ? ['brief'] : uncoveredAudiences(brief.audiences, personas),
      personas,
    };
  }

  return {
    getProject: (ref) => withBrand(deps, ref, () => view(ref)),

    saveIntake: (ref, input, actor) =>
      withBrand(deps, ref, async () => {
        const fields = validateBrief(input);
        if (!fields.ok) return fields;
        const baseline = await captureBaseline(ref);
        const saved = await deps.uow.run(scopeOf(ref.tenantId), async (tx) => {
          const now = deps.clock.now();
          let project = await tx.launches.find(ref.brandId, true);
          if (project === undefined) {
            const created = newLaunchProject({
              id: deps.ids.next<'LaunchProjectId'>(),
              tenantId: ref.tenantId,
              brandId: ref.brandId,
              createdBy: actor,
              now,
            });
            await tx.launches.insert(created.project);
            await tx.launches.recordChange({
              id: deps.ids.next<'StageChangeId'>(),
              projectId: created.project.id,
              ...created.change,
              note: null,
              actor,
              occurredAt: now,
            });
            await emit(tx, {
              action: STAGE_EVENTS.created,
              actor,
              target: { type: 'launch_project', id: created.project.id },
              metadata: { projectId: created.project.id, brandId: ref.brandId },
              now,
            });
            project = created.project;
          }
          if (!canEditBrief(project)) {
            return err(
              conflictOf('The brief can change only at intake: go back to intake first', {
                reason: 'brief_locked',
                stage: project.stage,
              }),
            );
          }
          const version = project.briefVersion + 1;
          const brief: LaunchBrief = {
            id: deps.ids.next<'LaunchBriefId'>(),
            tenantId: ref.tenantId,
            projectId: project.id,
            version,
            ...fields.value,
            baseline,
            createdBy: actor,
            createdAt: now,
          };
          await tx.briefs.insert(brief);
          const stored = await tx.launches.update({ ...project, briefVersion: version });
          await emit(tx, {
            action: 'web.launch_brief_saved',
            actor,
            target: { type: 'launch_project', id: stored.id },
            metadata: {
              projectId: stored.id,
              brandId: stored.brandId,
              version,
              goals: brief.goals.length,
              audiences: brief.audiences.map((audience) => audience.audience),
            },
            now,
          });
          return ok(stored);
        });
        return saved.ok ? view(ref) : saved;
      }),

    approveIntake: (ref, actor) => move(ref, { type: 'approve_intake' }, actor),

    reopen: (ref, command, actor) => {
      const to = pickOne(REOPEN_TARGETS, command.to);
      const reason = pickOne(REOPEN_REASONS, command.reason);
      if (to === undefined) {
        return Promise.resolve(err(invalid('reopen', 'to', 'intake or research')));
      }
      if (reason === undefined) {
        return Promise.resolve(err(invalid('reopen', 'reason', 'a listed reason')));
      }
      let note: string | null = null;
      if (command.note !== undefined && cleanLine(command.note) !== '') {
        const line = boundedLine(command.note, MAX_NOTE_CHARS);
        if (line === undefined) {
          return Promise.resolve(
            err(invalid('reopen', 'note', `at most ${String(MAX_NOTE_CHARS)} characters`)),
          );
        }
        note = line;
      }
      return move(ref, { type: 'reopen', to, reason }, actor, note);
    },

    startStrategy: (ref, actor) => move(ref, { type: 'start_strategy' }, actor),

    dossier: (ref) => withBrand(deps, ref, () => assemble(ref)),

    submitResearch: (ref, actor) =>
      withBrand(deps, ref, async () => {
        const dossier = await assemble(ref);
        if (!dossier.ok) return dossier;
        if (!dossier.value.passed) {
          return err(
            conflictOf('The Research Dossier does not pass its quality checks yet', {
              reason: 'dossier_checks_failed',
              failing: dossier.value.checks.filter((row) => !row.pass).map((row) => row.id),
            }),
          );
        }
        const content = toJson(dossier.value);
        const digest = sha256(JSON.stringify(content));
        const submitted = await withProject(deps, ref, { forUpdate: true }, async (tx, project) => {
          const now = deps.clock.now();
          const approvalId = deps.ids.next<'ApprovalId'>();
          const version = (await tx.dossiers.latestVersion(project.id)) + 1;
          const result = applyStageCommand(project, {
            type: 'submit_gate',
            gate: 'research_approved',
            approvalId,
            dossierVersion: version,
          });
          if (!result.ok) return result;
          await tx.dossiers.insert(project.id, deps.ids.next<'ResearchDossierId'>(), {
            version,
            sha256: digest,
            content,
            createdBy: actor,
            createdAt: now,
          });
          expectOk(
            await tx.gate.open({
              approvalId,
              gate: 'research_approved',
              projectId: project.id,
              requestedBy: actor,
              summary: {
                projectId: project.id,
                brandId: project.brandId,
                gate: 'research_approved',
                dossierVersion: version,
                sha256: digest,
                checks: dossier.value.checks.length,
                keywords: dossier.value.keywords.length,
                opportunities: dossier.value.opportunities.length,
              },
            }),
          );
          return ok(await persistMove(tx, result.value, actor, now));
        });
        return submitted.ok ? view(ref) : submitted;
      }),

    submitPersonas: (ref, actor) =>
      withBrand(deps, ref, async () => {
        const coverage = await confirmedCoverage(ref);
        if (coverage.missing.length > 0) return err(personasMissing(coverage.missing));
        const submitted = await withProject(deps, ref, { forUpdate: true }, async (tx, project) => {
          const now = deps.clock.now();
          const approvalId = deps.ids.next<'ApprovalId'>();
          const result = applyStageCommand(project, {
            type: 'submit_gate',
            gate: 'personas_confirmed',
            approvalId,
          });
          if (!result.ok) return result;
          expectOk(
            await tx.gate.open({
              approvalId,
              gate: 'personas_confirmed',
              projectId: project.id,
              requestedBy: actor,
              summary: {
                projectId: project.id,
                brandId: project.brandId,
                gate: 'personas_confirmed',
                personas: coverage.personas
                  .filter((persona) => persona.status === 'confirmed')
                  .map((persona) => persona.id),
              },
            }),
          );
          return ok(await persistMove(tx, result.value, actor, now));
        });
        return submitted.ok ? view(ref) : submitted;
      }),

    decideGate: (ref, gate, decision, userId, note) =>
      withBrand(deps, ref, async () => {
        if (gate === 'personas_confirmed' && decision === 'approve') {
          // A persona can go stale while the gate waits: confirm against today's personas.
          const coverage = await confirmedCoverage(ref);
          if (coverage.missing.length > 0) return err(personasMissing(coverage.missing));
        }
        const decided = await withProject(
          deps,
          ref,
          { forUpdate: true, userId },
          async (tx, project) => {
            const result = applyStageCommand(project, { type: 'decide_gate', gate, decision });
            if (!result.ok) return result;
            /* v8 ignore next 3 -- an open gate always has its approval (domain rule and CHECK) */
            if (project.openApprovalId === null) {
              throw new Error(`Launch ${project.id} has an open gate without an approval`);
            }
            const gated = await tx.gate.decide({
              approvalId: project.openApprovalId,
              gate,
              decision,
              by: userId,
              note,
            });
            if (!gated.ok) return gated;
            return ok(
              await persistMove(
                tx,
                result.value,
                { type: 'user', id: userId },
                deps.clock.now(),
                note === undefined ? null : (boundedLine(note, MAX_NOTE_CHARS) ?? null),
              ),
            );
          },
        );
        return decided.ok ? view(ref) : decided;
      }),

    setPerformanceWaiver: (ref, reason, actor) =>
      withBrand(deps, ref, async () => {
        let waiver: string | null = null;
        if (reason !== null) {
          const checked = checkWaiver(reason);
          if (!checked.ok) return checked;
          waiver = checked.value;
        }
        const saved = await withProject(deps, ref, { forUpdate: true }, async (tx, project) => {
          if (!canRecordResearch(project)) return err(researchClosed(project));
          const now = deps.clock.now();
          const stored = await tx.launches.update({ ...project, performanceWaiver: waiver });
          await emit(tx, {
            action:
              waiver === null
                ? 'web.launch_performance_waiver_cleared'
                : 'web.launch_performance_waived',
            actor,
            target: { type: 'launch_project', id: stored.id },
            metadata: { projectId: stored.id, brandId: stored.brandId },
            now,
          });
          return ok(stored);
        });
        return saved.ok ? view(ref) : saved;
      }),
  };
}
