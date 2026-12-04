import type { TenantId } from '@agency-os/kernel';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { BrandId, ResearchProgramId } from './common.js';
import {
  applyProgramCommand,
  canRecordResearch,
  isApproved,
  newResearchProgram,
  PROGRAM_ACTIONS,
  PROGRAM_PROMPTS,
  PROGRAM_REOPEN_REASONS,
  PROGRAM_STAGES,
  RESEARCH_APPROVAL_KIND,
  RESEARCH_GATE,
  type ProgramCommand,
  type ProgramMove,
  type ResearchProgram,
} from './program.js';
import { REOPEN_REASONS } from './stage.js';

const NOW = new Date('2026-12-04T03:00:00Z');
const APPROVAL = 'approval-1';
const fresh = (): ResearchProgram =>
  newResearchProgram({
    id: '0190a000-0000-7000-8000-000000000001' as ResearchProgramId,
    tenantId: '0190a000-0000-7000-8000-000000000002' as TenantId,
    brandId: '0190a000-0000-7000-8000-000000000003' as BrandId,
    createdBy: { type: 'agent', id: 'claude-chat:u-1' },
    now: NOW,
  }).program;

const scoped = (): ResearchProgram => ({ ...fresh(), scopeVersion: 2 });
const SUBMIT: ProgramCommand = { type: 'submit', approvalId: APPROVAL, dossierVersion: 4 };

function step(program: ResearchProgram, command: ProgramCommand): ResearchProgram {
  const result = applyProgramCommand(program, command);
  if (!result.ok) throw result.error;
  return result.value.program;
}

const reason = (program: ResearchProgram, command: ProgramCommand) => {
  const result = applyProgramCommand(program, command);
  return result.ok ? undefined : result.error.details?.['reason'];
};

const submitted = () => step(scoped(), SUBMIT);
const approved = () => step(submitted(), { type: 'decide', decision: 'approve' });

