import fc from 'fast-check';
import type { TenantId, UserId } from '@agency-os/kernel';
import { resolvePlaybook } from '@agency-os/onboarding/contract';
import { describe, expect, it } from 'vitest';
import type { BrandId, PersonaId } from './common.js';
import {
  checkFindingsFit,
  decidePersona,
  freshnessCutoff,
  isEvidenceStale,
  isUsable,
  MAX_PERSONA_FINDINGS,
  PERSONA_STATUSES,
  preparePersona,
  recheckPersona,
  retirePersona,
  submitPersona,
  type Persona,
  type PersonaInput,
  type PersonaStatus,
} from './persona.js';

const NOW = new Date('2026-12-03T03:00:00Z');
const LATER = new Date('2026-12-04T03:00:00Z');
const TODAY = '2026-12-03';
const MEMBER = '01938f3e-0000-7000-8000-0000000000cc' as UserId;
const APPROVAL = '01938f3e-0000-7000-8000-0000000000dd';
const F1 = '01938f3e-0000-7000-8000-0000000000f1';
const F2 = '01938f3e-0000-7000-8000-0000000000f2';
const CONTEXT = {
  id: '01938f3e-0000-7000-8000-000000000201' as PersonaId,
  tenantId: '01938f3e-0000-7000-8000-0000000000aa' as TenantId,
  brandId: '01938f3e-0000-7000-8000-0000000000bb' as BrandId,
  createdBy: { type: 'agent' as const, id: 'claude-chat:u1' },
  now: NOW,
  playbook: resolvePlaybook({ businessModel: null, claimPacks: [] }),
};
const SOLAR = {
  ...CONTEXT,
  playbook: resolvePlaybook({ businessModel: 'quote_project', claimPacks: ['financial_return'] }),
};

const input = (overrides: Partial<PersonaInput> = {}): PersonaInput => ({
  name: ' คนทำงานที่เครียดสะสม ',
  audience: 'b2c',
  description: 'ทำงานหนัก\n\n  อยากพักผ่อนอย่างลึกในวันหยุด  ',
  leadGoal: 'booking_request',
  cta: 'จองเซสชันที่บ้าน',
  findingIds: [F1, F2.toUpperCase(), F1],
  ...overrides,
});

/** The message of a refusal; empty when the result is not one. */
const refusal = (result: ReturnType<typeof preparePersona>): string =>
  result.ok ? '' : result.error.message;

function draft(): Persona {
  const result = preparePersona(input(), CONTEXT);
  if (!result.ok) throw result.error;
  return result.value;
}

const withStatus = (status: PersonaStatus): Persona => {
  const base = draft();
  switch (status) {
    case 'draft':
      return base;
    case 'pending_confirmation':
      return { ...base, status, openApprovalId: APPROVAL };
    case 'confirmed':
      return { ...base, status, lastConfirmedAt: NOW, decidedBy: MEMBER, decidedAt: NOW };
    case 'rejected':
      return { ...base, status, decidedBy: MEMBER, decidedAt: NOW };
    case 'stale':
      return {
        ...base,
        status,
        lastConfirmedAt: NOW,
        decidedBy: MEMBER,
        decidedAt: NOW,
        staleSince: NOW,
      };
    case 'retired':
      return { ...base, status, retiredAt: NOW };
  }
};

