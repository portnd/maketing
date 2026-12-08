import { err, ok, type AppError, type Result } from '@agency-os/kernel';
import { MAX_MONTHLY_KWH, monthlyBillSatang, parseTariff, type Tariff } from './tariff.js';
import { integerIn, invalid } from './validation.js';

/**
 * The preliminary estimate (ADR 0051 §4). Pure: the same survey and the same brand figures always
 * give the same answer, so an old estimate can be explained from its stored settings version.
 * Every figure comes from the brand (none are hard-coded) and the result is a range labelled
 * "ประเมินเบื้องต้น"; an engineer confirms the price after the survey.
 */

export const SYSTEM_TYPES = ['on_grid', 'hybrid'] as const;
export type SystemType = (typeof SYSTEM_TYPES)[number];

/** Who is at home in daylight: decides how much of the usage solar can cover directly. */
export const DAYTIME_USE = ['most', 'some', 'little'] as const;
export type DaytimeUse = (typeof DAYTIME_USE)[number];

/** Loads the household plans to add, each adding the brand's kWh per month. */
export const PLANNED_LOADS = ['ev', 'air_conditioner'] as const;
export type PlannedLoad = (typeof PLANNED_LOADS)[number];

export interface Offer {
  readonly systemType: SystemType;
  /** Nameplate size in watts (5 kW = 5,000). */
  readonly watt: number;
  readonly priceMinSatang: number;
  readonly priceMaxSatang: number;
}

export interface EstimatorSettings {
  /** Average daily yield in Wh per kWp (4.2 kWh/kWp/day = 4,200). */
  readonly yieldWhPerKwpDay: number;
  /** How far a month's yield swings either way, in basis points; widens the ranges. */
  readonly yieldVariationBp: number;
  readonly panelWatt: number;
  readonly offers: readonly Offer[];
  /** Share of the month's usage that falls in daylight, per answer, in basis points. */
  readonly daytimeShareBp: Readonly<Record<DaytimeUse, number>>;
  readonly plannedLoadKwh: Readonly<Record<PlannedLoad, number>>;
  readonly tariff: Tariff;
  /** What the utility pays for an exported kWh. */
  readonly exportCentisatangPerKwh: number;
}

export interface EstimateInput {
  /** Average month, in whole kWh. */
  readonly monthlyKwh: number;
  readonly daytimeUse: DaytimeUse;
  readonly plannedLoads: readonly PlannedLoad[];
  readonly systemType: SystemType;
}

export interface Range {
  readonly low: number;
  readonly high: number;
}

export interface Estimate {
  readonly kind: 'estimate';
  readonly systemType: SystemType;
  readonly watt: number;
  readonly panelCount: number;
  /** Usage including planned loads, and the part of it in daylight (kWh per month). */
  readonly demandKwh: number;
  readonly daytimeDemandKwh: number;
  readonly monthlyProductionKwh: Range;
  readonly monthlySavingSatang: Range;
  readonly priceSatang: Range;
  /** Months to pay back: best case (low price, high saving) to worst; `null` when never. */
  readonly paybackMonths: { readonly low: number | null; readonly high: number | null };
}

export type EstimateUnavailableReason = 'no_usage' | 'no_offer';

export interface EstimateUnavailable {
  readonly kind: 'unavailable';
  readonly reason: EstimateUnavailableReason;
}

export const MAX_OFFERS = 30;
const MAX_OFFER_WATT = 1_000_000;
const MAX_PRICE_SATANG = 100_000_000_000; // 1,000 million baht
const MAX_PLANNED_LOAD_KWH = 2_000;
const MAX_EXPORT_CENTISATANG = 10_000_000;
const ENTITY = 'estimator settings';

