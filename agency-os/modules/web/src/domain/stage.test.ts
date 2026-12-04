import type { TenantId } from '@agency-os/kernel';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { BrandId, LaunchProjectId, ResearchProgramId } from './common.js';
import {
  applyStageCommand,
  canEditBrief,
  isLocked,
  LAUNCH_STAGES,
  LEGACY_GATE_KINDS,
  LEGACY_GATES,
  LEGACY_STAGES,
  newLaunchProject,
  nextStage,
  OPEN_STAGES,
  REOPEN_REASONS,
  REOPEN_TARGETS,
  STAGE_PROMPTS,
  type LaunchProject,
  type OpenStage,
  type StageCommand,
  type StageMove,
} from './stage.js';

const NOW = new Date('2026-12-03T03:00:00Z');
const PROGRAM = '0190a000-0000-7000-8000-000000000009' as ResearchProgramId;
const fresh = (): LaunchProject =>
  newLaunchProject({
    id: '0190a000-0000-7000-8000-000000000001' as LaunchProjectId,
    tenantId: '0190a000-0000-7000-8000-000000000002' as TenantId,
    brandId: '0190a000-0000-7000-8000-000000000003' as BrandId,
    createdBy: { type: 'user', id: 'u-1' },
    now: NOW,
  }).project;

function step(project: LaunchProject, command: StageCommand): LaunchProject {
  const result = applyStageCommand(project, command);
  if (!result.ok) throw result.error;
  return result.value.project;
}

const reason = (project: LaunchProject, command: StageCommand) => {
  const result = applyStageCommand(project, command);
  return result.ok ? undefined : result.error.details?.['reason'];
};

const START: StageCommand = { type: 'start_strategy', programId: PROGRAM, dossierVersion: 3 };
const withBrief = (): LaunchProject => ({ ...fresh(), briefVersion: 2 });
const research = () => step(withBrief(), { type: 'approve_intake' });
/** A launch left at a stage of ADR 0044 by the migration, research already consumed. */
const legacy = (stage: (typeof LEGACY_STAGES)[number]): LaunchProject => ({
  ...research(),
  stage,
  researchProgramId: PROGRAM,
  researchDossierVersion: 1,
});

describe('stages', () => {
  it('declares every stage of §8.15.2, opens the first five and skips the legacy two', () => {
    expect(LAUNCH_STAGES).toHaveLength(11);
    expect(OPEN_STAGES).toEqual(LAUNCH_STAGES.slice(0, 5));
    expect(LAUNCH_STAGES.filter(isLocked)).toEqual([
      'design',
      'content',
      'build_qa',
      'launch',
      'hypercare',
      'live',
    ]);
    expect(LEGACY_STAGES).toEqual(['research_approved', 'personas_confirmed']);
    expect(nextStage('intake')).toBe('research');
    expect(nextStage('research')).toBe('strategy');
    expect(nextStage('research_approved')).toBe('strategy');
    expect(nextStage('personas_confirmed')).toBe('strategy');
    expect(nextStage('strategy')).toBe('design');
    expect(nextStage('live')).toBeNull();
    expect(LEGACY_GATES).toEqual(['research_approved', 'personas_confirmed']);
    expect(LEGACY_GATE_KINDS).toEqual({
      research_approved: 'web.launch.research_approved',
      personas_confirmed: 'web.launch.personas_confirmed',
    });
    expect(STAGE_PROMPTS).toEqual({
      intake: 'launch_intake',
      research: 'research_market_and_audience',
      research_approved: null,
      personas_confirmed: null,
      strategy: null,
    });
  });

  it('starts a project at intake with nothing approved and records its creation', () => {
    const move = newLaunchProject({
      id: '0190a000-0000-7000-8000-000000000001' as LaunchProjectId,
      tenantId: '0190a000-0000-7000-8000-000000000002' as TenantId,
      brandId: '0190a000-0000-7000-8000-000000000003' as BrandId,
      createdBy: { type: 'user', id: 'u-1' },
      now: NOW,
    });
    expect(move.project).toMatchObject({
      stage: 'intake',
      briefVersion: 0,
      approvedBriefVersion: null,
      researchProgramId: null,
      researchDossierVersion: null,
    });
    expect(move.change).toEqual({
      from: null,
      to: 'intake',
      action: 'created',
      gate: null,
      approvalId: null,
      reason: null,
    });
  });

  it('approves the intake only with a brief, approving its newest version', () => {
    expect(reason(fresh(), { type: 'approve_intake' })).toBe('brief_missing');
    const result = applyStageCommand(withBrief(), { type: 'approve_intake' });
    expect(result).toMatchObject({
      ok: true,
      value: {
        project: { stage: 'research', approvedBriefVersion: 2 },
        change: { from: 'intake', to: 'research', action: 'intake_approved', gate: null },
      },
    });
    expect(reason(research(), { type: 'approve_intake' })).toBe('invalid_stage_transition');
  });

  it('starts the strategy from research with the approved dossier it consumes', () => {
    expect(applyStageCommand(research(), START)).toMatchObject({
      ok: true,
      value: {
        project: { stage: 'strategy', researchProgramId: PROGRAM, researchDossierVersion: 3 },
        change: {
          from: 'research',
          to: 'strategy',
          action: 'strategy_started',
          gate: null,
          approvalId: null,
          reason: null,
        },
      },
    });
    expect(reason(research(), { ...START, dossierVersion: 0 })).toBe('research_not_approved');
    expect(reason(withBrief(), START)).toBe('invalid_stage_transition');
    expect(reason(step(research(), START), START)).toBe('invalid_stage_transition');
  });

  it('carries launches left at the legacy stages on to strategy', () => {
    for (const stage of LEGACY_STAGES) {
      expect(step(legacy(stage), START)).toMatchObject({
        stage: 'strategy',
        researchDossierVersion: 3,
      });
    }
  });

  it('goes back with a reason and clears what it undoes', () => {
    const strategy = step(research(), START);
    expect(
      applyStageCommand(strategy, { type: 'reopen', to: 'research', reason: 'new_evidence' }),
    ).toMatchObject({
      ok: true,
      value: {
        project: {
          stage: 'research',
          researchProgramId: null,
          researchDossierVersion: null,
          approvedBriefVersion: 2,
        },
        change: {
          from: 'strategy',
          to: 'research',
          action: 'reopened',
          reason: 'new_evidence',
        },
      },
    });
    expect(step(strategy, { type: 'reopen', to: 'intake', reason: 'brief_changed' })).toMatchObject(
      { stage: 'intake', approvedBriefVersion: null, researchDossierVersion: null },
    );
    expect(
      step(legacy('personas_confirmed'), {
        type: 'reopen',
        to: 'research',
        reason: 'persona_changed',
      }),
    ).toMatchObject({ stage: 'research', researchDossierVersion: null });
    expect(reason(research(), { type: 'reopen', to: 'research', reason: 'new_evidence' })).toBe(
      'invalid_stage_transition',
    );
    expect(reason(fresh(), { type: 'reopen', to: 'intake', reason: 'client_request' })).toBe(
      'invalid_stage_transition',
    );
  });

  it('allows editing the brief only at intake', () => {
    expect(canEditBrief(fresh())).toBe(true);
    expect(canEditBrief(research())).toBe(false);
    expect(canEditBrief(step(research(), START))).toBe(false);
  });
});

