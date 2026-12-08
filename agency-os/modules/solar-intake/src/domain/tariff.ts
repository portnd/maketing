import { err, ok, type AppError, type Result } from '@agency-os/kernel';
import { integerIn, invalid } from './validation.js';

/**
 * A monthly electricity tariff as the brand sets it (ADR 0051 §4): a service charge, progressive
 * energy tiers, the Ft adjustment and VAT. PEA publishes per-unit rates to four decimal places
 * of a baht, so rates are held in centisatang (1/100 satang, 0.0001 baht) and never as floats.
 * The figures change (Ft is reset every few months), so none are hard-coded here: the brand's
 * settings carry them, and every estimate records the settings version it used.
 */

export interface TariffTier {
  /** Upper bound of the tier in kWh, inclusive; `null` for the last, open-ended tier. */
  readonly uptoKwh: number | null;
  readonly centisatangPerKwh: number;
}

export interface Tariff {
  /** Charged every month whatever the usage, before VAT. */
  readonly serviceChargeSatang: number;
  /** Ascending; every tier but the last has a bound; the last has none. */
  readonly tiers: readonly TariffTier[];
  /** Added to every kWh; may be negative. */
  readonly ftCentisatangPerKwh: number;
  /** 700 = 7 %. */
  readonly vatBasisPoints: number;
}

/** Above any home's month; bounds the bill inversion and the inputs. */
export const MAX_MONTHLY_KWH = 100_000;
export const MAX_TARIFF_TIERS = 10;
const MAX_RATE_CENTISATANG = 10_000_000; // 1,000 baht per kWh
const MAX_FT_CENTISATANG = 1_000_000;
const MAX_SERVICE_CHARGE_SATANG = 100_000;
const MAX_VAT_BASIS_POINTS = 3_000;

const ENTITY = 'tariff';

/** Checks a tariff the brand typed. Every tier's rate plus Ft must stay positive. */
export function parseTariff(input: Tariff): Result<Tariff, AppError> {
  const service = integerIn(
    ENTITY,
    'serviceChargeSatang',
    input.serviceChargeSatang,
    0,
    MAX_SERVICE_CHARGE_SATANG,
  );
  if (!service.ok) return service;
  const ft = integerIn(
    ENTITY,
    'ftCentisatangPerKwh',
    input.ftCentisatangPerKwh,
    -MAX_FT_CENTISATANG,
    MAX_FT_CENTISATANG,
  );
  if (!ft.ok) return ft;
  const vat = integerIn(ENTITY, 'vatBasisPoints', input.vatBasisPoints, 0, MAX_VAT_BASIS_POINTS);
  if (!vat.ok) return vat;
  if (input.tiers.length === 0 || input.tiers.length > MAX_TARIFF_TIERS) {
    return err(invalid(ENTITY, 'tiers', `needs 1 to ${String(MAX_TARIFF_TIERS)} tiers`));
  }
  const tiers: TariffTier[] = [];
  let previousBound = 0;
  for (const [index, tier] of input.tiers.entries()) {
    const field = `tiers.${String(index)}`;
    const last = index === input.tiers.length - 1;
    const rate = integerIn(
      ENTITY,
      `${field}.centisatangPerKwh`,
      tier.centisatangPerKwh,
      1,
      MAX_RATE_CENTISATANG,
    );
    if (!rate.ok) return rate;
    if (tier.centisatangPerKwh + input.ftCentisatangPerKwh <= 0) {
      return err(invalid(ENTITY, field, 'the rate plus Ft must be above zero'));
    }
    if (last) {
      if (tier.uptoKwh !== null)
        return err(invalid(ENTITY, field, 'the last tier has no upper bound'));
    } else {
      if (tier.uptoKwh === null)
        return err(invalid(ENTITY, field, 'only the last tier is open-ended'));
      const bound = integerIn(
        ENTITY,
        `${field}.uptoKwh`,
        tier.uptoKwh,
        previousBound + 1,
        MAX_MONTHLY_KWH - 1,
      );
      if (!bound.ok) return bound;
      previousBound = bound.value;
    }
    tiers.push({ uptoKwh: tier.uptoKwh, centisatangPerKwh: tier.centisatangPerKwh });
  }
  return ok({
    serviceChargeSatang: service.value,
    tiers,
    ftCentisatangPerKwh: ft.value,
    vatBasisPoints: vat.value,
  });
}

/** Energy and Ft for `kwh` units, in centisatang, before VAT and the service charge. */
function energyCentisatang(tariff: Tariff, kwh: number): number {
  let total = 0;
  let floor = 0;
  for (const tier of tariff.tiers) {
    const ceiling = tier.uptoKwh ?? Number.POSITIVE_INFINITY;
    const units = Math.max(0, Math.min(kwh, ceiling) - floor);
    total += units * tier.centisatangPerKwh;
    if (kwh <= ceiling) break;
    floor = ceiling;
  }
  return total + kwh * tariff.ftCentisatangPerKwh;
}

/**
 * The month's bill in satang for a whole number of kWh, rounded half up once at the end.
 * Increasing in `kwh` for any tariff `parseTariff` accepts.
 */
export function monthlyBillSatang(tariff: Tariff, kwh: number): number {
  const units = Math.max(0, Math.floor(kwh));
  const beforeVat = energyCentisatang(tariff, units) + tariff.serviceChargeSatang * 100;
  const withVat = beforeVat * (10_000 + tariff.vatBasisPoints);
  // centisatang × 10,000 → satang: divide by 1,000,000, rounding half up.
  return Math.floor((withVat + 500_000) / 1_000_000);
}

/**
 * The most kWh whose bill does not exceed `amountSatang`: turns "my bill is about 3,000 baht"
 * into usage. Binary search over whole kWh, valid because the bill is increasing.
 */
export function kwhForBill(tariff: Tariff, amountSatang: number): number {
  if (monthlyBillSatang(tariff, 0) > amountSatang) return 0;
  let low = 0;
  let high = MAX_MONTHLY_KWH;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (monthlyBillSatang(tariff, middle) <= amountSatang) low = middle;
    else high = middle - 1;
  }
  return low;
}
