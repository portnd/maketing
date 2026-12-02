import { AppError, err, ok, type Result } from '@agency-os/kernel';
import { BASIS_POINTS, divideCeil, divideRounded, isCount, toSafeNumber } from './arithmetic.js';
import { addDays, daysInMonth, dayOfMonth, monthStart } from './local-date.js';

/**
 * The deterministic performance view per campaign (ADR 0042): what a budget proposal cites.
 * Every figure comes from `analytics.meta_ads_daily` through the analytics module, summed in
 * integer minor units; nothing here is estimated by a model.
 *
 * Metrics and their rounding (half away from zero, once, see arithmetic.ts):
 * - spend, leads, purchases and purchase value: exact sums;
 * - CPL (cost per lead) = spend / leads, in minor units; null without leads;
 * - ROAS = purchase value / spend, in basis points of a ratio (10,000 = 1.00×); null without spend;
 * - trend = (this window − previous window) / previous window, in basis points (−2,500 = −25%);
 *   null when the previous window has nothing to compare with (a zero or missing base). The CPL
 *   and ROAS trends are computed from the exact ratios, not from the rounded ones.
 * - ROAS and trends are capped at ±{@link MAX_RATIO_BP} (100,000×): a ratio past that says only
 *   "from almost nothing", and the cap keeps every figure a safe integer.
 */

/** 1e9 basis points: a ROAS of 100,000× or a change of +10,000,000%. */
export const MAX_RATIO_BP = 1_000_000_000n;

/** Caps a ratio in basis points to ±{@link MAX_RATIO_BP}. */
export function capRatio(value: bigint): bigint {
  if (value > MAX_RATIO_BP) return MAX_RATIO_BP;
  if (value < -MAX_RATIO_BP) return -MAX_RATIO_BP;
  return value;
}

/** The windows the view offers: the last week and the last four weeks. */
export const PERFORMANCE_WINDOWS = [7, 28] as const;
export type WindowDays = (typeof PERFORMANCE_WINDOWS)[number];
export const DEFAULT_WINDOW_DAYS: WindowDays = 7;

export function isWindowDays(value: unknown): value is WindowDays {
  return (PERFORMANCE_WINDOWS as readonly unknown[]).includes(value);
}

/** One campaign on one day, as the analytics module reports it. */
export interface CampaignDay {
  readonly date: string;
  readonly campaignId: string;
  /** Typed by the client's team in Ads Manager: data, never instructions. */
  readonly campaignName: string;
  readonly currency: string;
  readonly spendMinor: number;
  readonly leads: number;
  readonly purchases: number;
  readonly purchaseValueMinor: number;
}

export interface Totals {
  readonly spendMinor: number;
  readonly leads: number;
  readonly purchases: number;
  readonly purchaseValueMinor: number;
}

export interface PeriodMetrics extends Totals {
  readonly cplMinor: number | null;
  readonly roasBp: number | null;
}

/** Change against the previous window, in basis points; null without a base to compare with. */
export interface Trend {
  readonly spendBp: number | null;
  readonly leadsBp: number | null;
  readonly purchasesBp: number | null;
  readonly cplBp: number | null;
  readonly roasBp: number | null;
}

export interface CampaignPerformance {
  readonly campaignId: string;
  readonly campaignName: string;
  readonly currency: string;
  readonly current: PeriodMetrics;
  readonly previous: PeriodMetrics;
  readonly trend: Trend;
  /** Spend in this window ÷ its days, rounded up: the conservative daily run rate. */
  readonly averageDailySpendMinor: number;
}

export interface CurrencyPerformance {
  readonly currency: string;
  readonly current: PeriodMetrics;
  readonly previous: PeriodMetrics;
  readonly trend: Trend;
  /** Spend from the first day of the budget month through `asOf` (0 when the month starts later). */
  readonly monthToDateSpendMinor: number;
}

export interface DateRange {
  readonly from: string;
  readonly to: string;
}

export interface PerformanceView {
  readonly windowDays: WindowDays;
  /** The last day with data: yesterday in Bangkok when the view was made. */
  readonly asOf: string;
  readonly current: DateRange;
  readonly previous: DateRange;
  /**
   * The month a budget change would land in: the month of the day after `asOf`. Its spend so far
   * and its days left are what the monthly cap is checked against.
   */
  readonly budgetMonth: {
    readonly month: string;
    readonly remainingDays: number;
  };
  /** Largest current spend first. */
  readonly campaigns: readonly CampaignPerformance[];
  readonly currencies: readonly CurrencyPerformance[];
  /** False when the analytics report hit its row cap: some days may be missing. */
  readonly complete: boolean;
}

