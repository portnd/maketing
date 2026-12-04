import { err, ok, type AppError, type Result, type TenantId } from '@agency-os/kernel';
import {
  conflict,
  type Actor,
  type BrandId,
  type LaunchProjectId,
  type ResearchProgramId,
} from './common.js';

/** Every stage of a website launch (ACTION_PLAN §8.15.2). */
export const LAUNCH_STAGES = [
  'intake',
  'research',
  'research_approved',
  'personas_confirmed',
  'strategy',
  'design',
  'content',
  'build_qa',
  'launch',
  'hypercare',
  'live',
] as const;
export type LaunchStage = (typeof LAUNCH_STAGES)[number];

/** The stages Web 0 builds. The rest are declared but locked until Web 1 (ADR 0044 §2). */
export const OPEN_STAGES = [
  'intake',
  'research',
  'research_approved',
  'personas_confirmed',
  'strategy',
] as const satisfies readonly LaunchStage[];
export type OpenStage = (typeof OPEN_STAGES)[number];

/**
 * Stages new code never enters (ADR 0047): research is approved on the brand's research program
 * and personas are confirmed one by one in insight. Launches already in them carry on to strategy.
 */
export const LEGACY_STAGES = [
  'research_approved',
  'personas_confirmed',
] as const satisfies readonly OpenStage[];

/**
 * The launch gates of ADR 0044, superseded by the research program's gate (ADR 0047). Stored stage
 * history still names them, and their approval kinds stay module-decided so the generic approvals
 * route can never decide one.
 */
export const LEGACY_GATES = ['research_approved', 'personas_confirmed'] as const;
export type LegacyGate = (typeof LEGACY_GATES)[number];
export const LEGACY_GATE_KINDS: Readonly<Record<LegacyGate, string>> = {
  research_approved: 'web.launch.research_approved',
  personas_confirmed: 'web.launch.personas_confirmed',
};

/** Why a project (or approved research) goes back (§8.15.2: a reason from a fixed list, audited). */
export const REOPEN_REASONS = [
  'brief_changed',
  'new_evidence',
  'quality_issue',
  'persona_changed',
  'client_request',
] as const;
export type ReopenReason = (typeof REOPEN_REASONS)[number];

/** Where a project may go back to: redo the intake, or wait for (new) approved research. */
export const REOPEN_TARGETS = ['intake', 'research'] as const;
export type ReopenTarget = (typeof REOPEN_TARGETS)[number];

/** Every action stored history may hold; new code records created, intake, strategy and reopen. */
export const STAGE_ACTIONS = [
  'created',
  'intake_approved',
  'gate_submitted',
  'gate_approved',
  'gate_rejected',
  'strategy_started',
  'reopened',
] as const;
export type StageAction = (typeof STAGE_ACTIONS)[number];

