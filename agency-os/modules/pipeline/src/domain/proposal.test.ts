import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { BrandId, DealId, ProposalId } from './ids.js';
import {
  computeTotals,
  MAX_LINES,
  recordOutcome,
  validateProposal,
  type Proposal,
  type ProposalInput,
} from './proposal.js';

// 2026-12-02 10:00 in Bangkok.
const NOW = new Date('2026-12-02T03:00:00Z');

const input = (overrides: Partial<ProposalInput> = {}): ProposalInput => ({
  title: 'Sound bath workshop for 40 people',
  lines: [
    { description: 'Workshop 90 นาที', quantity: 2, unitPriceMinor: 2_500_000 },
    { description: 'อุปกรณ์และเสื่อ', quantity: 40, unitPriceMinor: 15_000 },
  ],
  validUntil: '2026-12-31',
  bodyMarkdown: '# ข้อเสนอ\n\nรายละเอียด',
  ...overrides,
});

describe('computeTotals', () => {
  it('applies the discount before VAT and rounds VAT half up to the satang', () => {
    // subtotal 5,600,000; taxable 5,599,999; VAT 7% = 391,999.93 → 392,000.
    expect(
      computeTotals(
        [
          { quantity: 2, unitPriceMinor: 2_500_000 },
          { quantity: 40, unitPriceMinor: 15_000 },
        ],
        1,
        700,
      ),
    ).toEqual({
      subtotalMinor: 5_600_000,
      discountMinor: 1,
      vatRateBp: 700,
      vatMinor: 392_000,
      totalMinor: 5_991_999,
    });
  });

  it('rounds exactly half a satang up and below half down', () => {
    // 50 × 7% = 3.5 → 4; 7 × 7% = 0.49 → 0.
    expect(computeTotals([{ quantity: 1, unitPriceMinor: 50 }], 0, 700).vatMinor).toBe(4);
    expect(computeTotals([{ quantity: 1, unitPriceMinor: 7 }], 0, 700).vatMinor).toBe(0);
  });

  it('charges no VAT at a zero rate', () => {
    expect(computeTotals([{ quantity: 3, unitPriceMinor: 100 }], 50, 0)).toEqual({
      subtotalMinor: 300,
      discountMinor: 50,
      vatRateBp: 0,
      vatMinor: 0,
      totalMinor: 250,
    });
  });

  const line = fc.record({
    quantity: fc.integer({ min: 1, max: 10_000 }),
    unitPriceMinor: fc.integer({ min: 0, max: 100_000_000 }),
  });

  it('property: total = Σ lines − discount + VAT, never negative, VAT within half a satang', () => {
    fc.assert(
      fc.property(
        fc.array(line, { minLength: 1, maxLength: MAX_LINES }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.integer({ min: 0, max: 3_000 }),
        (lines, share, rate) => {
          const subtotal = lines.reduce((sum, l) => sum + l.quantity * l.unitPriceMinor, 0);
          const discount = Math.floor(subtotal * share);
          const totals = computeTotals(lines, discount, rate);
          expect(totals.subtotalMinor).toBe(subtotal);
          expect(totals.totalMinor).toBe(subtotal - discount + totals.vatMinor);
          expect(totals.totalMinor).toBeGreaterThanOrEqual(0);
          expect(totals.vatMinor).toBeGreaterThanOrEqual(0);
          const exact = ((subtotal - discount) * rate) / 10_000;
          expect(Math.abs(totals.vatMinor - exact)).toBeLessThanOrEqual(0.5 + 1e-6);
          for (const value of Object.values(totals)) {
            expect(Number.isSafeInteger(value)).toBe(true);
          }
        },
      ),
    );
  });

  it('property: a larger discount never raises the total', () => {
    fc.assert(
      fc.property(
        fc.array(line, { minLength: 1, maxLength: 10 }),
        fc.nat(),
        fc.nat(),
        (lines, a, b) => {
          const subtotal = computeTotals(lines, 0, 0).subtotalMinor;
          const small = Math.min(a, b) % (subtotal + 1);
          const large = Math.max(small, Math.max(a, b) % (subtotal + 1));
          expect(computeTotals(lines, large, 700).totalMinor).toBeLessThanOrEqual(
            computeTotals(lines, small, 700).totalMinor,
          );
        },
      ),
    );
  });
});

describe('validateProposal', () => {
  it('computes line totals and totals with Thai VAT by default', () => {
    expect(validateProposal(input({ discountMinor: 100_000 }), NOW)).toEqual({
      ok: true,
      value: {
        title: 'Sound bath workshop for 40 people',
        lines: [
          {
            description: 'Workshop 90 นาที',
            quantity: 2,
            unitPriceMinor: 2_500_000,
            lineTotalMinor: 5_000_000,
          },
          {
            description: 'อุปกรณ์และเสื่อ',
            quantity: 40,
            unitPriceMinor: 15_000,
            lineTotalMinor: 600_000,
          },
        ],
        validUntil: '2026-12-31',
        bodyMarkdown: '# ข้อเสนอ\n\nรายละเอียด',
        subtotalMinor: 5_600_000,
        discountMinor: 100_000,
        vatRateBp: 700,
        vatMinor: 385_000,
        totalMinor: 5_885_000,
      },
    });
  });

  it('accepts today (Bangkok) and exactly a year ahead as the validity date', () => {
    // 2026-12-01 18:00 UTC is already 2 December in Bangkok.
    const lateUtc = new Date('2026-12-01T18:00:00Z');
    expect(validateProposal(input({ validUntil: '2026-12-02' }), lateUtc)).toMatchObject({
      ok: true,
    });
    expect(validateProposal(input({ validUntil: '2027-12-02' }), NOW)).toMatchObject({ ok: true });
  });

  it.each([
    [{ title: ' ' }, 'title'],
    [{ lines: [] }, 'lines'],
    [
      {
        lines: Array.from({ length: MAX_LINES + 1 }, () => ({
          description: 'x',
          quantity: 1,
          unitPriceMinor: 1,
        })),
      },
      'lines',
    ],
    [{ lines: [{ description: '', quantity: 1, unitPriceMinor: 1 }] }, 'lines.0.description'],
    [{ lines: [{ description: 'x', quantity: 0, unitPriceMinor: 1 }] }, 'lines.0.quantity'],
    [{ lines: [{ description: 'x', quantity: 1.5, unitPriceMinor: 1 }] }, 'lines.0.quantity'],
    [{ lines: [{ description: 'x', quantity: 10_001, unitPriceMinor: 1 }] }, 'lines.0.quantity'],
    [{ lines: [{ description: 'x', quantity: 1, unitPriceMinor: -1 }] }, 'lines.0.unitPriceMinor'],
    [
      { lines: [{ description: 'x', quantity: 10_000, unitPriceMinor: 1_000_000_000_000 }] },
      'lines.0.unitPriceMinor',
    ],
    [
      {
        lines: [
          { description: 'a', quantity: 1, unitPriceMinor: 1_000_000_000_000 },
          { description: 'b', quantity: 1, unitPriceMinor: 1 },
        ],
      },
      'lines',
    ],
    [{ discountMinor: 5_600_001 }, 'discountMinor'],
    [{ discountMinor: -1 }, 'discountMinor'],
    [{ vatRateBp: 3_001 }, 'vatRateBp'],
    [{ vatRateBp: 7.5 }, 'vatRateBp'],
    [{ validUntil: '2026-12-01' }, 'validUntil'],
    [{ validUntil: '2027-12-03' }, 'validUntil'],
    [{ validUntil: '2026-02-30' }, 'validUntil'],
    [{ bodyMarkdown: '  ' }, 'bodyMarkdown'],
    [{ bodyMarkdown: 'x'.repeat(20_001) }, 'bodyMarkdown'],
  ])('refuses %o (%s)', (overrides, field) => {
    expect(validateProposal(input(overrides), NOW)).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', details: { field } },
    });
  });
});

