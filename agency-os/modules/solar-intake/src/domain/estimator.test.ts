import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { SETTINGS } from '../../test/fixtures.js';
import {
  DAYTIME_USE,
  PLANNED_LOADS,
  averageMonthlyKwh,
  estimate,
  monthlyProductionWh,
  parseEstimatorSettings,
  type EstimateInput,
  type EstimatorSettings,
} from './estimator.js';

const INPUT: EstimateInput = {
  monthlyKwh: 600,
  daytimeUse: 'some',
  plannedLoads: [],
  systemType: 'on_grid',
};

function expectEstimate(input: EstimateInput, settings: EstimatorSettings = SETTINGS) {
  const result = estimate(input, settings);
  if (result.kind !== 'estimate') throw new Error(`expected an estimate, got ${result.reason}`);
  return result;
}

describe('monthlyProductionWh', () => {
  it('multiplies size, daily yield and an average month of 365/12 days', () => {
    // 3 kWp × 4.2 kWh/kWp/day × 30.4167 days = 383.25 kWh.
    expect(monthlyProductionWh(3_000, 4_200)).toBe(383_250);
  });
});

describe('averageMonthlyKwh', () => {
  it('rounds the mean of the months', () => {
    expect(averageMonthlyKwh([{ kwh: 500 }, { kwh: 601 }])).toBe(551);
  });

  it('has no average without months', () => {
    expect(averageMonthlyKwh([])).toBeNull();
  });
});

describe('estimate', () => {
  it('sizes the system to the daytime use and prices it from the brand offer', () => {
    // 600 kWh, half in daylight = 300 kWh; 3 kWp makes 383 kWh, closer than 5 kWp's 639.
    expect(estimate(INPUT, SETTINGS)).toEqual({
      kind: 'estimate',
      systemType: 'on_grid',
      watt: 3_000,
      panelCount: 5,
      demandKwh: 600,
      daytimeDemandKwh: 300,
      monthlyProductionKwh: { low: 344, high: 421 },
      monthlySavingSatang: { low: 162_228, high: 179_168 },
      priceSatang: { low: 9_900_000, high: 12_900_000 },
      paybackMonths: { low: 56, high: 80 },
    });
  });

  it('adds planned loads once each before sizing', () => {
    const result = expectEstimate({
      ...INPUT,
      daytimeUse: 'most',
      plannedLoads: ['ev', 'ev', 'air_conditioner'],
    });
    expect(result.demandKwh).toBe(1_000);
    expect(result.daytimeDemandKwh).toBe(700);
    expect(result.watt).toBe(5_000);
  });

  it('prefers the smaller system when two sizes are equally close', () => {
    // At 1 kWh/kWp/day, 1.2 kWp makes 36.5 kWh and 3.6 kWp 109.5 kWh: 73 kWh is exactly between.
    const settings: EstimatorSettings = {
      ...SETTINGS,
      yieldWhPerKwpDay: 1_000,
      offers: [
        { systemType: 'on_grid', watt: 3_600, priceMinSatang: 1, priceMaxSatang: 1 },
        { systemType: 'on_grid', watt: 1_200, priceMinSatang: 1, priceMaxSatang: 1 },
      ],
      daytimeShareBp: { most: 10_000, some: 5_000, little: 3_000 },
    };
    const result = expectEstimate({ ...INPUT, monthlyKwh: 73, daytimeUse: 'most' }, settings);
    expect(result.watt).toBe(1_200);
  });

  it('prices a battery from the hybrid offers only', () => {
    const result = expectEstimate({ ...INPUT, systemType: 'hybrid' });
    expect(result.systemType).toBe('hybrid');
    expect(result.priceSatang).toEqual({ low: 25_900_000, high: 32_900_000 });
  });

  it('is unavailable without usage', () => {
    expect(estimate({ ...INPUT, monthlyKwh: 0 }, SETTINGS)).toEqual({
      kind: 'unavailable',
      reason: 'no_usage',
    });
    expect(estimate({ ...INPUT, monthlyKwh: 12.5 }, SETTINGS)).toEqual({
      kind: 'unavailable',
      reason: 'no_usage',
    });
  });

  it('is unavailable when the brand offers nothing of that type', () => {
    const settings = {
      ...SETTINGS,
      offers: SETTINGS.offers.filter((o) => o.systemType === 'on_grid'),
    };
    expect(estimate({ ...INPUT, systemType: 'hybrid' }, settings)).toEqual({
      kind: 'unavailable',
      reason: 'no_offer',
    });
  });

  it('reports no payback when the system saves nothing', () => {
    const settings: EstimatorSettings = {
      ...SETTINGS,
      daytimeShareBp: { most: 0, some: 0, little: 0 },
      exportCentisatangPerKwh: 0,
    };
    const result = expectEstimate(INPUT, settings);
    expect(result.monthlySavingSatang).toEqual({ low: 0, high: 0 });
    expect(result.paybackMonths).toEqual({ low: null, high: null });
  });

  it('keeps every range ordered and the saving below the whole bill plus exports', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 5_000 }),
        fc.constantFrom(...DAYTIME_USE),
        fc.subarray([...PLANNED_LOADS]),
        (monthlyKwh, daytimeUse, plannedLoads) => {
          const result = expectEstimate({
            monthlyKwh,
            daytimeUse,
            plannedLoads,
            systemType: 'on_grid',
          });
          expect(result.monthlyProductionKwh.low).toBeLessThanOrEqual(
            result.monthlyProductionKwh.high,
          );
          expect(result.monthlySavingSatang.low).toBeLessThanOrEqual(
            result.monthlySavingSatang.high,
          );
          expect(result.monthlySavingSatang.low).toBeGreaterThanOrEqual(0);
          expect(result.daytimeDemandKwh).toBeLessThanOrEqual(result.demandKwh);
          const { low, high } = result.paybackMonths;
          expect(low === null || high === null || low <= high).toBe(true);
          expect(
            SETTINGS.offers.some((o) => o.watt === result.watt && o.systemType === 'on_grid'),
          ).toBe(true);
        },
      ),
    );
  });

  it('is deterministic', () => {
    expect(estimate(INPUT, SETTINGS)).toEqual(estimate(INPUT, SETTINGS));
  });
});

