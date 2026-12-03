import { err, ok, type AppError, type Result, type TenantId } from '@agency-os/kernel';
import { conflict, type Actor, type BrandId, type LaunchProjectId } from './common.js';

/** Every stage of a website launch (ACTION_PLAN §8.15.2), with its two research gates as stages. */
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

/** The gates decided through approvals; each one's approval moves the project to its stage. */
export const GATES = ['research_approved', 'personas_confirmed'] as const;
export type Gate = (typeof GATES)[number];

/** The approval kind of each gate; only this module decides them (moduleDecidedKinds). */
export const GATE_KINDS: Readonly<Record<Gate, string>> = {
  research_approved: 'web.launch.research_approved',
  personas_confirmed: 'web.launch.personas_confirmed',
};

/** The stage a gate opens from. */
export const GATE_FROM: Readonly<Record<Gate, OpenStage>> = {
  research_approved: 'research',
  personas_confirmed: 'research_approved',
};

/** Why a project goes back a stage (§8.15.2: a reason from a fixed list, audited). */
export const REOPEN_REASONS = [
  'brief_changed',
  'new_evidence',
  'quality_issue',
  'persona_changed',
  'client_request',
] as const;
export type ReopenReason = (typeof REOPEN_REASONS)[number];

/** Where a project may go back to: redo the intake, or redo the research. */
export const REOPEN_TARGETS = ['intake', 'research'] as const;
export type ReopenTarget = (typeof REOPEN_TARGETS)[number];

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
  readonly openGate: Gate | null;
  readonly openApprovalId: string | null;
  /** The newest brief version (0 before the first save). */
  readonly briefVersion: number;
  readonly approvedBriefVersion: number | null;
  readonly submittedDossierVersion: number | null;
  readonly approvedDossierVersion: number | null;
  /** Why the site performance baseline is not needed, when a person waived it. */
  readonly performanceWaiver: string | null;
  readonly createdBy: Actor;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export type StageCommand =
  | { readonly type: 'approve_intake' }
  | {
      readonly type: 'submit_gate';
      readonly gate: Gate;
      readonly approvalId: string;
      /** The dossier version submitted with the research gate. */
      readonly dossierVersion?: number;
    }
  | { readonly type: 'decide_gate'; readonly gate: Gate; readonly decision: 'approve' | 'reject' }
  | { readonly type: 'start_strategy' }
  | { readonly type: 'reopen'; readonly to: ReopenTarget; readonly reason: ReopenReason };

/** One audited step: what moved, why, and through which approval. */
export interface StageChange {
  readonly from: OpenStage | null;
  readonly to: OpenStage;
  readonly action: StageAction;
  readonly gate: Gate | null;
  readonly approvalId: string | null;
  readonly reason: ReopenReason | null;
}

export interface StageMove {
  readonly project: LaunchProject;
  readonly change: StageChange;
}

const order = (stage: LaunchStage) => LAUNCH_STAGES.indexOf(stage);

/** The stage after `stage`, or null after the last. */
export function nextStage(stage: LaunchStage): LaunchStage | null {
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

/** A new project: at intake, nothing approved. */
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
      openGate: null,
      openApprovalId: null,
      briefVersion: 0,
      approvedBriefVersion: null,
      submittedDossierVersion: null,
      approvedDossierVersion: null,
      performanceWaiver: null,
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
  extra: Partial<Pick<StageChange, 'gate' | 'approvalId' | 'reason'>> = {},
): Result<StageMove, AppError> {
  return ok({
    project: after,
    change: {
      from: before.stage,
      to: after.stage,
      action,
      gate: extra.gate ?? null,
      approvalId: extra.approvalId ?? null,
      reason: extra.reason ?? null,
    },
  });
}

/**
 * The launch state machine (ACTION_PLAN §8.15.2, ADR 0044 §2). Pure: preconditions that need
 * data (dossier checks, confirmed personas) are checked by the caller before it asks.
 * - intake → research when a brief exists (`approve_intake`);
 * - a gate opens from its stage with an approval id and closes when decided: approved moves to the
 *   gate's stage, rejected stays;
 * - personas_confirmed → strategy (`start_strategy`); stages after strategy are locked;
 * - going back to intake or research names a reason and clears the approvals it undoes.
 * Nothing moves while a gate is open, except deciding it.
 */
export function applyStageCommand(
  project: LaunchProject,
  command: StageCommand,
): Result<StageMove, AppError> {
  if (command.type !== 'decide_gate' && project.openGate !== null) {
    return err(refused(project, command.type, 'gate_pending'));
  }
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
    case 'submit_gate': {
      if (project.stage !== GATE_FROM[command.gate]) {
        return err(refused(project, command.type, 'invalid_stage_transition'));
      }
      if (command.gate === 'research_approved' && command.dossierVersion === undefined) {
        return err(refused(project, command.type, 'dossier_missing'));
      }
      return moved(
        project,
        {
          ...project,
          openGate: command.gate,
          openApprovalId: command.approvalId,
          ...(command.gate === 'research_approved' && {
            submittedDossierVersion: command.dossierVersion ?? null,
          }),
        },
        'gate_submitted',
        { gate: command.gate, approvalId: command.approvalId },
      );
    }
    case 'decide_gate': {
      if (project.openGate !== command.gate || project.openApprovalId === null) {
        return err(refused(project, command.type, 'gate_not_pending'));
      }
      const closed = { ...project, openGate: null, openApprovalId: null };
      const extra = { gate: command.gate, approvalId: project.openApprovalId };
      if (command.decision === 'reject') return moved(project, closed, 'gate_rejected', extra);
      return moved(
        project,
        {
          ...closed,
          stage: command.gate,
          ...(command.gate === 'research_approved' && {
            approvedDossierVersion: project.submittedDossierVersion,
          }),
        },
        'gate_approved',
        extra,
      );
    }
    case 'start_strategy': {
      if (project.stage !== 'personas_confirmed') {
        return err(refused(project, command.type, 'invalid_stage_transition'));
      }
      return moved(project, { ...project, stage: 'strategy' }, 'strategy_started');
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
          approvedDossierVersion: null,
          ...(command.to === 'intake' && { approvedBriefVersion: null }),
        },
        'reopened',
        { reason: command.reason },
      );
    }
  }
}

/** A project's brief may change only at intake (a later change goes back to intake first). */
export function canEditBrief(project: LaunchProject): boolean {
  return project.stage === 'intake' && project.openGate === null;
}

/** Research artefacts are recorded during research (and before it, while the brief is drafted). */
export function canRecordResearch(project: LaunchProject): boolean {
  return (project.stage === 'intake' || project.stage === 'research') && project.openGate === null;
}

/** The MCP prompt that does each stage's work, or null when the stage waits on a person. */
export const STAGE_PROMPTS: Readonly<Record<OpenStage, string | null>> = {
  intake: 'launch_intake',
  research: 'research_market_and_audience',
  research_approved: null,
  personas_confirmed: null,
  strategy: null,
};