describe('recordOutcome', () => {
  const proposal = (status: Proposal['status']): Proposal => ({
    id: '01938f3e-0000-7000-8000-0000000000f1' as ProposalId,
    brandId: '01938f3e-0000-7000-8000-0000000000b1' as BrandId,
    dealId: '01938f3e-0000-7000-8000-0000000000d1' as DealId,
    title: 't',
    currency: 'THB',
    lines: [],
    validUntil: '2026-12-31',
    bodyMarkdown: 'b',
    subtotalMinor: 0,
    discountMinor: 0,
    vatRateBp: 700,
    vatMinor: 0,
    totalMinor: 0,
    status,
    approvalId: null,
    decidedBy: null,
    decidedAt: null,
    decisionNote: null,
    sentBy: null,
    sentAt: null,
    outcomeAt: null,
    createdBy: { type: 'user', id: 'u' },
    createdAt: NOW,
    updatedAt: NOW,
  });

  it('records the answer to a sent proposal', () => {
    const later = new Date('2026-12-10T03:00:00Z');
    expect(recordOutcome(proposal('sent'), 'accepted', later)).toMatchObject({
      ok: true,
      value: { status: 'accepted', outcomeAt: later, updatedAt: later },
    });
  });

  it.each(['draft', 'approved', 'declined'] as const)('refuses one that is %s', (status) => {
    expect(recordOutcome(proposal(status), 'declined', NOW)).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT' },
    });
  });
});
