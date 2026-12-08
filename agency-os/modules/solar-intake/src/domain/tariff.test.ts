import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { TARIFF } from '../../test/fixtures.js';
import {
  MAX_MONTHLY_KWH,
  kwhForBill,
  monthlyBillSatang,
  parseTariff,
  type Tariff,
} from './tariff.js';

describe('monthlyBillSatang', () => {
  it('charges only the service charge with VAT for an empty month', () => {
    // 24.62 baht × 1.07 = 26.3434 baht.
    expect(monthlyBillSatang(TARIFF, 0)).toBe(2_634);
  });

  it('prices each tier at its own rate, adds Ft and the service charge, then VAT', () => {
    // 150 × 3.2484 + 250 × 4.2218 + 400 × 0.3972 + 24.62 = 1,726.21 baht; × 1.07 = 1,847.04.
    expect(monthlyBillSatang(TARIFF, 400)).toBe(184_704);
  });

  it('charges units above the last bound at the open tier rate', () => {
    const extra = monthlyBillSatang(TARIFF, 1_001) - monthlyBillSatang(TARIFF, 1_000);
    // One more unit: (4.4217 + 0.3972) × 1.07 ≈ 5.156 baht.
    expect(extra).toBeGreaterThanOrEqual(515);
    expect(extra).toBeLessThanOrEqual(516);
  });

  it('treats a fraction or a negative usage as whole, non-negative units', () => {
    expect(monthlyBillSatang(TARIFF, 400.9)).toBe(monthlyBillSatang(TARIFF, 400));
    expect(monthlyBillSatang(TARIFF, -5)).toBe(monthlyBillSatang(TARIFF, 0));
  });

  it('never falls as usage rises', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: MAX_MONTHLY_KWH - 1 }), (kwh) => {
        expect(monthlyBillSatang(TARIFF, kwh + 1)).toBeGreaterThanOrEqual(
          monthlyBillSatang(TARIFF, kwh),
        );
      }),
    );
  });
});

describe('kwhForBill', () => {
  it('turns a bill amount back into the most units it pays for', () => {
    expect(kwhForBill(TARIFF, 184_704)).toBe(400);
  });

  it('answers zero when the amount is below the service charge', () => {
    expect(kwhForBill(TARIFF, 100)).toBe(0);
  });

  it('is capped at the largest month the system accepts', () => {
    expect(kwhForBill(TARIFF, Number.MAX_SAFE_INTEGER)).toBe(MAX_MONTHLY_KWH);
  });

  it('round-trips: the bill of the answer fits the amount and one more unit does not', () => {
    fc.assert(
      fc.property(fc.integer({ min: 2_634, max: 5_000_000 }), (amount) => {
        const kwh = kwhForBill(TARIFF, amount);
        expect(monthlyBillSatang(TARIFF, kwh)).toBeLessThanOrEqual(amount);
        expect(monthlyBillSatang(TARIFF, kwh + 1)).toBeGreaterThan(amount);
      }),
    );
  });
});

describe('parseTariff', () => {
  it('accepts a well-formed tariff and returns a copy', () => {
    const parsed = parseTariff(TARIFF);
    expect(parsed).toEqual({ ok: true, value: TARIFF });
    expect(parsed.ok && parsed.value.tiers).not.toBe(TARIFF.tiers);
  });

  it('accepts a negative Ft as long as every rate stays positive', () => {
    expect(parseTariff({ ...TARIFF, ftCentisatangPerKwh: -1_171 }).ok).toBe(true);
  });

  const cases: readonly [string, Tariff, string][] = [
    ['no tiers', { ...TARIFF, tiers: [] }, 'tiers'],
    [
      'too many tiers',
      {
        ...TARIFF,
        tiers: [
          ...Array.from({ length: 10 }, (_, i) => ({ uptoKwh: i + 1, centisatangPerKwh: 1 })),
          { uptoKwh: null, centisatangPerKwh: 1 },
        ],
      },
      'tiers',
    ],
    [
      'a bounded last tier',
      { ...TARIFF, tiers: [{ uptoKwh: 150, centisatangPerKwh: 30_000 }] },
      'tiers.0',
    ],
    [
      'an open tier before the last',
      {
        ...TARIFF,
        tiers: [
          { uptoKwh: null, centisatangPerKwh: 30_000 },
          { uptoKwh: null, centisatangPerKwh: 40_000 },
        ],
      },
      'tiers.0',
    ],
    [
      'bounds that do not rise',
      {
        ...TARIFF,
        tiers: [
          { uptoKwh: 150, centisatangPerKwh: 30_000 },
          { uptoKwh: 150, centisatangPerKwh: 40_000 },
          { uptoKwh: null, centisatangPerKwh: 50_000 },
        ],
      },
      'tiers.1.uptoKwh',
    ],
    [
      'a zero rate',
      { ...TARIFF, tiers: [{ uptoKwh: null, centisatangPerKwh: 0 }] },
      'tiers.0.centisatangPerKwh',
    ],
    ['a rate that Ft cancels', { ...TARIFF, ftCentisatangPerKwh: -32_484 }, 'tiers.0'],
    [
      'a fractional rate',
      { ...TARIFF, tiers: [{ uptoKwh: null, centisatangPerKwh: 1.5 }] },
      'tiers.0.centisatangPerKwh',
    ],
    ['a negative service charge', { ...TARIFF, serviceChargeSatang: -1 }, 'serviceChargeSatang'],
    ['an absurd Ft', { ...TARIFF, ftCentisatangPerKwh: 2_000_000 }, 'ftCentisatangPerKwh'],
    ['an absurd VAT', { ...TARIFF, vatBasisPoints: 5_000 }, 'vatBasisPoints'],
  ];

  it.each(cases)('refuses %s', (_name, tariff, field) => {
    const parsed = parseTariff(tariff);
    expect(!parsed.ok && parsed.error.code).toBe('VALIDATION_FAILED');
    expect(!parsed.ok && parsed.error.details).toEqual({ field });
  });
});