describe('preparePersona', () => {
  it('builds a clean draft', () => {
    expect(draft()).toEqual({
      ...CONTEXT,
      now: undefined,
      playbook: undefined,
      name: 'คนทำงานที่เครียดสะสม',
      audience: 'b2c',
      description: 'ทำงานหนัก\nอยากพักผ่อนอย่างลึกในวันหยุด',
      leadGoal: 'booking_request',
      cta: 'จองเซสชันที่บ้าน',
      findingIds: [F1, F2],
      status: 'draft',
      openApprovalId: null,
      lastConfirmedAt: null,
      decidedBy: null,
      decidedAt: null,
      staleSince: null,
      retiredAt: null,
      createdAt: NOW,
      updatedAt: NOW,
    });
  });

  it.each([
    [{ name: '' }, 'name'],
    [{ name: 'ก'.repeat(81) }, 'name'],
    [{ audience: 'b2g' }, 'audience'],
    [{ description: ' \n ' }, 'description'],
    [{ description: 'ก'.repeat(1001) }, 'description'],
    [{ leadGoal: 'likes' }, 'leadGoal'],
    [{ leadGoal: 'b2b_quote' }, 'leadGoal'],
    [{ audience: 'b2b', leadGoal: 'line_add' }, 'leadGoal'],
    [{ cta: '' }, 'cta'],
    [{ findingIds: [] }, 'findingIds'],
    [{ findingIds: ['x'] }, 'findingIds'],
    [
      {
        findingIds: Array.from(
          { length: MAX_PERSONA_FINDINGS + 1 },
          (_, i) => `01938f3e-0000-7000-8000-${String(i).padStart(12, '0')}`,
        ),
      },
      'findingIds',
    ],
  ] as const)('refuses %o (%s)', (overrides, field) => {
    expect(preparePersona(input(overrides), CONTEXT)).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', details: { field } },
    });
  });

  it('pairs B2B personas with the quote goal (D14)', () => {
    expect(
      preparePersona(
        input({ audience: 'b2b', leadGoal: 'b2b_quote', name: 'HR wellbeing lead' }),
        CONTEXT,
      ).ok,
    ).toBe(true);
  });

  it("keeps the legacy playbook's message for a brand without a business model", () => {
    expect(refusal(preparePersona(input({ leadGoal: 'quote_request' }), CONTEXT))).toContain(
      'b2c personas convert by line_add or booking_request',
    );
  });

  it("converts by what the brand's playbook allows for the audience (ADR 0049)", () => {
    expect(preparePersona(input({ leadGoal: 'quote_request' }), SOLAR)).toMatchObject({
      ok: true,
      value: { leadGoal: 'quote_request' },
    });
    expect(
      preparePersona(
        input({ audience: 'b2b', leadGoal: 'phone_call', name: 'ผู้จัดการโรงงาน' }),
        SOLAR,
      ).ok,
    ).toBe(true);
    const refused = preparePersona(input({ leadGoal: 'booking_request' }), SOLAR);
    expect(refused).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', details: { field: 'leadGoal' } },
    });
    expect(refusal(refused)).toContain(
      'b2c personas convert by quote_request or line_add or phone_call or form_lead',
    );
  });

  it('refuses a consumer persona for a business model that serves none', () => {
    const b2b = {
      ...CONTEXT,
      playbook: resolvePlaybook({ businessModel: 'b2b_sales', claimPacks: [] }),
    };
    expect(refusal(preparePersona(input({ leadGoal: 'form_lead' }), b2b))).toContain(
      'business model serves no b2c personas',
    );
  });

  it('runs the health guard only with the health_wellness claim pack', () => {
    const health = input({ leadGoal: 'quote_request', name: 'คนนอนไม่หลับ' });
    expect(preparePersona(health, SOLAR).ok).toBe(true);
    const wellness = {
      ...SOLAR,
      playbook: resolvePlaybook({
        businessModel: 'quote_project',
        claimPacks: ['health_wellness'],
      }),
    };
    expect(preparePersona(health, wellness)).toMatchObject({
      ok: false,
      error: { details: { reason: 'health_condition_segmentation' } },
    });
  });

  it.each([
    [{ name: 'คนนอนไม่หลับ' }, 'name'],
    [{ description: 'Adults with anxiety disorder' }, 'description'],
    [{ cta: 'จองบำบัดอาการไมเกรน' }, 'cta'],
  ])('refuses health segmentation in %o', (overrides, field) => {
    expect(preparePersona(input(overrides), CONTEXT)).toMatchObject({
      ok: false,
      error: {
        code: 'CONFLICT',
        details: { reason: 'health_condition_segmentation', fields: [field] },
      },
    });
  });
});

describe('checkFindingsFit', () => {
  it('needs every finding, about the same audience or an open one', () => {
    const persona = draft();
    expect(
      checkFindingsFit(persona, [
        { id: F1, audience: 'b2c' },
        { id: F2, audience: null },
      ]),
    ).toBeUndefined();
    expect(checkFindingsFit(persona, [{ id: F1, audience: 'b2c' }])).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { field: 'findingIds' },
    });
    expect(
      checkFindingsFit(persona, [
        { id: F1, audience: 'b2c' },
        { id: F2, audience: 'b2b' },
      ]),
    ).toMatchObject({
      code: 'CONFLICT',
      details: { reason: 'finding_audience_mismatch', findingIds: [F2] },
    });
  });
});

