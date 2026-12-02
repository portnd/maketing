import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { addDays } from './local-date.js';
import {
  buildPerformanceView,
  capRatio,
  changeBp,
  MAX_RATIO_BP,
  costPerLead,
  isWindowDays,
  returnOnAdSpend,
  viewRange,
  type CampaignDay,
  type PerformanceView,
  type WindowDays,
} from './performance.js';

const ASOF = '2026-12-01';

function day(overrides: Partial<CampaignDay> & Pick<CampaignDay, 'date'>): CampaignDay {
  return {
    campaignId: '111',
    campaignName: 'Sound bath — Bangkok',
    currency: 'THB',
    spendMinor: 0,
    leads: 0,
    purchases: 0,
    purchaseValueMinor: 0,
    ...overrides,
  };
}

function view(rows: readonly CampaignDay[], windowDays: WindowDays = 7, complete = true) {
  const built = buildPerformanceView({ asOf: ASOF, windowDays, rows, complete });
  if (!built.ok) throw built.error;
  return built.value;
}

describe('ratios', () => {
  it('computes CPL in minor units, rounded half away from zero, null without leads', () => {
    expect(costPerLead(100_000n, 3n)).toBe(33_333n);
    expect(costPerLead(5n, 2n)).toBe(3n);
    expect(costPerLead(100n, 0n)).toBeNull();
    expect(costPerLead(0n, 4n)).toBe(0n);
  });

  it('computes ROAS in basis points of a ratio, null without spend', () => {
    expect(returnOnAdSpend(325_000n, 100_000n)).toBe(32_500n); // 3.25×
    expect(returnOnAdSpend(1n, 3n)).toBe(3_333n);
    expect(returnOnAdSpend(0n, 100n)).toBe(0n);
    expect(returnOnAdSpend(100n, 0n)).toBeNull();
  });

  it('caps ROAS and changes at 1e9 basis points either way', () => {
    expect(returnOnAdSpend(10n ** 15n, 1n)).toBe(MAX_RATIO_BP);
    expect(changeBp(10n ** 15n, 1n)).toBe(MAX_RATIO_BP);
    expect(capRatio(-(10n ** 12n))).toBe(-MAX_RATIO_BP);
    expect(capRatio(5n)).toBe(5n);
  });

  it('computes a change in basis points, null without a positive base', () => {
    expect(changeBp(150n, 100n)).toBe(5_000n);
    expect(changeBp(75n, 100n)).toBe(-2_500n);
    expect(changeBp(1n, 3n)).toBe(-6_667n);
    expect(changeBp(100n, 0n)).toBeNull();
  });
});

describe('viewRange', () => {
  it('reads both windows', () => {
    expect(viewRange(ASOF, 7)).toEqual({ from: '2026-11-18', to: ASOF });
    expect(viewRange(ASOF, 28)).toEqual({ from: '2026-10-07', to: ASOF });
  });

  it('reaches back to the start of the budget month when the windows do not', () => {
    expect(viewRange('2026-12-20', 7)).toEqual({ from: '2026-12-01', to: '2026-12-20' });
  });

  it('does not read a month that has not started', () => {
    expect(viewRange('2026-12-31', 7)).toEqual({ from: '2026-12-18', to: '2026-12-31' });
  });
});

describe('isWindowDays', () => {
  it('accepts the two windows only', () => {
    expect(isWindowDays(7)).toBe(true);
    expect(isWindowDays(28)).toBe(true);
    expect(isWindowDays(14)).toBe(false);
    expect(isWindowDays('7')).toBe(false);
  });
});