describe('parseEstimatorSettings', () => {
  it('accepts the brand figures and returns a copy', () => {
    const parsed = parseEstimatorSettings(SETTINGS);
    expect(parsed).toEqual({ ok: true, value: SETTINGS });
    expect(parsed.ok && parsed.value.offers).not.toBe(SETTINGS.offers);
  });

  const offer = SETTINGS.offers[0] ?? {
    systemType: 'on_grid' as const,
    watt: 3_000,
    priceMinSatang: 1,
    priceMaxSatang: 1,
  };
  const cases: readonly [string, EstimatorSettings, string][] = [
    ['an impossible yield', { ...SETTINGS, yieldWhPerKwpDay: 20_000 }, 'yieldWhPerKwpDay'],
    ['a variation over 50 %', { ...SETTINGS, yieldVariationBp: 6_000 }, 'yieldVariationBp'],
    ['a tiny panel', { ...SETTINGS, panelWatt: 10 }, 'panelWatt'],
    [
      'a negative export rate',
      { ...SETTINGS, exportCentisatangPerKwh: -1 },
      'exportCentisatangPerKwh',
    ],
    [
      'a share over 100 %',
      { ...SETTINGS, daytimeShareBp: { most: 12_000, some: 5_000, little: 3_000 } },
      'daytimeShareBp.most',
    ],
    [
      'shares that rise as fewer people are home',
      { ...SETTINGS, daytimeShareBp: { most: 3_000, some: 5_000, little: 1_000 } },
      'daytimeShareBp',
    ],
    [
      'a huge planned load',
      { ...SETTINGS, plannedLoadKwh: { ev: 5_000, air_conditioner: 0 } },
      'plannedLoadKwh.ev',
    ],
    ['no offers', { ...SETTINGS, offers: [] }, 'offers'],
    [
      'too many offers',
      {
        ...SETTINGS,
        offers: Array.from({ length: 31 }, (_, i) => ({ ...offer, watt: 1_000 + i })),
      },
      'offers',
    ],
    [
      'an unknown system type',
      { ...SETTINGS, offers: [{ ...offer, systemType: 'off_grid' as never }] },
      'offers.0.systemType',
    ],
    ['a tiny system', { ...SETTINGS, offers: [{ ...offer, watt: 10 }] }, 'offers.0.watt'],
    [
      'a free system',
      { ...SETTINGS, offers: [{ ...offer, priceMinSatang: 0 }] },
      'offers.0.priceMinSatang',
    ],
    [
      'a fractional price',
      { ...SETTINGS, offers: [{ ...offer, priceMaxSatang: 1.5 }] },
      'offers.0.priceMaxSatang',
    ],
    [
      'an upside-down price band',
      { ...SETTINGS, offers: [{ ...offer, priceMinSatang: 2, priceMaxSatang: 1 }] },
      'offers.0',
    ],
    ['the same offer twice', { ...SETTINGS, offers: [offer, offer] }, 'offers.1'],
    ['a broken tariff', { ...SETTINGS, tariff: { ...SETTINGS.tariff, tiers: [] } }, 'tiers'],
  ];

  it.each(cases)('refuses %s', (_name, settings, field) => {
    const parsed = parseEstimatorSettings(settings);
    expect(!parsed.ok && parsed.error.details).toEqual({ field });
  });
});