const commandArb: fc.Arbitrary<StageCommand> = fc.oneof(
  fc.constant({ type: 'approve_intake' } as const),
  fc.record({
    type: fc.constant('start_strategy' as const),
    programId: fc.constant(PROGRAM),
    dossierVersion: fc.integer({ min: 0, max: 9 }),
  }),
  fc.record({
    type: fc.constant('reopen' as const),
    to: fc.constantFrom(...REOPEN_TARGETS),
    reason: fc.constantFrom(...REOPEN_REASONS),
  }),
);

/** Walks the commands from a project, collecting every accepted step. */
function walk(start: LaunchProject, commands: readonly StageCommand[]) {
  const steps: { before: LaunchProject; command: StageCommand; move: StageMove }[] = [];
  const refusals: string[] = [];
  let project = start;
  for (const command of commands) {
    const result = applyStageCommand(project, command);
    if (!result.ok) {
      refusals.push(result.error.code);
      continue;
    }
    steps.push({ before: project, command, move: result.value });
    project = result.value.project;
  }
  return { steps, refusals };
}

/** The CHECKs of migrations 0031 and 0032 that new code writes, in every reachable state. */
function satisfiesDatabase(project: LaunchProject): boolean {
  return (
    (OPEN_STAGES as readonly string[]).includes(project.stage) &&
    (project.stage === 'intake' || project.approvedBriefVersion !== null) &&
    (['intake', 'research'].includes(project.stage) || project.researchDossierVersion !== null) &&
    (project.researchProgramId === null) === (project.researchDossierVersion === null) &&
    (project.researchDossierVersion === null || project.researchDossierVersion >= 1)
  );
}

/** Every accepted step keeps the CHECKs, and refusals are conflicts. */
function keepsInvariants(start: LaunchProject, commands: readonly StageCommand[]): boolean {
  const { steps, refusals } = walk(start, commands);
  return (
    refusals.every((code) => code === 'CONFLICT') &&
    steps.every(
      ({ before, move }) =>
        satisfiesDatabase(move.project) &&
        move.change.from === before.stage &&
        move.change.to === move.project.stage &&
        move.change.gate === null &&
        move.change.approvalId === null,
    )
  );
}

/** Forward only by approving the intake or starting the strategy; back only reopened. */
function movesInOrder(start: LaunchProject, commands: readonly StageCommand[]): boolean {
  return walk(start, commands).steps.every(({ before, move }) => {
    const from = LAUNCH_STAGES.indexOf(before.stage);
    const to = LAUNCH_STAGES.indexOf(move.change.to);
    if (to > from) {
      return (
        (move.change.action === 'intake_approved' && move.change.to === 'research') ||
        (move.change.action === 'strategy_started' && move.change.to === 'strategy')
      );
    }
    return move.change.action === 'reopened' && move.change.reason !== null && to < from;
  });
}

/** New code never enters a legacy stage. */
function neverEntersLegacy(start: LaunchProject, commands: readonly StageCommand[]): boolean {
  return walk(start, commands).steps.every(
    ({ move }) => !(LEGACY_STAGES as readonly OpenStage[]).includes(move.project.stage),
  );
}

describe('state machine properties', () => {
  const sequences = fc.array(commandArb, { maxLength: 40 });
  const starts = fc.constantFrom(
    fresh(),
    withBrief(),
    research(),
    step(research(), START),
    legacy('research_approved'),
    legacy('personas_confirmed'),
  );

  it('refuses only with CONFLICT and keeps the database invariants in every state', () => {
    fc.assert(
      fc.property(starts, sequences, (start, commands) => {
        expect(keepsInvariants(start, commands)).toBe(true);
      }),
    );
  });

  it('moves forward only by approving the intake or starting the strategy', () => {
    fc.assert(
      fc.property(starts, sequences, (start, commands) => {
        expect(movesInOrder(start, commands)).toBe(true);
      }),
    );
  });

  it('never moves a launch into research_approved or personas_confirmed', () => {
    fc.assert(
      fc.property(starts, sequences, (start, commands) => {
        expect(neverEntersLegacy(start, commands)).toBe(true);
      }),
    );
  });
});