export interface LaunchProject {
  readonly id: LaunchProjectId;
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
  readonly stage: OpenStage;
  /** The newest brief version (0 before the first save). */
  readonly briefVersion: number;
  readonly approvedBriefVersion: number | null;
  /** The research program whose approved dossier the launch consumed, from strategy on. */
  readonly researchProgramId: ResearchProgramId | null;
  readonly researchDossierVersion: number | null;
  readonly createdBy: Actor;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export type StageCommand =
  | { readonly type: 'approve_intake' }
  | {
      readonly type: 'start_strategy';
      /** The brand's approved research: the caller checks the program is approved. */
      readonly programId: ResearchProgramId;
      readonly dossierVersion: number;
    }
  | { readonly type: 'reopen'; readonly to: ReopenTarget; readonly reason: ReopenReason };

/** One audited step: what moved, why, and (in history before ADR 0047) through which approval. */
export interface StageChange {
  readonly from: OpenStage | null;
  readonly to: OpenStage;
  readonly action: StageAction;
  readonly gate: LegacyGate | null;
  readonly approvalId: string | null;
  readonly reason: ReopenReason | null;
}

export interface StageMove {
  readonly project: LaunchProject;
  readonly change: StageChange;
}

const order = (stage: LaunchStage) => LAUNCH_STAGES.indexOf(stage);

/** The stage after `stage` on the way new launches go (legacy stages skipped), or null. */
export function nextStage(stage: LaunchStage): LaunchStage | null {
  if (stage === 'research' || (LEGACY_STAGES as readonly string[]).includes(stage)) {
    return 'strategy';
  }
  return LAUNCH_STAGES[order(stage) + 1] ?? null;
}

/** Whether a stage is declared but not built yet (locked until Web 1). */
export function isLocked(stage: LaunchStage): boolean {
  return !(OPEN_STAGES as readonly string[]).includes(stage);
}

function refused(project: LaunchProject, action: string, reason: string): AppError {
  return conflict(`A launch in ${project.stage} cannot ${action.replaceAll('_', ' ')}`, {
    reason,
    stage: project.stage,
    action,
  });
}

/** A new project: at intake, nothing approved, no research consumed. */
export function newLaunchProject(context: {
  readonly id: LaunchProjectId;
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
  readonly createdBy: Actor;
  readonly now: Date;
}): StageMove {
  return {
    project: {
      id: context.id,
      tenantId: context.tenantId,
      brandId: context.brandId,
      stage: 'intake',
      briefVersion: 0,
      approvedBriefVersion: null,
      researchProgramId: null,
      researchDossierVersion: null,
      createdBy: context.createdBy,
      createdAt: context.now,
      updatedAt: context.now,
    },
    change: {
      from: null,
      to: 'intake',
      action: 'created',
      gate: null,
      approvalId: null,
      reason: null,
    },
  };
}

function moved(
  before: LaunchProject,
  after: LaunchProject,
  action: StageAction,
  reason: ReopenReason | null = null,
): Result<StageMove, AppError> {
  return ok({
    project: after,
    change: { from: before.stage, to: after.stage, action, gate: null, approvalId: null, reason },
  });
}

/**
 * The launch state machine (ACTION_PLAN §8.15.2, ADR 0044 §2 as amended by ADR 0047). Pure: that
 * the brand's research is approved is checked by the caller before it asks.
 * - intake → research when a brief exists (`approve_intake`); the launch then waits at research
 *   until the brand's research program is approved;
 * - research → strategy (`start_strategy`), recording the approved dossier version it consumes
 *   (launches still at the legacy research_approved or personas_confirmed stages too);
 * - stages after strategy are locked;
 * - going back to intake or research names a reason and clears what it undoes.
 */
export function applyStageCommand(
  project: LaunchProject,
  command: StageCommand,
): Result<StageMove, AppError> {
  switch (command.type) {
    case 'approve_intake': {
      if (project.stage !== 'intake') {
        return err(refused(project, command.type, 'invalid_stage_transition'));
      }
      if (project.briefVersion < 1) return err(refused(project, command.type, 'brief_missing'));
      return moved(
        project,
        { ...project, stage: 'research', approvedBriefVersion: project.briefVersion },
        'intake_approved',
      );
    }
    case 'start_strategy': {
      if (nextStage(project.stage) !== 'strategy') {
        return err(refused(project, command.type, 'invalid_stage_transition'));
      }
      if (command.dossierVersion < 1) {
        return err(refused(project, command.type, 'research_not_approved'));
      }
      return moved(
        project,
        {
          ...project,
          stage: 'strategy',
          researchProgramId: command.programId,
          researchDossierVersion: command.dossierVersion,
        },
        'strategy_started',
      );
    }
    case 'reopen': {
      if (order(command.to) >= order(project.stage)) {
        return err(refused(project, command.type, 'invalid_stage_transition'));
      }
      return moved(
        project,
        {
          ...project,
          stage: command.to,
          researchProgramId: null,
          researchDossierVersion: null,
          ...(command.to === 'intake' && { approvedBriefVersion: null }),
        },
        'reopened',
        command.reason,
      );
    }
  }
}

/** A project's brief may change only at intake (a later change goes back to intake first). */
export function canEditBrief(project: LaunchProject): boolean {
  return project.stage === 'intake';
}

/** The MCP prompt that does each stage's work, or null when the stage waits on a person. */
export const STAGE_PROMPTS: Readonly<Record<OpenStage, string | null>> = {
  intake: 'launch_intake',
  research: 'research_market_and_audience',
  research_approved: null,
  personas_confirmed: null,
  strategy: null,
};