describe('buildPerformanceView', () => {
  it('sums each window per campaign and currency with CPL, ROAS and trends', () => {
    const result = view([
      // This window (2026-11-25 – 2026-12-01).
      day({
        date: '2026-11-25',
        spendMinor: 60_000,
        leads: 2,
        purchases: 1,
        purchaseValueMinor: 250_000,
      }),
      day({ date: ASOF, spendMinor: 40_000, leads: 2 }),
      // Previous window (2026-11-18 – 2026-11-24).
      day({
        date: '2026-11-18',
        spendMinor: 80_000,
        leads: 2,
        purchases: 1,
        purchaseValueMinor: 100_000,
      }),
      // Outside both windows: ignored.
      day({ date: '2026-11-10', spendMinor: 999_999, leads: 99 }),
    ]);
    expect(result.current).toEqual({ from: '2026-11-25', to: ASOF });
    expect(result.previous).toEqual({ from: '2026-11-18', to: '2026-11-24' });
    expect(result.campaigns).toEqual([
      {
        campaignId: '111',
        campaignName: 'Sound bath — Bangkok',
        currency: 'THB',
        current: {
          spendMinor: 100_000,
          leads: 4,
          purchases: 1,
          purchaseValueMinor: 250_000,
          cplMinor: 25_000,
          roasBp: 25_000,
        },
        previous: {
          spendMinor: 80_000,
          leads: 2,
          purchases: 1,
          purchaseValueMinor: 100_000,
          cplMinor: 40_000,
          roasBp: 12_500,
        },
        trend: {
          spendBp: 2_500,
          leadsBp: 10_000,
          purchasesBp: 0,
          // 25,000 vs 40,000 satang per lead: −37.5%.
          cplBp: -3_750,
          // 2.5× vs 1.25×: +100%.
          roasBp: 10_000,
        },
        // 100,000 / 7 = 14,285.7 → rounded up.
        averageDailySpendMinor: 14_286,
      },
    ]);
  });

  it('keeps the name from the campaign’s latest day and orders by spend', () => {
    const result = view([
      day({ date: '2026-11-26', campaignName: 'Old name', spendMinor: 10 }),
      day({ date: '2026-11-30', campaignName: 'New name', spendMinor: 10 }),
      day({ date: '2026-11-27', campaignName: 'Older name', spendMinor: 10 }),
      day({ date: '2026-11-27', campaignId: '222', campaignName: 'Big', spendMinor: 500 }),
      day({ date: '2026-11-27', campaignId: '333', campaignName: 'Tie', spendMinor: 30 }),
    ]);
    expect(result.campaigns.map((c) => [c.campaignId, c.campaignName])).toEqual([
      ['222', 'Big'],
      ['111', 'New name'],
      ['333', 'Tie'],
    ]);
  });

  it('keeps currencies apart and totals them separately', () => {
    const result = view([
      day({ date: ASOF, spendMinor: 100, leads: 1 }),
      day({ date: ASOF, campaignId: '222', currency: 'USD', spendMinor: 300, leads: 1 }),
      day({ date: ASOF, campaignId: '333', currency: 'THB', spendMinor: 50 }),
    ]);
    expect(
      result.currencies.map((c) => [c.currency, c.current.spendMinor, c.current.leads]),
    ).toEqual([
      ['THB', 150, 1],
      ['USD', 300, 1],
    ]);
  });

  it('gives null ratios and trends when there is nothing to divide by', () => {
    const result = view([day({ date: ASOF, spendMinor: 0, leads: 0 })]);
    const [campaign] = result.campaigns;
    expect(campaign?.current).toMatchObject({ cplMinor: null, roasBp: null });
    expect(campaign?.trend).toEqual({
      spendBp: null,
      leadsBp: null,
      purchasesBp: null,
      cplBp: null,
      roasBp: null,
    });
    expect(campaign?.averageDailySpendMinor).toBe(0);
  });

  it('reports the budget month: the month after asOf, its spend so far and days left', () => {
    const result = view([
      day({ date: '2026-11-30', spendMinor: 7_000 }),
      day({ date: ASOF, spendMinor: 5_000 }),
    ]);
    // The first budget day is 2026-12-02: December, with 30 days left including it.
    expect(result.budgetMonth).toEqual({ month: '2026-12', remainingDays: 30 });
    expect(result.currencies[0]?.monthToDateSpendMinor).toBe(5_000);
  });

  it('starts a new month with nothing spent when asOf is a month’s last day', () => {
    const built = buildPerformanceView({
      asOf: '2026-12-31',
      windowDays: 7,
      rows: [day({ date: '2026-12-31', spendMinor: 5_000 })],
      complete: true,
    });
    expect(built.ok && built.value.budgetMonth).toEqual({ month: '2027-01', remainingDays: 31 });
    expect(built.ok && built.value.currencies[0]?.monthToDateSpendMinor).toBe(0);
  });

  it('counts month-to-date spend before the windows (a 7-day window late in the month)', () => {
    const built = buildPerformanceView({
      asOf: '2026-12-20',
      windowDays: 7,
      rows: [
        day({ date: '2026-12-02', spendMinor: 1_000 }),
        day({ date: '2026-12-20', spendMinor: 2_000 }),
      ],
      complete: true,
    });
    expect(built.ok && built.value.currencies[0]?.monthToDateSpendMinor).toBe(3_000);
    // The early-December day is in neither window, so no campaign row counts it.
    expect(built.ok && built.value.campaigns[0]?.current.spendMinor).toBe(2_000);
  });

  it('carries completeness through', () => {
    expect(view([], 7, false).complete).toBe(false);
    expect(view([]).campaigns).toEqual([]);
  });

  it.each(['spendMinor', 'leads', 'purchases', 'purchaseValueMinor'] as const)(
    'refuses a negative or fractional %s',
    (field) => {
      const built = buildPerformanceView({
        asOf: ASOF,
        windowDays: 7,
        rows: [day({ date: ASOF }), day({ date: ASOF, [field]: -1 })],
        complete: true,
      });
      expect(built).toMatchObject({
        ok: false,
        error: { code: 'VALIDATION_FAILED', details: { row: 1, field } },
      });
    },
  );
});

