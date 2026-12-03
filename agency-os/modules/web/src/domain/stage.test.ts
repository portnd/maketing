import type { TenantId } from '@agency-os/kernel';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { BrandId, LaunchProjectId } from './common.js';
import {
  applyStageCommand,
  canEditBrief,
  canRecordResearch,
  GATE_FROM,
  GATE_KINDS,
  GATES,
  isLocked,
  LAUNCH_STAGES,
  newLaunchProject,
  nextStage,
  OPEN_STAGES,
  REOPEN_REASONS,
  REOPEN_TARGETS,
  STAGE_PROMPTS,
  type LaunchProject,
  type StageCommand,
  type StageMove,
} from './stage.js';

const NOW = new Date('2026-12-03T03:00:00Z');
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

const APPROVAL = 'approval-1';
const withBrief = (): LaunchProject => ({ ...fresh(), briefVersion: 2 });

/** Walks a project to a stage the normal way. */
function at(stage: 'research' | 'research_approved' | 'personas_confirmed' | 'strategy') {
  let project = step(withBrief(), { type: 'approve_intake' });
  if (stage === 'research') return project;
  project = step(project, {
    type: 'submit_gate',
    gate: 'research_approved',
    approvalId: APPROVAL,
    dossierVersion: 1,
  });
  project = step(project, { type: 'decide_gate', gate: 'research_approved', decision: 'approve' });
  if (stage === 'research_approved') return project;
  project = step(project, { type: 'submit_gate', gate: 'personas_confirmed', approvalId: 'a-2' });
  project = step(project, { type: 'decide_gate', gate: 'personas_confirmed', decision: 'approve' });
  if (stage === 'personas_confirmed') return project;
  return step(project, { type: 'start_strategy' });
}

