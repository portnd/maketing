import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { DEAL_STAGES, DEFAULT_STAGE_PROBABILITIES, type DealStage } from './deal.js';
import { buildForecast, type ForecastDeal } from './forecast.js';

// 2026-12-15 10:00 in Bangkok.
const NOW = new Date('2026-12-15T03:00:00Z');

const deal = (overrides: Partial<ForecastDeal> = {}): ForecastDeal => ({
  stage: 'proposal_sent',
  valueMinor: 1_000_000,
  currency: 'THB',
  expectedCloseDate: '2027-01-20',
  stageChangedAt: NOW,
  ...overrides,
});

describe('buildForecast', () => {
  it('weighs open deals by stage probability per month, per currency', () => {
    const forecast = buildForecast(
      [
        deal(),
        deal({ stage: 'negotiating', valueMinor: 2_000_000, expectedCloseDate: '2027-01-02' }),
        deal({ stage: 'lead', valueMinor: 500_000, expectedCloseDate: '2027-03-01' }),
        deal({ currency: 'USD', valueMinor: 10_000, expectedCloseDate: null }),
      ],
      DEFAULT_STAGE_PROBABILITIES,
      NOW,
    );
    expect(forecast).toEqual({
      asOf: '2026-12-15',
      currencies: [
        {
          currency: 'THB',
          months: [
            { month: '2027-01', weightedMinor: 1_900_000, openMinor: 3_000_000, dealCount: 2 },
            { month: '2027-03', weightedMinor: 50_000, openMinor: 500_000, dealCount: 1 },
          ],
          unscheduled: { weightedMinor: 0, openMinor: 0, dealCount: 0 },
          weightedTotalMinor: 1_950_000,
          openTotalMinor: 3_500_000,
          wonToDateMinor: 0,
          wonCount: 0,
        },
        {
          currency: 'USD',
          months: [],
          unscheduled: { weightedMinor: 5_000, openMinor: 10_000, dealCount: 1 },
          weightedTotalMinor: 5_000,
          openTotalMinor: 10_000,
          wonToDateMinor: 0,
          wonCount: 0,
        },
      ],
    });
  });

  it('counts an overdue open deal in the current month', () => {
    const forecast = buildForecast(
      [deal({ expectedCloseDate: '2026-10-31' })],
      DEFAULT_STAGE_PROBABILITIES,
      NOW,
    );
    expect(forecast.currencies[0]?.months).toEqual([
      { month: '2026-12', weightedMinor: 500_000, openMinor: 1_000_000, dealCount: 1 },
    ]);
  });

  it('sums deals won this Bangkok year at full value and leaves lost deals out', () => {
    const forecast = buildForecast(
      [
        deal({ stage: 'won', valueMinor: 300, stageChangedAt: new Date('2026-01-01T00:30:00Z') }),
        // 31 Dec 2025 23:30 in Bangkok: last year.
        deal({ stage: 'won', valueMinor: 999, stageChangedAt: new Date('2025-12-31T16:30:00Z') }),
        deal({ stage: 'lost', valueMinor: 5_000 }),
      ],
      DEFAULT_STAGE_PROBABILITIES,
      NOW,
    );
    expect(forecast.currencies).toEqual([
      {
        currency: 'THB',
        months: [],
        unscheduled: { weightedMinor: 0, openMinor: 0, dealCount: 0 },
        weightedTotalMinor: 0,
        openTotalMinor: 0,
        wonToDateMinor: 300,
        wonCount: 1,
      },
    ]);
  });

  it('rounds a bucket down once, never per deal', () => {
    const forecast = buildForecast(
      [deal({ valueMinor: 3 }), deal({ valueMinor: 3 })],
      { lead: 0, contacted: 0, proposal_sent: 33, negotiating: 33 },
      NOW,
    );
    // 2 × 3 × 33 / 100 = 1.98 → 1 (per deal it would be 0 + 0).
    expect(forecast.currencies[0]?.weightedTotalMinor).toBe(1);
  });

  it('is empty without deals', () => {
    expect(buildForecast([], DEFAULT_STAGE_PROBABILITIES, NOW)).toEqual({
      asOf: '2026-12-15',
      currencies: [],
    });
  });

  const anyDeal = fc.record({
    stage: fc.constantFrom<DealStage>(...DEAL_STAGES),
    valueMinor: fc.integer({ min: 0, max: 1_000_000_000_000 }),
    currency: fc.constantFrom('THB', 'USD'),
    expectedCloseDate: fc.option(
      fc
        .date({ min: new Date('2025-01-01'), max: new Date('2028-12-31'), noInvalidDate: true })
        .map((date) => date.toISOString().slice(0, 10)),
      { nil: null },
    ),
    stageChangedAt: fc.date({
      min: new Date('2025-01-01'),
      max: new Date('2026-12-15'),
      noInvalidDate: true,
    }),
  });

  it('property: every amount is a non-negative safe integer and the parts add up', () => {
    fc.assert(
      fc.property(fc.array(anyDeal, { maxLength: 40 }), (deals) => {
        for (const currency of buildForecast(deals, DEFAULT_STAGE_PROBABILITIES, NOW).currencies) {
          const buckets = [...currency.months, currency.unscheduled];
          for (const value of [
            currency.weightedTotalMinor,
            currency.openTotalMinor,
            currency.wonToDateMinor,
            ...buckets.flatMap((bucket) => [bucket.weightedMinor, bucket.openMinor]),
          ]) {
            expect(Number.isSafeInteger(value) && value >= 0).toBe(true);
          }
          expect(currency.weightedTotalMinor).toBeLessThanOrEqual(currency.openTotalMinor);
          expect(buckets.reduce((sum, bucket) => sum + bucket.dealCount, 0)).toBe(
            deals.filter(
              (d) => d.currency === currency.currency && d.stage !== 'won' && d.stage !== 'lost',
            ).length,
          );
        }
      }),
    );
  });

  it('property: raising one deal value never lowers any total of its currency', () => {
    fc.assert(
      fc.property(
        fc.array(anyDeal, { minLength: 1, maxLength: 20 }),
        fc.nat(),
        fc.integer({ min: 1, max: 1_000_000_000 }),
        (deals, pick, extra) => {
          const index = pick % deals.length;
          const target = deals[index];
          if (target === undefined) return;
          const raised = deals.map((d, i) =>
            i === index ? { ...d, valueMinor: d.valueMinor + extra } : d,
          );
          const before = buildForecast(deals, DEFAULT_STAGE_PROBABILITIES, NOW);
          const after = buildForecast(raised, DEFAULT_STAGE_PROBABILITIES, NOW);
          const find = (forecast: typeof before) =>
            forecast.currencies.find((c) => c.currency === target.currency);
          const a = find(before);
          const b = find(after);
          expect(b?.weightedTotalMinor).toBeGreaterThanOrEqual(a?.weightedTotalMinor ?? 0);
          expect(b?.openTotalMinor).toBeGreaterThanOrEqual(a?.openTotalMinor ?? 0);
          expect(b?.wonToDateMinor).toBeGreaterThanOrEqual(a?.wonToDateMinor ?? 0);
          for (const month of a?.months ?? []) {
            const later = b?.months.find((m) => m.month === month.month);
            expect(later?.weightedMinor).toBeGreaterThanOrEqual(month.weightedMinor);
          }
        },
      ),
    );
  });
});