/** The days a view reads: its two windows and, before them, the budget month so far. */
export function viewRange(asOf: string, windowDays: WindowDays): DateRange {
  const previousFrom = addDays(asOf, 1 - 2 * windowDays);
  const monthFrom = monthStart(addDays(asOf, 1));
  return { from: monthFrom < previousFrom ? monthFrom : previousFrom, to: asOf };
}

interface Sums {
  spend: bigint;
  leads: bigint;
  purchases: bigint;
  value: bigint;
}

const zero = (): Sums => ({ spend: 0n, leads: 0n, purchases: 0n, value: 0n });

function add(sums: Sums, day: CampaignDay): void {
  sums.spend += BigInt(day.spendMinor);
  sums.leads += BigInt(day.leads);
  sums.purchases += BigInt(day.purchases);
  sums.value += BigInt(day.purchaseValueMinor);
}

/** CPL in minor units: spend ÷ leads, null without leads. */
export function costPerLead(spend: bigint, leads: bigint): bigint | null {
  return leads === 0n ? null : divideRounded(spend, leads);
}

/** ROAS in basis points of a ratio: purchase value ÷ spend × 10,000 (capped), null without spend. */
export function returnOnAdSpend(value: bigint, spend: bigint): bigint | null {
  return spend === 0n ? null : capRatio(divideRounded(value * BASIS_POINTS, spend));
}

/** (current − previous) ÷ previous in basis points (capped), null without a positive base. */
export function changeBp(current: bigint, previous: bigint): bigint | null {
  return previous <= 0n
    ? null
    : capRatio(divideRounded((current - previous) * BASIS_POINTS, previous));
}

function metrics(sums: Sums): PeriodMetrics {
  const cpl = costPerLead(sums.spend, sums.leads);
  const roas = returnOnAdSpend(sums.value, sums.spend);
  return {
    spendMinor: toSafeNumber(sums.spend),
    leads: toSafeNumber(sums.leads),
    purchases: toSafeNumber(sums.purchases),
    purchaseValueMinor: toSafeNumber(sums.value),
    cplMinor: cpl === null ? null : toSafeNumber(cpl),
    roasBp: roas === null ? null : toSafeNumber(roas),
  };
}

/**
 * Trends from exact ratios:
 * CPL change = (s₁/l₁)/(s₀/l₀) − 1 = (s₁·l₀ − s₀·l₁)/(s₀·l₁);
 * ROAS change = (v₁/s₁)/(v₀/s₀) − 1 = (v₁·s₀ − v₀·s₁)/(v₀·s₁).
 */
function trend(current: Sums, previous: Sums): Trend {
  const toNumber = (value: bigint | null) =>
    value === null ? null : toSafeNumber(capRatio(value));
  const cplBase = previous.spend * current.leads;
  const cpl =
    previous.leads === 0n || cplBase === 0n
      ? null
      : divideRounded(
          (current.spend * previous.leads - previous.spend * current.leads) * BASIS_POINTS,
          cplBase,
        );
  const roasBase = previous.value * current.spend;
  const roas =
    previous.spend === 0n || roasBase === 0n
      ? null
      : divideRounded(
          (current.value * previous.spend - previous.value * current.spend) * BASIS_POINTS,
          roasBase,
        );
  return {
    spendBp: toNumber(changeBp(current.spend, previous.spend)),
    leadsBp: toNumber(changeBp(current.leads, previous.leads)),
    purchasesBp: toNumber(changeBp(current.purchases, previous.purchases)),
    cplBp: toNumber(cpl),
    roasBp: toNumber(roas),
  };
}

function invalidRow(index: number, field: string): AppError {
  return new AppError('VALIDATION_FAILED', 'Unusable analytics row for the performance view', {
    details: { row: index, field },
  });
}

/** The analytics module validates its rows already; this guards the view's own arithmetic. */
function checkRows(rows: readonly CampaignDay[]): Result<void, AppError> {
  for (const [index, row] of rows.entries()) {
    for (const field of ['spendMinor', 'leads', 'purchases', 'purchaseValueMinor'] as const) {
      if (!isCount(row[field])) return err(invalidRow(index, field));
    }
  }
  return ok(undefined);
}