describe('freshness', () => {
  it('counts evidence of the last 8 weeks as fresh', () => {
    expect(freshnessCutoff(TODAY)).toBe('2026-10-08');
    expect(isEvidenceStale('2026-10-08', TODAY)).toBe(false);
    expect(isEvidenceStale('2026-10-07', TODAY)).toBe(true);
    expect(isEvidenceStale(null, TODAY)).toBe(true);
  });
});

describe('persona lifecycle', () => {
  it('submits drafts and stale personas on fresh evidence only', () => {
    expect(submitPersona(withStatus('draft'), APPROVAL, '2026-12-01', TODAY, LATER)).toMatchObject({
      ok: true,
      value: { status: 'pending_confirmation', openApprovalId: APPROVAL, updatedAt: LATER },
    });
    expect(submitPersona(withStatus('stale'), APPROVAL, '2026-12-01', TODAY, LATER)).toMatchObject({
      ok: true,
      value: { status: 'pending_confirmation', staleSince: null },
    });
    expect(submitPersona(withStatus('draft'), APPROVAL, '2026-09-01', TODAY, LATER)).toMatchObject({
      ok: false,
      error: { details: { reason: 'needs_fresh_evidence', freshFrom: '2026-10-08' } },
    });
    expect(submitPersona(withStatus('draft'), APPROVAL, null, TODAY, LATER).ok).toBe(false);
  });

  it('confirms or rejects only what is pending', () => {
    const pending = withStatus('pending_confirmation');
    expect(decidePersona(pending, 'approve', MEMBER, LATER)).toMatchObject({
      ok: true,
      value: {
        status: 'confirmed',
        openApprovalId: null,
        lastConfirmedAt: LATER,
        decidedBy: MEMBER,
        decidedAt: LATER,
      },
    });
    expect(decidePersona(pending, 'reject', MEMBER, LATER)).toMatchObject({
      ok: true,
      value: { status: 'rejected', openApprovalId: null, retiredAt: null },
    });
  });

  it('retires a stale persona whose re-confirmation is rejected', () => {
    const reconfirming = {
      ...withStatus('stale'),
      status: 'pending_confirmation' as const,
      staleSince: null,
      openApprovalId: APPROVAL,
    };
    expect(decidePersona(reconfirming, 'reject', MEMBER, LATER)).toMatchObject({
      ok: true,
      value: { status: 'retired', retiredAt: LATER, staleSince: null },
    });
    expect(decidePersona(reconfirming, 'approve', MEMBER, LATER)).toMatchObject({
      ok: true,
      value: { status: 'confirmed', lastConfirmedAt: LATER },
    });
  });

  it('turns a confirmed persona stale when its evidence ages, and nothing else', () => {
    expect(recheckPersona(withStatus('confirmed'), '2026-09-30', TODAY, LATER)).toMatchObject({
      status: 'stale',
      staleSince: LATER,
    });
    expect(recheckPersona(withStatus('confirmed'), '2026-11-30', TODAY, LATER)).toBeUndefined();
    expect(recheckPersona(withStatus('draft'), '2026-01-01', TODAY, LATER)).toBeUndefined();
  });

  it('retires anything but a pending or retired persona', () => {
    expect(retirePersona(withStatus('stale'), LATER)).toMatchObject({
      ok: true,
      value: { status: 'retired', retiredAt: LATER, staleSince: null },
    });
  });

  it('allows exactly the transitions of the lifecycle', () => {
    const submittable: readonly PersonaStatus[] = ['draft', 'stale'];
    const retirable: readonly PersonaStatus[] = ['draft', 'confirmed', 'rejected', 'stale'];
    fc.assert(
      fc.property(fc.constantFrom(...PERSONA_STATUSES), (status) => {
        const persona = withStatus(status);
        expect(submitPersona(persona, APPROVAL, '2026-12-01', TODAY, LATER).ok).toBe(
          submittable.includes(status),
        );
        expect(decidePersona(persona, 'approve', MEMBER, LATER).ok).toBe(
          status === 'pending_confirmation',
        );
        expect(retirePersona(persona, LATER).ok).toBe(retirable.includes(status));
        expect(isUsable(persona)).toBe(status === 'confirmed');
        const refused = decidePersona(persona, 'reject', MEMBER, LATER);
        expect(refused.ok ? undefined : refused.error).toMatchObject(
          status === 'pending_confirmation'
            ? {}
            : { code: 'CONFLICT', details: { reason: 'invalid_persona_transition', status } },
        );
      }),
    );
  });
});