/** Checks the brand's figures. Shares must not rise as fewer people are home. */
export function parseEstimatorSettings(
  input: EstimatorSettings,
): Result<EstimatorSettings, AppError> {
  const checks = [
    integerIn(ENTITY, 'yieldWhPerKwpDay', input.yieldWhPerKwpDay, 1_000, 8_000),
    integerIn(ENTITY, 'yieldVariationBp', input.yieldVariationBp, 0, 5_000),
    integerIn(ENTITY, 'panelWatt', input.panelWatt, 50, 2_000),
    integerIn(
      ENTITY,
      'exportCentisatangPerKwh',
      input.exportCentisatangPerKwh,
      0,
      MAX_EXPORT_CENTISATANG,
    ),
    ...DAYTIME_USE.map((use) =>
      integerIn(ENTITY, `daytimeShareBp.${use}`, input.daytimeShareBp[use], 0, 10_000),
    ),
    ...PLANNED_LOADS.map((load) =>
      integerIn(
        ENTITY,
        `plannedLoadKwh.${load}`,
        input.plannedLoadKwh[load],
        0,
        MAX_PLANNED_LOAD_KWH,
      ),
    ),
  ];
  for (const check of checks) if (!check.ok) return check;
  const shares = input.daytimeShareBp;
  if (shares.most < shares.some || shares.some < shares.little) {
    return err(
      invalid(ENTITY, 'daytimeShareBp', 'must not rise from "most" to "some" to "little"'),
    );
  }
  const tariff = parseTariff(input.tariff);
  if (!tariff.ok) return tariff;
  const offers = parseOffers(input.offers);
  if (!offers.ok) return offers;
  return ok({
    yieldWhPerKwpDay: input.yieldWhPerKwpDay,
    yieldVariationBp: input.yieldVariationBp,
    panelWatt: input.panelWatt,
    offers: offers.value,
    daytimeShareBp: { most: shares.most, some: shares.some, little: shares.little },
    plannedLoadKwh: {
      ev: input.plannedLoadKwh.ev,
      air_conditioner: input.plannedLoadKwh.air_conditioner,
    },
    tariff: tariff.value,
    exportCentisatangPerKwh: input.exportCentisatangPerKwh,
  });
}

function parseOffers(input: readonly Offer[]): Result<Offer[], AppError> {
  if (input.length === 0 || input.length > MAX_OFFERS) {
    return err(invalid(ENTITY, 'offers', `needs 1 to ${String(MAX_OFFERS)} offers`));
  }
  const seen = new Set<string>();
  const offers: Offer[] = [];
  for (const [index, offer] of input.entries()) {
    const field = `offers.${String(index)}`;
    if (!SYSTEM_TYPES.includes(offer.systemType)) {
      return err(
        invalid(ENTITY, `${field}.systemType`, `must be one of ${SYSTEM_TYPES.join(', ')}`),
      );
    }
    const checks = [
      integerIn(ENTITY, `${field}.watt`, offer.watt, 100, MAX_OFFER_WATT),
      integerIn(ENTITY, `${field}.priceMinSatang`, offer.priceMinSatang, 1, MAX_PRICE_SATANG),
      integerIn(ENTITY, `${field}.priceMaxSatang`, offer.priceMaxSatang, 1, MAX_PRICE_SATANG),
    ];
    for (const check of checks) if (!check.ok) return check;
    if (offer.priceMinSatang > offer.priceMaxSatang) {
      return err(invalid(ENTITY, field, 'the lowest price is above the highest'));
    }
    const key = `${offer.systemType}:${String(offer.watt)}`;
    if (seen.has(key)) return err(invalid(ENTITY, field, 'the same system type and size twice'));
    seen.add(key);
    offers.push({ ...offer });
  }
  return ok(offers);
}

/** Wh a system of `watt` makes in an average month (365/12 days) at `yieldWhPerKwpDay`. */
export function monthlyProductionWh(watt: number, yieldWhPerKwpDay: number): number {
  return Math.floor((watt * yieldWhPerKwpDay * 365) / (12 * 1_000));
}

