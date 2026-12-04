import fc from 'fast-check';
import type { TenantId, UserId } from '@agency-os/kernel';
import { describe, expect, it } from 'vitest';
import type { BrandId, EvidenceId } from './common.js';
import { prepareEvidence } from './evidence.js';
import {
  decidePlannerExport,
  MAX_PLANNER_ROWS,
  MAX_PLANNER_VOLUME,
  parseShownVolume,
  plannerEvidenceInput,
  preparePlannerExport,
  queryKey,
  type PlannerExportId,
  type PlannerExportInput,
} from './planner-export.js';

const NOW = new Date('2026-12-03T03:00:00Z');
const CONTEXT = {
  id: '01938f3e-0000-7000-8000-000000000001' as PlannerExportId,
  tenantId: '01938f3e-0000-7000-8000-0000000000aa' as TenantId,
  brandId: '01938f3e-0000-7000-8000-0000000000bb' as BrandId,
  approvalId: '01938f3e-0000-7000-8000-0000000000cc',
  requestedBy: { type: 'user' as const, id: 'user-1' },
  today: '2026-12-03',
  now: NOW,
};
const PERSON = '01938f3e-0000-7000-8000-0000000000dd' as UserId;
const EVIDENCE = '01938f3e-0000-7000-8000-0000000000ee' as EvidenceId;

const input = (overrides: Partial<PlannerExportInput> = {}): PlannerExportInput => ({
  label: 'Seed keywords sound healing',
  exportedOn: '2026-12-03',
  periodFrom: '2025-12-01',
  periodTo: '2026-11-30',
  locations: 'Thailand',
  language: 'Thai',
  rows: [
    { query: 'Sound  Bath ', shown: '1K – 10K' },
    { query: 'ซาวด์บาธ ที่บ้าน', shown: '10 – 100' },
    { query: 'mindfulness องค์กร', shown: '320' },
  ],
  ...overrides,
});

function prepared(overrides: Partial<PlannerExportInput> = {}) {
  const result = preparePlannerExport(input(overrides), CONTEXT);
  if (!result.ok) throw result.error;
  return result.value;
}

describe('parseShownVolume', () => {
  it.each([
    ['10 – 100', 10, 100],
    ['1K – 10K', 1_000, 10_000],
    ['1k-10k', 1_000, 10_000],
    ['100 to 1,000', 100, 1_000],
    ['1,000 — 10,000', 1_000, 10_000],
    ['10K – 100K', 10_000, 100_000],
    ['1M – 10M', 1_000_000, 10_000_000],
    ['1 พัน – 1 หมื่น', 1_000, 10_000],
    ['1 แสน ถึง 1 ล้าน', 100_000, 1_000_000],
    ['0 – 10', 0, 10],
    ['1300', 1_300, 1_300],
    ['1,300', 1_300, 1_300],
    ['1.3K', 1_300, 1_300],
    ['2.25K', 2_250, 2_250],
    ['  320 ', 320, 320],
    ['0', 0, 0],
  ])('reads %j as %d–%d', (shown, min, max) => {
    expect(parseShownVolume(shown)).toEqual({ min, max });
  });

  it.each([
    '',
    '–',
    'n/a',
    '1.5',
    '1.2345K',
    '100 – 10',
    '1,00',
    '10 ~ 100',
    '1B',
    '10 – 100 – 1K',
    '-10',
    '20M – 20000M',
    '99999999999999999999',
  ])('refuses %j rather than guess', (shown) => {
    expect(parseShownVolume(shown)).toBeUndefined();
  });

  it('never returns a range out of order or out of bounds', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 40 }), (shown) => {
        const range = parseShownVolume(shown) ?? { min: 0, max: 0 };
        expect(Number.isSafeInteger(range.min)).toBe(true);
        expect(Number.isSafeInteger(range.max)).toBe(true);
        expect(range.min).toBeGreaterThanOrEqual(0);
        expect(range.min).toBeLessThanOrEqual(range.max);
        expect(range.max).toBeLessThanOrEqual(MAX_PLANNER_VOLUME);
      }),
    );
  });

  it('round-trips any whole-number range it is given', () => {
    fc.assert(
      fc.property(fc.nat({ max: 1_000_000 }), fc.nat({ max: 1_000_000 }), (a, b) => {
        const [min, max] = a <= b ? [a, b] : [b, a];
        expect(parseShownVolume(`${String(min)} – ${String(max)}`)).toEqual({ min, max });
      }),
    );
  });
});

