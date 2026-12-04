import { err, ok, type AppError, type Result, type TenantId } from '@agency-os/kernel';
import { conflict, type Actor, type BrandId, type ResearchProgramId } from './common.js';
import { REOPEN_REASONS, type ReopenReason } from './stage.js';

/**
 * A brand's market research (ADR 0046): one program per brand, shared by every engine (content,
 * ads, B2B, web). It collects research, is submitted with its dossier and approved once.
 */
export const PROGRAM_STAGES = ['collecting', 'submitted', 'approved'] as const;
export type ProgramStage = (typeof PROGRAM_STAGES)[number];

/** The one gate of a research program, decided through approvals. */
export const RESEARCH_GATE = 'research_approved';
export type ResearchGate = typeof RESEARCH_GATE;

/** The approval kind of the research gate; only this module decides it (moduleDecidedKinds). */
export const RESEARCH_APPROVAL_KIND = 'web.research.dossier_approved';

/** Why approved research goes back to collecting: the launch's closed list (§8.15.2). */
export const PROGRAM_REOPEN_REASONS = REOPEN_REASONS;

export const PROGRAM_ACTIONS = [
  'created',
  'submitted',
  'approved',
  'rejected',
  'reopened',
] as const;
export type ProgramAction = (typeof PROGRAM_ACTIONS)[number];

export interface ResearchProgram {
  readonly id: ResearchProgramId;
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
  readonly stage: ProgramStage;
  readonly openGate: ResearchGate | null;
  readonly openApprovalId: string | null;
  /** The newest scope version (0 before the first save). */
  readonly scopeVersion: number;
  readonly submittedDossierVersion: number | null;
  readonly approvedDossierVersion: number | null;
  /** Why the site performance baseline is not needed, when a person waived it. */
  readonly performanceWaiver: string | null;
  readonly createdBy: Actor;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export type ProgramCommand =
  | { readonly type: 'submit'; readonly approvalId: string; readonly dossierVersion: number }
  | { readonly type: 'decide'; readonly decision: 'approve' | 'reject' }
  | { readonly type: 'reopen'; readonly reason: ReopenReason };

/** One audited step: what moved, why, and through which approval. */
export interface ProgramChange {
  readonly from: ProgramStage | null;
  readonly to: ProgramStage;
  readonly action: ProgramAction;
  readonly approvalId: string | null;
  readonly reason: ReopenReason | null;
}

export interface ProgramMove {
  readonly program: ResearchProgram;
  readonly change: ProgramChange;
}

function refused(program: ResearchProgram, action: string, reason: string): AppError {
  return conflict(`Research that is ${program.stage} cannot ${action}`, {
    reason,
    stage: program.stage,
    action,
  });
}

/** A new program: collecting, no scope, nothing submitted or approved. */
export function newResearchProgram(context: {
  readonly id: ResearchProgramId;
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
  readonly createdBy: Actor;
  readonly now: Date;
}): ProgramMove {
  return {
    program: {
      id: context.id,
      tenantId: context.tenantId,
      brandId: context.brandId,
      stage: 'collecting',
      openGate: null,
      openApprovalId: null,
      scopeVersion: 0,
      submittedDossierVersion: null,
      approvedDossierVersion: null,
      performanceWaiver: null,
      createdBy: context.createdBy,
      createdAt: context.now,
      updatedAt: context.now,
    },
    change: { from: null, to: 'collecting', action: 'created', approvalId: null, reason: null },
  };
}

function moved(
  before: ResearchProgram,
  after: ResearchProgram,
  action: ProgramAction,
  extra: Partial<Pick<ProgramChange, 'approvalId' | 'reason'>> = {},
): Result<ProgramMove, AppError> {
  return ok({
    program: after,
    change: {
      from: before.stage,
      to: after.stage,
      action,
      approvalId: extra.approvalId ?? null,
      reason: extra.reason ?? null,
    },
  });
}

/**
 * The research program state machine (ADR 0046). Pure: the dossier checks are run by the caller
 * before it submits.
 * - collecting → submitted with a scope and a stored dossier version, opening the gate;
 * - deciding the gate: approved stores the submitted dossier version, rejected collects again;
 * - approved → collecting names a reason and clears the approval.
 * Nothing moves while the gate is open, except deciding it.
 */
export function applyProgramCommand(
  program: ResearchProgram,
  command: ProgramCommand,
): Result<ProgramMove, AppError> {
  if (command.type !== 'decide' && program.openGate !== null) {
    return err(refused(program, command.type, 'gate_pending'));
  }
  switch (command.type) {
    case 'submit': {
      if (program.stage !== 'collecting') {
        return err(refused(program, command.type, 'invalid_stage_transition'));
      }
      if (program.scopeVersion < 1) return err(refused(program, command.type, 'scope_missing'));
      if (command.dossierVersion < 1) return err(refused(program, command.type, 'dossier_missing'));
      return moved(
        program,
        {
          ...program,
          stage: 'submitted',
          openGate: RESEARCH_GATE,
          openApprovalId: command.approvalId,
          submittedDossierVersion: command.dossierVersion,
        },
        'submitted',
        { approvalId: command.approvalId },
      );
    }
    case 'decide': {
      if (program.openGate === null || program.openApprovalId === null) {
        return err(refused(program, command.type, 'gate_not_pending'));
      }
      const closed = { ...program, openGate: null, openApprovalId: null };
      const extra = { approvalId: program.openApprovalId };
      if (command.decision === 'reject') {
        return moved(program, { ...closed, stage: 'collecting' }, 'rejected', extra);
      }
      return moved(
        program,
        { ...closed, stage: 'approved', approvedDossierVersion: program.submittedDossierVersion },
        'approved',
        extra,
      );
    }
    case 'reopen': {
      if (program.stage !== 'approved') {
        return err(refused(program, command.type, 'invalid_stage_transition'));
      }
      return moved(
        program,
        { ...program, stage: 'collecting', approvedDossierVersion: null },
        'reopened',
        { reason: command.reason },
      );
    }
  }
}

/** Research artefacts, the scope and the waiver change only while the program collects. */
export function canRecordResearch(program: ResearchProgram): boolean {
  return program.stage === 'collecting' && program.openGate === null;
}

/** Whether every engine may build on the program: its dossier is approved. */
export function isApproved(program: ResearchProgram | null): boolean {
  return program?.stage === 'approved' && program.approvedDossierVersion !== null;
}

/** The MCP prompt that does each stage's work, or null when the stage waits on a person. */
export const PROGRAM_PROMPTS: Readonly<Record<ProgramStage, string | null>> = {
  collecting: 'research_market_and_audience',
  submitted: null,
  approved: null,
};