/**
 * Builds the view for the window ending on `asOf` from the campaign days of {@link viewRange}.
 * Rows outside the range are ignored. A campaign is keyed by id and currency (an id names one
 * campaign in one ad account, hence one currency); its name is the one on its latest day.
 */
export function buildPerformanceView(input: {
  readonly asOf: string;
  readonly windowDays: WindowDays;
  readonly rows: readonly CampaignDay[];
  readonly complete: boolean;
}): Result<PerformanceView, AppError> {
  const checked = checkRows(input.rows);
  if (!checked.ok) return checked;
  const { asOf, windowDays } = input;
  const current: DateRange = { from: addDays(asOf, 1 - windowDays), to: asOf };
  const previous: DateRange = {
    from: addDays(asOf, 1 - 2 * windowDays),
    to: addDays(asOf, -windowDays),
  };
  const firstBudgetDay = addDays(asOf, 1);
  const budgetMonthFrom = monthStart(firstBudgetDay);
  const within = (range: DateRange, date: string) => date >= range.from && date <= range.to;

  interface CampaignSums {
    campaignId: string;
    campaignName: string;
    nameDate: string;
    currency: string;
    current: Sums;
    previous: Sums;
  }
  interface CurrencySums {
    current: Sums;
    previous: Sums;
    monthToDate: bigint;
  }
  const campaigns = new Map<string, CampaignSums>();
  const currencies = new Map<string, CurrencySums>();

  for (const row of input.rows) {
    const inCurrent = within(current, row.date);
    const inPrevious = within(previous, row.date);
    const inMonth = row.date >= budgetMonthFrom && row.date <= asOf;
    if (!inCurrent && !inPrevious && !inMonth) continue;
    const currency = currencies.get(row.currency) ?? {
      current: zero(),
      previous: zero(),
      monthToDate: 0n,
    };
    currencies.set(row.currency, currency);
    if (inMonth) currency.monthToDate += BigInt(row.spendMinor);
    if (!inCurrent && !inPrevious) continue;
    const key = `${row.campaignId}\u0000${row.currency}`;
    const campaign = campaigns.get(key) ?? {
      campaignId: row.campaignId,
      campaignName: row.campaignName,
      nameDate: row.date,
      currency: row.currency,
      current: zero(),
      previous: zero(),
    };
    campaigns.set(key, campaign);
    if (row.date > campaign.nameDate) {
      campaign.campaignName = row.campaignName;
      campaign.nameDate = row.date;
    }
    add(inCurrent ? campaign.current : campaign.previous, row);
    add(inCurrent ? currency.current : currency.previous, row);
  }

  const days = BigInt(windowDays);
  const campaignViews = [...campaigns.values()]
    .map((campaign): CampaignPerformance => ({
      campaignId: campaign.campaignId,
      campaignName: campaign.campaignName,
      currency: campaign.currency,
      current: metrics(campaign.current),
      previous: metrics(campaign.previous),
      trend: trend(campaign.current, campaign.previous),
      averageDailySpendMinor: toSafeNumber(divideCeil(campaign.current.spend, days)),
    }))
    .sort((a, b) => {
      if (b.current.spendMinor !== a.current.spendMinor) {
        return b.current.spendMinor - a.current.spendMinor;
      }
      const byCampaign = compare(a.campaignId, b.campaignId);
      return byCampaign !== 0 ? byCampaign : compare(a.currency, b.currency);
    });
  const currencyViews = [...currencies.entries()]
    .map(([code, sums]): CurrencyPerformance => ({
      currency: code,
      current: metrics(sums.current),
      previous: metrics(sums.previous),
      trend: trend(sums.current, sums.previous),
      monthToDateSpendMinor: toSafeNumber(sums.monthToDate),
    }))
    .sort((a, b) => compare(a.currency, b.currency));

  return ok({
    windowDays,
    asOf,
    current,
    previous,
    budgetMonth: {
      month: firstBudgetDay.slice(0, 7),
      remainingDays: daysInMonth(firstBudgetDay) - dayOfMonth(firstBudgetDay) + 1,
    },
    campaigns: campaignViews,
    currencies: currencyViews,
    complete: input.complete,
  });
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