describe('preparePlannerExport', () => {
  it('keeps the export pending, each row with its key, the shown text and its range', () => {
    expect(prepared()).toEqual({
      id: CONTEXT.id,
      tenantId: CONTEXT.tenantId,
      brandId: CONTEXT.brandId,
      label: 'Seed keywords sound healing',
      exportedOn: '2026-12-03',
      periodFrom: '2025-12-01',
      periodTo: '2026-11-30',
      locations: 'Thailand',
      language: 'Thai',
      rowCount: 3,
      status: 'pending_approval',
      openApprovalId: CONTEXT.approvalId,
      evidenceId: null,
      requestedBy: CONTEXT.requestedBy,
      decidedBy: null,
      decidedAt: null,
      createdAt: NOW,
      updatedAt: NOW,
      rows: [
        { query: 'sound bath', shown: '1K – 10K', min: 1_000, max: 10_000 },
        { query: 'ซาวด์บาธ ที่บ้าน', shown: '10 – 100', min: 10, max: 100 },
        { query: 'mindfulness องค์กร', shown: '320', min: 320, max: 320 },
      ],
    });
  });

  it('keys queries like the keyword universe does', () => {
    expect(queryKey('  Sound​  BATH\n')).toBe('sound bath');
  });

  it.each([
    [{ label: '' }, 'label'],
    [{ label: 'x'.repeat(121) }, 'label'],
    [{ locations: ' ' }, 'locations'],
    [{ language: 'y'.repeat(121) }, 'language'],
    [{ exportedOn: '2026-02-30' }, 'exportedOn'],
    [{ exportedOn: '2026-12-04' }, 'exportedOn'],
    [{ exportedOn: '2025-12-02', periodFrom: '2025-01-01', periodTo: '2025-11-30' }, 'exportedOn'],
    [{ periodFrom: 'last year' }, 'periodFrom'],
    [{ periodTo: '2026-13-01' }, 'periodTo'],
    [{ periodFrom: '2026-12-01', periodTo: '2026-11-30' }, 'periodTo'],
    [{ periodTo: '2026-12-04', exportedOn: '2026-12-03' }, 'periodTo'],
    [{ periodFrom: '2021-11-01' }, 'periodFrom'],
    [{ rows: [] }, 'rows'],
    [{ rows: [{ query: ' ', shown: '10 – 100' }] }, 'rows.0.query'],
    [{ rows: [{ query: 'q'.repeat(151), shown: '10 – 100' }] }, 'rows.0.query'],
    [{ rows: [{ query: 'sound bath', shown: '' }] }, 'rows.0.shown'],
    [{ rows: [{ query: 'sound bath', shown: '1'.repeat(41) }] }, 'rows.0.shown'],
    [
      {
        rows: [
          { query: 'a', shown: '10' },
          { query: 'b', shown: 'about ten' },
        ],
      },
      'rows.1.shown',
    ],
  ] as const)('refuses %j (field %s)', (overrides, field) => {
    expect(preparePlannerExport(input(overrides), CONTEXT)).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', details: { field } },
    });
  });

  it('refuses more than the row limit', () => {
    const rows = Array.from({ length: MAX_PLANNER_ROWS + 1 }, (_, index) => ({
      query: `q${String(index)}`,
      shown: '10',
    }));
    expect(preparePlannerExport(input({ rows }), CONTEXT)).toMatchObject({
      ok: false,
      error: { details: { field: 'rows' } },
    });
    expect(
      preparePlannerExport(input({ rows: rows.slice(0, MAX_PLANNER_ROWS) }), CONTEXT),
    ).toMatchObject({ ok: true, value: { rowCount: MAX_PLANNER_ROWS } });
  });

  it('refuses a query twice, after keying', () => {
    expect(
      preparePlannerExport(
        input({
          rows: [
            { query: 'Sound Bath', shown: '10' },
            { query: 'sound  bath', shown: '20' },
          ],
        }),
        CONTEXT,
      ),
    ).toMatchObject({
      ok: false,
      error: {
        code: 'CONFLICT',
        details: { reason: 'duplicate_query', field: 'rows.1', query: 'sound bath' },
      },
    });
  });

  it('refuses personal data in any text it keeps', () => {
    for (const overrides of [
      { label: 'From @somebody' },
      { locations: 'call 081-234-5678' },
      { rows: [{ query: 'mail me a@example.com', shown: '10' }] },
      { rows: [{ query: 'facebook.com/someone', shown: '10' }] },
    ]) {
      expect(preparePlannerExport(input(overrides), CONTEXT)).toMatchObject({
        ok: false,
        error: { code: 'CONFLICT', details: { reason: 'personal_data_in_evidence' } },
      });
    }
  });

  it('accepts the oldest export day still fresh and a four-year period', () => {
    expect(
      preparePlannerExport(
        input({ exportedOn: '2025-12-03', periodFrom: '2021-12-03', periodTo: '2025-11-30' }),
        CONTEXT,
      ),
    ).toMatchObject({ ok: true });
  });
});

