import { err, ok, type AppError, type Result } from '@agency-os/kernel';
import { MAX_MONTHLY_KWH } from './tariff.js';
import { invalid } from './validation.js';

/**
 * PEA account numbers the customer types for the bill-history lookup (ADR 0051 §5), and the
 * months that lookup returns. PEA's own form takes both numbers as digits, at most 12 each
 * (read 2026-12-09); separators people copy from a bill are dropped.
 */
const DIGITS = /^\d+$/u;
export const MAX_ACCOUNT_DIGITS = 12;
const MIN_ACCOUNT_DIGITS = 6;
/** The lookup keeps at most this many months, newest first. */
export const MAX_USAGE_MONTHS = 12;

export interface PeaAccount {
  readonly ca: string;
  readonly peaNo: string;
}

function digitsOnly(field: string, value: string): Result<string, AppError> {
  const digits = value.replace(/[\s-]/gu, '');
  if (
    !DIGITS.test(digits) ||
    digits.length < MIN_ACCOUNT_DIGITS ||
    digits.length > MAX_ACCOUNT_DIGITS
  ) {
    return err(
      invalid(
        'PEA account',
        field,
        `must be ${String(MIN_ACCOUNT_DIGITS)} to ${String(MAX_ACCOUNT_DIGITS)} digits`,
      ),
    );
  }
  return ok(digits);
}

export function parsePeaAccount(input: PeaAccount): Result<PeaAccount, AppError> {
  const ca = digitsOnly('ca', input.ca);
  if (!ca.ok) return ca;
  const peaNo = digitsOnly('peaNo', input.peaNo);
  if (!peaNo.ok) return peaNo;
  return ok({ ca: ca.value, peaNo: peaNo.value });
}

export interface UsageMonth {
  /** `YYYY-MM`, the billing month. */
  readonly month: string;
  readonly kwh: number;
  readonly amountSatang: number;
}

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/u;
const MAX_MONTH_SATANG = 100_000_000;

/**
 * Cleans months from an outside source: drops impossible rows (bad month, negative or absurd
 * figures), keeps one row per month (the last seen), newest first, at most `MAX_USAGE_MONTHS`.
 * A month with zero kWh is kept: an empty house is real usage, not an error.
 */
export function normaliseUsageMonths(rows: readonly UsageMonth[]): UsageMonth[] {
  const byMonth = new Map<string, UsageMonth>();
  for (const row of rows) {
    const valid =
      MONTH.test(row.month) &&
      Number.isSafeInteger(row.kwh) &&
      row.kwh >= 0 &&
      row.kwh <= MAX_MONTHLY_KWH &&
      Number.isSafeInteger(row.amountSatang) &&
      row.amountSatang >= 0 &&
      row.amountSatang <= MAX_MONTH_SATANG;
    if (valid)
      byMonth.set(row.month, { month: row.month, kwh: row.kwh, amountSatang: row.amountSatang });
  }
  return [...byMonth.values()]
    .sort((a, b) => b.month.localeCompare(a.month))
    .slice(0, MAX_USAGE_MONTHS);
}