describe('stages', () => {
  it('declares every stage of §8.15.2 and opens the first five', () => {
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
    expect(nextStage('strategy')).toBe('design');
    expect(nextStage('live')).toBeNull();
    expect(GATE_KINDS).toEqual({
      research_approved: 'web.launch.research_approved',
      personas_confirmed: 'web.launch.personas_confirmed',
    });
    expect(STAGE_PROMPTS.intake).toBe('launch_intake');
    expect(STAGE_PROMPTS.research).toBe('research_market_and_audience');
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
      openGate: null,
      briefVersion: 0,
      approvedBriefVersion: null,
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
        change: { from: 'intake', to: 'research', action: 'intake_approved' },
      },
    });
    expect(reason(at('research'), { type: 'approve_intake' })).toBe('invalid_stage_transition');
  });

  it('opens the research gate with its dossier and approves it to research_approved', () => {
    const research = at('research');
    expect(
      reason(research, { type: 'submit_gate', gate: 'research_approved', approvalId: APPROVAL }),
    ).toBe('dossier_missing');
    const submitted = applyStageCommand(research, {
      type: 'submit_gate',
      gate: 'research_approved',
      approvalId: APPROVAL,
      dossierVersion: 3,
    });
    expect(submitted).toMatchObject({
      ok: true,
      value: {
        project: {
          stage: 'research',
          openGate: 'research_approved',
          openApprovalId: APPROVAL,
          submittedDossierVersion: 3,
        },
        change: {
          from: 'research',
          to: 'research',
          action: 'gate_submitted',
          gate: 'research_approved',
          approvalId: APPROVAL,
        },
      },
    });
    const pending = step(research, {
      type: 'submit_gate',
      gate: 'research_approved',
      approvalId: APPROVAL,
      dossierVersion: 3,
    });
    const approved = applyStageCommand(pending, {
      type: 'decide_gate',
      gate: 'research_approved',
      decision: 'approve',
    });
    expect(approved).toMatchObject({
      ok: true,
      value: {
        project: {
          stage: 'research_approved',
          openGate: null,
          openApprovalId: null,
          approvedDossierVersion: 3,
        },
        change: { action: 'gate_approved', approvalId: APPROVAL, gate: 'research_approved' },
      },
    });
  });

  it('keeps the stage when a gate is rejected', () => {
    const pending = step(at('research'), {
      type: 'submit_gate',
      gate: 'research_approved',
      approvalId: APPROVAL,
      dossierVersion: 1,
    });
    const rejected = applyStageCommand(pending, {
      type: 'decide_gate',
      gate: 'research_approved',
      decision: 'reject',
    });
    expect(rejected).toMatchObject({
      ok: true,
      value: {
        project: { stage: 'research', openGate: null, approvedDossierVersion: null },
        change: { from: 'research', to: 'research', action: 'gate_rejected' },
      },
    });
  });

  it('confirms personas after research and then starts the strategy', () => {
    const approved = at('research_approved');
    expect(reason(approved, { type: 'start_strategy' })).toBe('invalid_stage_transition');
    expect(
      reason(at('research'), {
        type: 'submit_gate',
        gate: 'personas_confirmed',
        approvalId: 'a-2',
      }),
    ).toBe('invalid_stage_transition');
    const confirmed = at('personas_confirmed');
    expect(confirmed).toMatchObject({ stage: 'personas_confirmed', approvedDossierVersion: 1 });
    expect(applyStageCommand(confirmed, { type: 'start_strategy' })).toMatchObject({
      ok: true,
      value: { project: { stage: 'strategy' }, change: { action: 'strategy_started' } },
    });
  });

  it('decides only the gate that is open', () => {
    const research = at('research');
    expect(
      reason(research, { type: 'decide_gate', gate: 'research_approved', decision: 'approve' }),
    ).toBe('gate_not_pending');
    const pending = step(research, {
      type: 'submit_gate',
      gate: 'research_approved',
      approvalId: APPROVAL,
      dossierVersion: 1,
    });
    expect(
      reason(pending, { type: 'decide_gate', gate: 'personas_confirmed', decision: 'approve' }),
    ).toBe('gate_not_pending');
  });

  it('moves nothing else while a gate is open', () => {
    const pending = step(at('research'), {
      type: 'submit_gate',
      gate: 'research_approved',
      approvalId: APPROVAL,
      dossierVersion: 1,
    });
    for (const command of [
      { type: 'approve_intake' },
      { type: 'start_strategy' },
      { type: 'reopen', to: 'intake', reason: 'brief_changed' },
      { type: 'submit_gate', gate: 'research_approved', approvalId: 'x', dossierVersion: 2 },
    ] as const) {
      expect(reason(pending, command)).toBe('gate_pending');
    }
    expect(canRecordResearch(pending)).toBe(false);
    expect(canEditBrief(pending)).toBe(false);
  });

  it('goes back with a reason and clears the approvals it undoes', () => {
    const strategy = at('strategy');
    expect(
      applyStageCommand(strategy, { type: 'reopen', to: 'research', reason: 'new_evidence' }),
    ).toMatchObject({
      ok: true,
      value: {
        project: { stage: 'research', approvedDossierVersion: null, approvedBriefVersion: 2 },
        change: {
          from: 'strategy',
          to: 'research',
          action: 'reopened',
          reason: 'new_evidence',
        },
      },
    });
    expect(step(strategy, { type: 'reopen', to: 'intake', reason: 'brief_changed' })).toMatchObject(
      { stage: 'intake', approvedBriefVersion: null, approvedDossierVersion: null },
    );
    expect(reason(at('research'), { type: 'reopen', to: 'research', reason: 'new_evidence' })).toBe(
      'invalid_stage_transition',
    );
    expect(reason(fresh(), { type: 'reopen', to: 'intake', reason: 'client_request' })).toBe(
      'invalid_stage_transition',
    );
  });

  it('allows editing the brief only at intake, and research at intake or research', () => {
    expect(canEditBrief(fresh())).toBe(true);
    expect(canEditBrief(at('research'))).toBe(false);
    expect(canRecordResearch(fresh())).toBe(true);
    expect(canRecordResearch(at('research'))).toBe(true);
    expect(canRecordResearch(at('research_approved'))).toBe(false);
  });
});