describe('decidePlannerExport', () => {
  it('approves with the evidence its approval recorded', () => {
    const later = new Date('2026-12-04T01:00:00Z');
    expect(decidePlannerExport(prepared(), 'approve', PERSON, EVIDENCE, later)).toMatchObject({
      ok: true,
      value: {
        status: 'approved',
        openApprovalId: null,
        evidenceId: EVIDENCE,
        decidedBy: PERSON,
        decidedAt: later,
        updatedAt: later,
      },
    });
  });

  it('rejects without evidence and keeps the export for the record', () => {
    expect(decidePlannerExport(prepared(), 'reject', PERSON, null, NOW)).toMatchObject({
      ok: true,
      value: { status: 'rejected', evidenceId: null, openApprovalId: null, decidedBy: PERSON },
    });
  });

  it('refuses a second decision', () => {
    const decided = decidePlannerExport(prepared(), 'reject', PERSON, null, NOW);
    if (!decided.ok) throw decided.error;
    expect(decidePlannerExport(decided.value, 'approve', PERSON, EVIDENCE, NOW)).toMatchObject({
      ok: false,
      error: {
        code: 'CONFLICT',
        details: { reason: 'invalid_transition', from: 'rejected', to: 'approved' },
      },
    });
    expect(decidePlannerExport(decided.value, 'reject', PERSON, null, NOW)).toMatchObject({
      ok: false,
      error: { details: { to: 'rejected' } },
    });
  });

  it('treats an approval without evidence (or a rejection with it) as a bug', () => {
    expect(() => decidePlannerExport(prepared(), 'approve', PERSON, null, NOW)).toThrow();
    expect(() => decidePlannerExport(prepared(), 'reject', PERSON, EVIDENCE, NOW)).toThrow();
  });
});

describe('plannerEvidenceInput', () => {
  it('describes the export as manual Keyword Planner evidence that passes the evidence rules', () => {
    const plannerExport = prepared({
      label: 'ก'.repeat(120),
      locations: 'L'.repeat(120),
      language: 'T'.repeat(120),
    });
    const evidence = plannerEvidenceInput(plannerExport);
    expect(evidence).toMatchObject({
      sourceType: 'keyword_planner',
      method: 'manual',
      metric: { label: 'keywords', value: 3 },
      observedOn: '2026-12-03',
    });
    expect(evidence.dataset).toContain('2025-12-01–2026-11-30');
    // Even with every text at its longest, the evidence fits its own limits.
    expect(
      prepareEvidence(evidence, {
        id: EVIDENCE,
        tenantId: CONTEXT.tenantId,
        brandId: CONTEXT.brandId,
        recordedBy: { type: 'user', id: PERSON },
        today: '2026-12-03',
        now: NOW,
        viaPlannerExport: true,
      }),
    ).toMatchObject({ ok: true, value: { redactedItems: 0 } });
  });
});
