import type { EstimatorSettings } from '../src/domain/estimator.js';
import type { Tariff } from '../src/domain/tariff.js';

/**
 * Test figures shaped like PEA's residential 1.1.2 schedule (three tiers, a service charge, Ft,
 * 7 % VAT). Test data only: real figures come from the brand's settings.
 */
export const TARIFF: Tariff = {
  serviceChargeSatang: 2_462,
  tiers: [
    { uptoKwh: 150, centisatangPerKwh: 32_484 },
    { uptoKwh: 400, centisatangPerKwh: 42_218 },
    { uptoKwh: null, centisatangPerKwh: 44_217 },
  ],
  ftCentisatangPerKwh: 3_972,
  vatBasisPoints: 700,
};

export const SETTINGS: EstimatorSettings = {
  yieldWhPerKwpDay: 4_200,
  yieldVariationBp: 1_000,
  panelWatt: 620,
  offers: [
    { systemType: 'on_grid', watt: 3_000, priceMinSatang: 9_900_000, priceMaxSatang: 12_900_000 },
    { systemType: 'on_grid', watt: 5_000, priceMinSatang: 14_900_000, priceMaxSatang: 18_900_000 },
    { systemType: 'on_grid', watt: 10_000, priceMinSatang: 26_900_000, priceMaxSatang: 32_900_000 },
    { systemType: 'hybrid', watt: 5_000, priceMinSatang: 25_900_000, priceMaxSatang: 32_900_000 },
  ],
  daytimeShareBp: { most: 7_000, some: 5_000, little: 3_000 },
  plannedLoadKwh: { ev: 250, air_conditioner: 150 },
  tariff: TARIFF,
  exportCentisatangPerKwh: 22_000,
};
