import { err, ok, type AppError, type Result } from '@agency-os/kernel';
import { validateBrief, type LaunchBrief, type LaunchBriefInput } from '../domain/brief.js';
import { boundedLine, cleanLine, invalid, pickOne, type Actor } from '../domain/common.js';
import { isApproved, PROGRAM_PROMPTS, type ProgramStage } from '../domain/program.js';
import {
  applyStageCommand,
  canEditBrief,
  isLocked,
  newLaunchProject,
  nextStage,
  REOPEN_REASONS,
  REOPEN_TARGETS,
  STAGE_PROMPTS,
  type LaunchProject,
  type LaunchStage,
  type StageAction,
  type StageCommand,
  type StageMove,
} from '../domain/stage.js';
import { captureBaseline } from './baseline.js';
import {
  conflictOf,
  emit,
  noProject,
  scopeOf,
  withBrand,
  withPlaybook,
  withProject,
  type WebDependencies,
} from './context.js';
import type { BrandRef, LaunchTransaction, StageChangeRecord } from './ports.js';

/** Stage changes a project view shows at most (oldest first). */
export const MAX_HISTORY = 200;
export const MAX_NOTE_CHARS = 500;

/** The brand's research as a launch sees it (ADR 0047): the launch builds on it once approved. */
export interface LaunchResearch {
  /** Null until the brand's research program exists. */
  readonly programId: string | null;
  readonly stage: ProgramStage | null;
  readonly approvedDossierVersion: number | null;
  readonly approved: boolean;
}

/** What `get_launch_project` answers: the stage, the brand's research and what to do next. */
export interface LaunchProjectView {
  readonly project: LaunchProject;
  readonly brief: LaunchBrief | null;
  readonly history: readonly StageChangeRecord[];
  readonly research: LaunchResearch;
  readonly next: {
    readonly stage: LaunchStage | null;
    readonly locked: boolean;
    /** The MCP prompt for the work the launch waits on, or null when a person acts next. */
    readonly prompt: string | null;
    readonly waitingOn: 'research_approval' | null;
  };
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
  /** Starts the strategy on the brand's approved research, recording the dossier it consumes. */
  startStrategy(ref: BrandRef, actor: Actor): Promise<Result<LaunchProjectView, AppError>>;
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

/**
 * Website launches (ADR 0044 as amended by ADR 0047): intake and the stage machine. Research is
 * the brand's research program; a launch waits at research until it is approved, then consumes
 * its approved dossier when the strategy starts.
 */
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
        reason: move.change.reason,
        researchProgramId: stored.researchProgramId,
        researchDossierVersion: stored.researchDossierVersion,
      },
      now,
    });
    return stored;
  }

  async function view(ref: BrandRef): Promise<Result<LaunchProjectView, AppError>> {
    const read = await deps.uow.run(scopeOf(ref.tenantId), async (tx) => {
      const project = await tx.launches.find(ref.brandId, false);
      if (project === undefined) return undefined;
      return {
        project,
        brief: (await tx.briefs.latest(project.id)) ?? null,
        history: await tx.launches.changes(project.id, MAX_HISTORY),
        program: (await tx.programs.find(ref.brandId, false)) ?? null,
      };
    });
    if (read === undefined) return err(noProject());
    const { project, brief, history, program } = read;
    const approved = isApproved(program);
    const following = nextStage(project.stage);
    const waitsOnResearch = following === 'strategy' && !approved;
    return ok({
      project,
      brief,
      history,
      research: {
        programId: program?.id ?? null,
        stage: program?.stage ?? null,
        approvedDossierVersion: program?.approvedDossierVersion ?? null,
        approved,
      },
      next: {
        stage: following,
        locked: following !== null && isLocked(following),
        prompt: waitsOnResearch
          ? PROGRAM_PROMPTS[program?.stage ?? 'collecting']
          : project.stage === 'research'
            ? null
            : STAGE_PROMPTS[project.stage],
        waitingOn: waitsOnResearch && program?.stage === 'submitted' ? 'research_approval' : null,
      },
    });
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

  return {
    getProject: (ref) => withBrand(deps, ref, () => view(ref)),

    saveIntake: (ref, input, actor) =>
      withPlaybook(deps, ref, async (playbook) => {
        const fields = validateBrief(input, playbook);
        if (!fields.ok) return fields;
        const baseline = await captureBaseline(deps, ref);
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

    startStrategy: (ref, actor) =>
      withBrand(deps, ref, async () => {
        const started = await withProject(deps, ref, { forUpdate: true }, async (tx, project) => {
          // Locked so approved research cannot be reopened while the launch consumes it.
          const program = await tx.programs.find(ref.brandId, true);
          if (program === undefined || !isApproved(program)) {
            return err(
              conflictOf('The brand research must be approved before the strategy starts', {
                reason: 'research_not_approved',
                researchStage: program?.stage ?? null,
              }),
            );
          }
          const result = applyStageCommand(project, {
            type: 'start_strategy',
            programId: program.id,
            /* v8 ignore next -- an approved program always has its dossier (isApproved) */
            dossierVersion: program.approvedDossierVersion ?? 0,
          });
          if (!result.ok) return result;
          return ok(await persistMove(tx, result.value, actor, deps.clock.now()));
        });
        return started.ok ? view(ref) : started;
      }),
  };
}