describe('buildPerformanceView properties', () => {
  const windowArb = fc.constantFrom<WindowDays>(7, 28);
  const rowsArb = (windowDays: WindowDays) =>
    fc.array(
      fc.record({
        offset: fc.integer({ min: 0, max: 2 * windowDays + 5 }),
        campaignId: fc.constantFrom('1', '2', '3', '4'),
        currency: fc.constantFrom('THB', 'USD'),
        spendMinor: fc.integer({ min: 0, max: 1_000_000_000 }),
        leads: fc.integer({ min: 0, max: 10_000 }),
        purchases: fc.integer({ min: 0, max: 10_000 }),
        purchaseValueMinor: fc.integer({ min: 0, max: 1_000_000_000 }),
      }),
      { maxLength: 60 },
    );
  const toRows = (
    generated: readonly {
      offset: number;
      campaignId: string;
      currency: string;
      spendMinor: number;
      leads: number;
      purchases: number;
      purchaseValueMinor: number;
    }[],
  ): CampaignDay[] =>
    generated.map(({ offset, ...rest }) => ({
      ...rest,
      date: addDays(ASOF, -offset),
      campaignName: `Campaign ${rest.campaignId}`,
    }));

  const build = (rows: CampaignDay[], windowDays: WindowDays): PerformanceView =>
    view(rows, windowDays);

  it('never divides by zero and never goes negative', () => {
    fc.assert(
      fc.property(
        windowArb.chain((w) => fc.tuple(fc.constant(w), rowsArb(w))),
        ([windowDays, generated]) => {
          const result = build(toRows(generated), windowDays);
          for (const entry of [...result.campaigns, ...result.currencies]) {
            for (const period of [entry.current, entry.previous]) {
              expect(period.spendMinor).toBeGreaterThanOrEqual(0);
              expect(period.leads).toBeGreaterThanOrEqual(0);
              expect(period.purchases).toBeGreaterThanOrEqual(0);
              expect(period.purchaseValueMinor).toBeGreaterThanOrEqual(0);
              expect(period.cplMinor === null).toBe(period.leads === 0);
              expect(period.roasBp === null).toBe(period.spendMinor === 0);
              expect(period.cplMinor ?? 0).toBeGreaterThanOrEqual(0);
              expect(period.roasBp ?? 0).toBeGreaterThanOrEqual(0);
            }
            expect(entry.trend.spendBp === null).toBe(entry.previous.spendMinor === 0);
            // A share can fall at most 100%.
            for (const value of Object.values(entry.trend)) {
              expect(value ?? 0).toBeGreaterThanOrEqual(-10_000);
            }
          }
          for (const campaign of result.campaigns) {
            expect(campaign.averageDailySpendMinor).toBeGreaterThanOrEqual(0);
            expect(campaign.averageDailySpendMinor * windowDays).toBeGreaterThanOrEqual(
              campaign.current.spendMinor,
            );
          }
        },
      ),
    );
  });

  it('adds up: campaigns per currency sum to the currency totals', () => {
    fc.assert(
      fc.property(rowsArb(7), (generated) => {
        const result = build(toRows(generated), 7);
        for (const currency of result.currencies) {
          const campaigns = result.campaigns.filter((c) => c.currency === currency.currency);
          for (const period of ['current', 'previous'] as const) {
            expect(campaigns.reduce((sum, c) => sum + c[period].spendMinor, 0)).toBe(
              currency[period].spendMinor,
            );
            expect(campaigns.reduce((sum, c) => sum + c[period].leads, 0)).toBe(
              currency[period].leads,
            );
          }
        }
      }),
    );
  });

  it('scales: multiplying every count by k multiplies the totals and keeps every ratio and trend', () => {
    fc.assert(
      fc.property(rowsArb(7), fc.integer({ min: 2, max: 1_000 }), (generated, k) => {
        const rows = toRows(generated);
        const base = build(rows, 7);
        const scaled = build(
          rows.map((row) => ({
            ...row,
            spendMinor: row.spendMinor * k,
            leads: row.leads * k,
            purchases: row.purchases * k,
            purchaseValueMinor: row.purchaseValueMinor * k,
          })),
          7,
        );
        expect(scaled.campaigns.length).toBe(base.campaigns.length);
        for (const [index, campaign] of base.campaigns.entries()) {
          const other = scaled.campaigns[index];
          expect(other?.campaignId).toBe(campaign.campaignId);
          expect(other?.current.spendMinor).toBe(campaign.current.spendMinor * k);
          expect(other?.current.leads).toBe(campaign.current.leads * k);
          expect(other?.current.purchaseValueMinor).toBe(campaign.current.purchaseValueMinor * k);
          expect(other?.current.cplMinor).toBe(campaign.current.cplMinor);
          expect(other?.current.roasBp).toBe(campaign.current.roasBp);
          expect(other?.trend).toEqual(campaign.trend);
        }
        for (const [index, currency] of base.currencies.entries()) {
          expect(scaled.currencies[index]?.monthToDateSpendMinor).toBe(
            currency.monthToDateSpendMinor * k,
          );
        }
      }),
    );
  });

  it('does not depend on the order of the rows', () => {
    fc.assert(
      fc.property(rowsArb(7), (generated) => {
        const rows = toRows(generated);
        expect(build([...rows].reverse(), 7).currencies).toEqual(build(rows, 7).currencies);
      }),
    );
  });
});