describe('research program', () => {
  it('declares its stages, its one gate and the approval kind', () => {
    expect(PROGRAM_STAGES).toEqual(['collecting', 'submitted', 'approved']);
    expect(RESEARCH_GATE).toBe('research_approved');
    expect(RESEARCH_APPROVAL_KIND).toBe('web.research.dossier_approved');
    expect(PROGRAM_REOPEN_REASONS).toBe(REOPEN_REASONS);
    expect(PROGRAM_ACTIONS).toEqual(['created', 'submitted', 'approved', 'rejected', 'reopened']);
    expect(PROGRAM_PROMPTS).toEqual({
      collecting: 'research_market_and_audience',
      submitted: null,
      approved: null,
    });
  });

  it('starts collecting with no scope and records its creation', () => {
    const move = newResearchProgram({
      id: '0190a000-0000-7000-8000-000000000001' as ResearchProgramId,
      tenantId: '0190a000-0000-7000-8000-000000000002' as TenantId,
      brandId: '0190a000-0000-7000-8000-000000000003' as BrandId,
      createdBy: { type: 'user', id: 'u-1' },
      now: NOW,
    });
    expect(move.program).toMatchObject({
      stage: 'collecting',
      openGate: null,
      openApprovalId: null,
      scopeVersion: 0,
      submittedDossierVersion: null,
      approvedDossierVersion: null,
      performanceWaiver: null,
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(move.change).toEqual({
      from: null,
      to: 'collecting',
      action: 'created',
      approvalId: null,
      reason: null,
    });
    expect(canRecordResearch(move.program)).toBe(true);
    expect(isApproved(move.program)).toBe(false);
  });

  it('submits with a scope and a dossier, opening the gate and freezing research', () => {
    expect(reason(fresh(), SUBMIT)).toBe('scope_missing');
    expect(reason(scoped(), { ...SUBMIT, dossierVersion: 0 })).toBe('dossier_missing');
    expect(applyProgramCommand(scoped(), SUBMIT)).toMatchObject({
      ok: true,
      value: {
        program: {
          stage: 'submitted',
          openGate: 'research_approved',
          openApprovalId: APPROVAL,
          submittedDossierVersion: 4,
          approvedDossierVersion: null,
        },
        change: {
          from: 'collecting',
          to: 'submitted',
          action: 'submitted',
          approvalId: APPROVAL,
          reason: null,
        },
      },
    });
    expect(canRecordResearch(submitted())).toBe(false);
  });

  it('approves the submitted dossier version, or rejects back to collecting', () => {
    expect(applyProgramCommand(submitted(), { type: 'decide', decision: 'approve' })).toMatchObject(
      {
        ok: true,
        value: {
          program: {
            stage: 'approved',
            openGate: null,
            openApprovalId: null,
            approvedDossierVersion: 4,
          },
          change: { from: 'submitted', to: 'approved', action: 'approved', approvalId: APPROVAL },
        },
      },
    );
    expect(applyProgramCommand(submitted(), { type: 'decide', decision: 'reject' })).toMatchObject({
      ok: true,
      value: {
        program: { stage: 'collecting', openGate: null, approvedDossierVersion: null },
        change: { from: 'submitted', to: 'collecting', action: 'rejected', approvalId: APPROVAL },
      },
    });
    expect(isApproved(approved())).toBe(true);
    expect(isApproved({ ...approved(), approvedDossierVersion: null })).toBe(false);
    expect(isApproved(null)).toBe(false);
    expect(canRecordResearch(approved())).toBe(false);
  });

  it('decides only an open gate', () => {
    expect(reason(scoped(), { type: 'decide', decision: 'approve' })).toBe('gate_not_pending');
    expect(reason(approved(), { type: 'decide', decision: 'reject' })).toBe('gate_not_pending');
    expect(
      reason({ ...submitted(), openApprovalId: null }, { type: 'decide', decision: 'approve' }),
    ).toBe('gate_not_pending');
  });

  it('moves nothing else while the gate is open', () => {
    for (const command of [SUBMIT, { type: 'reopen', reason: 'new_evidence' }] as const) {
      expect(reason(submitted(), command)).toBe('gate_pending');
    }
  });

  it('reopens approved research with a reason and clears the approval', () => {
    expect(
      applyProgramCommand(approved(), { type: 'reopen', reason: 'quality_issue' }),
    ).toMatchObject({
      ok: true,
      value: {
        program: { stage: 'collecting', approvedDossierVersion: null, submittedDossierVersion: 4 },
        change: { from: 'approved', to: 'collecting', action: 'reopened', reason: 'quality_issue' },
      },
    });
    expect(reason(scoped(), { type: 'reopen', reason: 'new_evidence' })).toBe(
      'invalid_stage_transition',
    );
    expect(reason(approved(), SUBMIT)).toBe('invalid_stage_transition');
  });
});

const commandArb: fc.Arbitrary<ProgramCommand> = fc.oneof(
  fc.record({
    type: fc.constant('submit' as const),
    approvalId: fc.uuid(),
    dossierVersion: fc.integer({ min: 0, max: 9 }),
  }),
  fc.record({
    type: fc.constant('decide' as const),
    decision: fc.constantFrom('approve' as const, 'reject' as const),
  }),
  fc.record({ type: fc.constant('reopen' as const), reason: fc.constantFrom(...REOPEN_REASONS) }),
);

function walk(start: ResearchProgram, commands: readonly ProgramCommand[]) {
  const steps: { before: ResearchProgram; command: ProgramCommand; move: ProgramMove }[] = [];
  const refusals: string[] = [];
  let program = start;
  for (const command of commands) {
    const result = applyProgramCommand(program, command);
    if (!result.ok) {
      refusals.push(result.error.code);
      continue;
    }
    steps.push({ before: program, command, move: result.value });
    program = result.value.program;
  }
  return { steps, refusals };
}

/** The CHECKs of migration 0032, which every reachable state must satisfy. */
function satisfiesDatabase(program: ResearchProgram): boolean {
  return (
    (PROGRAM_STAGES as readonly string[]).includes(program.stage) &&
    (program.openGate === null) === (program.openApprovalId === null) &&
    (program.stage === 'submitted') === (program.openGate !== null) &&
    (program.stage === 'collecting' || program.scopeVersion >= 1) &&
    (program.stage !== 'submitted' || program.submittedDossierVersion !== null) &&
    (program.stage === 'approved') === (program.approvedDossierVersion !== null) &&
    (program.submittedDossierVersion === null || program.submittedDossierVersion >= 1) &&
    (program.approvedDossierVersion === null || program.approvedDossierVersion >= 1)
  );
}

describe('research program properties', () => {
  const sequences = fc.array(commandArb, { maxLength: 40 });
  const starts = fc.constantFrom(fresh(), scoped(), submitted(), approved());

  it('refuses only with CONFLICT and keeps the database invariants in every state', () => {
    fc.assert(
      fc.property(starts, sequences, (start, commands) => {
        const { steps, refusals } = walk(start, commands);
        expect(refusals.every((code) => code === 'CONFLICT')).toBe(true);
        for (const { before, move } of steps) {
          expect(satisfiesDatabase(move.program)).toBe(true);
          expect(move.change.from).toBe(before.stage);
          expect(move.change.to).toBe(move.program.stage);
        }
      }),
    );
  });

  it('approves only by deciding the open gate, with the submitted dossier', () => {
    fc.assert(
      fc.property(starts, sequences, (start, commands) => {
        const approvals = walk(start, commands).steps.filter(
          ({ before, move }) => move.program.stage === 'approved' && before.stage !== 'approved',
        );
        for (const { before, command, move } of approvals) {
          expect(command).toEqual({ type: 'decide', decision: 'approve' });
          expect(move.program.approvedDossierVersion).toBe(before.submittedDossierVersion);
          expect(move.change.approvalId).toBe(before.openApprovalId);
        }
      }),
    );
  });

  it('records research only while collecting', () => {
    fc.assert(
      fc.property(starts, sequences, (start, commands) => {
        for (const { move } of walk(start, commands).steps) {
          expect(canRecordResearch(move.program)).toBe(move.program.stage === 'collecting');
        }
      }),
    );
  });
});