/** Rounded mean of the months' kWh; `null` when there are none. */
export function averageMonthlyKwh(months: readonly { readonly kwh: number }[]): number | null {
  if (months.length === 0) return null;
  const total = months.reduce((sum, month) => sum + month.kwh, 0);
  return Math.round(total / months.length);
}

/**
 * Picks the offered size whose average production is closest to the daytime demand: covering
 * daylight use is what saves money, and exported units earn less (TO VERIFY with JE's engineers,
 * ADR 0051). On a tie the smaller system wins.
 */
function chooseOffer(offers: readonly Offer[], daytimeKwh: number, yieldWh: number): Offer {
  const gap = (offer: Offer): number =>
    Math.abs(monthlyProductionWh(offer.watt, yieldWh) - daytimeKwh * 1_000);
  // Callers pass a non-empty list; sorted by size so the first of equal gaps is the smaller.
  return [...offers]
    .sort((a, b) => a.watt - b.watt)
    .reduce((best, offer) => (gap(offer) < gap(best) ? offer : best));
}

/** The month's saving: the bill avoided by self-used units plus what exported units earn. */
function monthlySaving(
  settings: EstimatorSettings,
  demandKwh: number,
  daytimeKwh: number,
  productionKwh: number,
): number {
  const selfUsed = Math.min(productionKwh, daytimeKwh);
  const exported = productionKwh - selfUsed;
  const avoided =
    monthlyBillSatang(settings.tariff, demandKwh) -
    monthlyBillSatang(settings.tariff, demandKwh - selfUsed);
  const earned = Math.floor((exported * settings.exportCentisatangPerKwh) / 100);
  return avoided + earned;
}

function paybackMonths(priceSatang: number, savingSatang: number): number | null {
  return savingSatang > 0 ? Math.ceil(priceSatang / savingSatang) : null;
}

export function estimate(
  input: EstimateInput,
  settings: EstimatorSettings,
): Estimate | EstimateUnavailable {
  if (!Number.isSafeInteger(input.monthlyKwh) || input.monthlyKwh <= 0) {
    return { kind: 'unavailable', reason: 'no_usage' };
  }
  const offers = settings.offers.filter((offer) => offer.systemType === input.systemType);
  if (offers.length === 0) return { kind: 'unavailable', reason: 'no_offer' };

  const planned = [...new Set(input.plannedLoads)].reduce(
    (sum, load) => sum + settings.plannedLoadKwh[load],
    0,
  );
  const demandKwh = Math.min(MAX_MONTHLY_KWH, input.monthlyKwh + planned);
  const daytimeDemandKwh = Math.round(
    (demandKwh * settings.daytimeShareBp[input.daytimeUse]) / 10_000,
  );

  const offer = chooseOffer(offers, daytimeDemandKwh, settings.yieldWhPerKwpDay);
  const variation = settings.yieldVariationBp;
  const lowYield = Math.floor((settings.yieldWhPerKwpDay * (10_000 - variation)) / 10_000);
  const highYield = Math.floor((settings.yieldWhPerKwpDay * (10_000 + variation)) / 10_000);
  const production: Range = {
    low: Math.floor(monthlyProductionWh(offer.watt, lowYield) / 1_000),
    high: Math.floor(monthlyProductionWh(offer.watt, highYield) / 1_000),
  };
  const saving: Range = {
    low: monthlySaving(settings, demandKwh, daytimeDemandKwh, production.low),
    high: monthlySaving(settings, demandKwh, daytimeDemandKwh, production.high),
  };

  return {
    kind: 'estimate',
    systemType: offer.systemType,
    watt: offer.watt,
    panelCount: Math.ceil(offer.watt / settings.panelWatt),
    demandKwh,
    daytimeDemandKwh,
    monthlyProductionKwh: production,
    monthlySavingSatang: saving,
    priceSatang: { low: offer.priceMinSatang, high: offer.priceMaxSatang },
    paybackMonths: {
      low: paybackMonths(offer.priceMinSatang, saving.high),
      high: paybackMonths(offer.priceMaxSatang, saving.low),
    },
  };
}
