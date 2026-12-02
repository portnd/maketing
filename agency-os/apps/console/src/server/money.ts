/** The digits after the decimal point in a currency's minor unit (2 for THB, 0 for JPY). */
export function minorDigits(currency: string): number {
  try {
    return (
      new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
        .maximumFractionDigits ?? 2
    );
  } catch {
    return 2;
  }
}

/**
 * An amount in minor units (satang, cents) in the currency's main unit, for export only: one
 * division by a power of ten prints back as the exact decimal (150050 → 1500.5).
 */
export function toMajorUnits(amountMinor: number, currency: string): number {
  return amountMinor / 10 ** minorDigits(currency);
}