const commandArb: fc.Arbitrary<StageCommand> = fc.oneof(
  fc.constant({ type: 'approve_intake' } as const),
  fc
    .record({
      type: fc.constant('submit_gate' as const),
      gate: fc.constantFrom(...GATES),
      approvalId: fc.uuid(),
      dossierVersion: fc.option(fc.integer({ min: 1, max: 9 }), { nil: undefined }),
    })
    .map(({ dossierVersion, ...rest }): StageCommand =>
      dossierVersion === undefined ? rest : { ...rest, dossierVersion },
    ),
  fc.record({
    type: fc.constant('decide_gate' as const),
    gate: fc.constantFrom(...GATES),
    decision: fc.constantFrom('approve' as const, 'reject' as const),
  }),
  fc.constant({ type: 'start_strategy' } as const),
  fc.record({
    type: fc.constant('reopen' as const),
    to: fc.constantFrom(...REOPEN_TARGETS),
    reason: fc.constantFrom(...REOPEN_REASONS),
  }),
);

/** Walks the commands from a project with a brief, collecting every accepted step. */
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

/** The CHECKs of migration 0031, which every reachable state must satisfy. */
function satisfiesDatabase(project: LaunchProject): boolean {
  return (
    (OPEN_STAGES as readonly string[]).includes(project.stage) &&
    (project.openGate === null) === (project.openApprovalId === null) &&
    (project.openGate === null || project.stage === GATE_FROM[project.openGate]) &&
    (project.stage === 'intake' || project.approvedBriefVersion !== null) &&
    (['intake', 'research'].includes(project.stage) || project.approvedDossierVersion !== null) &&
    (project.openGate !== 'research_approved' || project.submittedDossierVersion !== null)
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
        move.change.to === move.project.stage,
    )
  );
}

/** Forward one stage at a time through an approved gate or a direct step; back only reopened. */
function movesInOrder(start: LaunchProject, commands: readonly StageCommand[]): boolean {
  return walk(start, commands).steps.every(({ before, move }) => {
    const from = LAUNCH_STAGES.indexOf(before.stage);
    const to = LAUNCH_STAGES.indexOf(move.change.to);
    if (to > from) {
      return (
        to === from + 1 &&
        ['intake_approved', 'gate_approved', 'strategy_started'].includes(move.change.action) &&
        (move.change.action !== 'gate_approved' || move.change.approvalId !== null)
      );
    }
    return to === from || (move.change.action === 'reopened' && move.change.reason !== null);
  });
}

/** A gate's stage is entered only by approving that gate. */
function gatesOnlyByApproval(start: LaunchProject, commands: readonly StageCommand[]): boolean {
  return walk(start, commands).steps.every(({ before, command, move }) => {
    const entered = move.project.stage !== before.stage;
    const gateStage = (GATES as readonly string[]).includes(move.project.stage);
    return (
      !entered || !gateStage || (command.type === 'decide_gate' && command.decision === 'approve')
    );
  });
}

describe('state machine properties', () => {
  const sequences = fc.array(commandArb, { maxLength: 40 });
  // Random commands rarely line up a whole gate sequence, so walks also start further along.
  const starts = fc.constantFrom(
    withBrief(),
    at('research'),
    at('research_approved'),
    at('personas_confirmed'),
    at('strategy'),
  );

  it('refuses only with CONFLICT and keeps the database invariants in every state', () => {
    fc.assert(
      fc.property(starts, sequences, (start, commands) => {
        expect(keepsInvariants(start, commands)).toBe(true);
      }),
    );
  });

  it('moves forward one stage at a time, only through an approved gate or a direct step', () => {
    fc.assert(
      fc.property(starts, sequences, (start, commands) => {
        expect(movesInOrder(start, commands)).toBe(true);
      }),
    );
  });

  it('reaches research_approved and personas_confirmed only through their approved gates', () => {
    fc.assert(
      fc.property(starts, sequences, (start, commands) => {
        expect(gatesOnlyByApproval(start, commands)).toBe(true);
      }),
    );
  });
});
