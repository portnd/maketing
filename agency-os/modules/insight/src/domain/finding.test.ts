import fc from 'fast-check';
import type { TenantId } from '@agency-os/kernel';
import { describe, expect, it } from 'vitest';
import type { BrandId, FindingId } from './common.js';
import {
  evidenceIdsOf,
  FINDING_RULE,
  MAX_FINDING_EVIDENCE,
  MAX_FINDING_STATEMENT_CHARS,
  prepareFinding,
  strengthOf,
  type FindingInput,
} from './finding.js';

const NOW = new Date('2026-12-03T03:00:00Z');
const CONTEXT = {
  id: '01938f3e-0000-7000-8000-000000000101' as FindingId,
  tenantId: '01938f3e-0000-7000-8000-0000000000aa' as TenantId,
  brandId: '01938f3e-0000-7000-8000-0000000000bb' as BrandId,
  createdBy: { type: 'agent' as const, id: 'claude-chat:u1' },
  now: NOW,
  healthGuard: true,
};
const E1 = '01938f3e-0000-7000-8000-0000000000e1';
const E2 = '01938f3e-0000-7000-8000-0000000000e2';

const input = (overrides: Partial<FindingInput> = {}): FindingInput => ({
  kind: 'objection',
  audience: 'b2c',
  statement: ' กังวลเรื่องคนแปลกหน้าเข้าบ้าน ',
  evidenceIds: [E1, E2.toUpperCase(), E1],
  ...overrides,
});

describe('prepareFinding', () => {
  it('keeps one cleaned statement with its evidence, de-duplicated', () => {
    expect(prepareFinding(input(), CONTEXT)).toEqual({
      ok: true,
      value: {
        id: CONTEXT.id,
        tenantId: CONTEXT.tenantId,
        brandId: CONTEXT.brandId,
        kind: 'objection',
        audience: 'b2c',
        statement: 'กังวลเรื่องคนแปลกหน้าเข้าบ้าน',
        evidenceIds: [E1, E2],
        createdBy: CONTEXT.createdBy,
        createdAt: NOW,
      },
    });
    expect(prepareFinding(input({ audience: undefined }), CONTEXT)).toMatchObject({
      ok: true,
      value: { audience: null },
    });
  });

  it.each([
    [{ kind: 'demographic' }, 'kind'],
    [{ audience: 'everyone' }, 'audience'],
    [{ statement: '' }, 'statement'],
    [{ statement: 'ก'.repeat(MAX_FINDING_STATEMENT_CHARS + 1) }, 'statement'],
    [{ evidenceIds: [] }, 'evidenceIds'],
    [{ evidenceIds: ['nope'] }, 'evidenceIds'],
    [
      {
        evidenceIds: Array.from(
          { length: MAX_FINDING_EVIDENCE + 1 },
          (_, i) => `01938f3e-0000-7000-8000-${String(i).padStart(12, '0')}`,
        ),
      },
      'evidenceIds',
    ],
  ] as const)('refuses %o (%s)', (overrides, field) => {
    expect(prepareFinding(input(overrides), CONTEXT)).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', details: { field } },
    });
  });

  it('refuses a statement that segments by health condition', () => {
    expect(
      prepareFinding(input({ kind: 'pain_point', statement: 'กลุ่มผู้ป่วยโรคนอนไม่หลับ' }), CONTEXT),
    ).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT', details: { reason: 'health_condition_segmentation' } },
    });
  });

  it('leaves health terms alone for a brand without the health_wellness pack (ADR 0049)', () => {
    const result = prepareFinding(input({ kind: 'pain_point', statement: 'กลุ่มผู้ป่วยโรคนอนไม่หลับ' }), {
      ...CONTEXT,
      healthGuard: false,
    });
    expect(result).toMatchObject({ ok: true, value: { statement: 'กลุ่มผู้ป่วยโรคนอนไม่หลับ' } });
  });
});

describe('evidenceIdsOf', () => {
  it('lower-cases, trims and de-duplicates in order, or refuses a non-UUID', () => {
    expect(evidenceIdsOf([` ${E2.toUpperCase()}`, E1, E2])).toEqual([E2, E1]);
    expect(evidenceIdsOf(['x'])).toBeUndefined();
  });
});

describe('strengthOf', () => {
  const row = (id: number, sourceType: string, observedOn: string) => ({
    id: String(id),
    sourceType,
    observedOn,
  });

  it('is supported at 3 evidence rows from 2 source types, weak below', () => {
    expect(
      strengthOf([
        row(1, 'pantip', '2026-11-01'),
        row(2, 'serp', '2026-11-20'),
        row(3, 'pantip', '2026-10-01'),
      ]),
    ).toEqual({ evidence: 3, sourceTypes: 2, newestObservedOn: '2026-11-20', label: 'supported' });
    expect(strengthOf([row(1, 'pantip', '2026-11-01'), row(2, 'serp', '2026-11-02')]).label).toBe(
      'weak',
    );
    expect(
      strengthOf([
        row(1, 'pantip', '2026-11-01'),
        row(2, 'pantip', '2026-11-02'),
        row(3, 'pantip', '2026-11-03'),
      ]).label,
    ).toBe('weak');
    expect(strengthOf([])).toEqual({
      evidence: 0,
      sourceTypes: 0,
      newestObservedOn: null,
      label: 'weak',
    });
  });

  it('counts each evidence row once and follows the rule for any set', () => {
    const types = ['pantip', 'serp', 'ga4', 'youtube'] as const;
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            id: fc.integer({ min: 1, max: 8 }).map(String),
            sourceType: fc.constantFrom(...types),
            observedOn: fc.constantFrom('2026-10-01', '2026-11-01', '2026-12-01'),
          }),
          { maxLength: 12 },
        ),
        (rows) => {
          const unique = new Map(rows.map((r) => [r.id, r]));
          const strength = strengthOf(rows);
          expect(strength.evidence).toBe(unique.size);
          const typesSeen = new Set([...unique.values()].map((r) => r.sourceType)).size;
          expect(strength.sourceTypes).toBe(typesSeen);
          expect(strength.label === 'supported').toBe(
            unique.size >= FINDING_RULE.minEvidence && typesSeen >= FINDING_RULE.minSourceTypes,
          );
          const newest =
            [...unique.values()]
              .map((r) => r.observedOn)
              .sort()
              .at(-1) ?? null;
          expect(strength.newestObservedOn).toBe(newest);
        },
      ),
    );
  });
});
