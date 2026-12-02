import { isOpenStage, stageProbability, type DealStage, type StageProbabilities } from './deal.js';
import { bangkokDate } from './validation.js';

/**
 * The revenue forecast (ACTION_PLAN §6 W10: "พยากรณ์รายได้"): weighted pipeline per month and
 * won to date, per currency (amounts in different currencies are never added together).
 */

export interface ForecastDeal {
  readonly stage: DealStage;
  readonly valueMinor: number;
  readonly currency: string;
  readonly expectedCloseDate: string | null;
  /** For a won deal, when it was won. */
  readonly stageChangedAt: Date;
}

export interface ForecastBucket {
  /** Σ value × probability / 100 over the bucket's deals, rounded down once. */
  readonly weightedMinor: number;
  /** Σ value, unweighted. */
  readonly openMinor: number;
  readonly dealCount: number;
}

export interface MonthForecast extends ForecastBucket {
  /** `YYYY-MM`. */
  readonly month: string;
}

export interface CurrencyForecast {
  readonly currency: string;
  /** Months with open deals expected to close, oldest first. */
  readonly months: readonly MonthForecast[];
  /** Open deals without an expected close date. */
  readonly unscheduled: ForecastBucket;
  /** Σ of the buckets above, so the parts always add up to the total shown. */
  readonly weightedTotalMinor: number;
  readonly openTotalMinor: number;
  /** Deals won this calendar year (Bangkok), at their full value. */
  readonly wonToDateMinor: number;
  readonly wonCount: number;
}

export interface Forecast {
  /** The Bangkok date the forecast was made for. */
  readonly asOf: string;
  readonly currencies: readonly CurrencyForecast[];
}

interface Accumulator {
  weighted: bigint;
  open: bigint;
  count: number;
}

const emptyAccumulator = (): Accumulator => ({ weighted: 0n, open: 0n, count: 0 });

function toBucket(accumulator: Accumulator): ForecastBucket {
  return {
    weightedMinor: Number(accumulator.weighted / 100n),
    openMinor: Number(accumulator.open),
    dealCount: accumulator.count,
  };
}

/**
 * Builds the forecast:
 * - an open deal counts in the month of its expected close date at value × its stage's
 *   probability; a date in a past month counts in the current month (the deal is still open,
 *   so it can still close, and an overdue month would otherwise hide it);
 * - open deals without a date are `unscheduled`;
 * - a bucket's weighted value is Σ(value × probability) / 100 rounded down once, so it never
 *   overstates the pipeline and grows with every deal's value;
 * - won to date sums deals won since 1 January of the current Bangkok year; lost deals count
 *   nowhere.
 */
export function buildForecast(
  deals: readonly ForecastDeal[],
  probabilities: StageProbabilities,
  now: Date,
): Forecast {
  const asOf = bangkokDate(now);
  const currentMonth = asOf.slice(0, 7);
  const currentYear = asOf.slice(0, 4);
  const perCurrency = new Map<
    string,
    {
      months: Map<string, Accumulator>;
      unscheduled: Accumulator;
      won: bigint;
      wonCount: number;
    }
  >();

  for (const deal of deals) {
    let entry = perCurrency.get(deal.currency);
    if (entry === undefined) {
      entry = { months: new Map(), unscheduled: emptyAccumulator(), won: 0n, wonCount: 0 };
      perCurrency.set(deal.currency, entry);
    }
    if (deal.stage === 'won') {
      if (bangkokDate(deal.stageChangedAt).slice(0, 4) === currentYear) {
        entry.won += BigInt(deal.valueMinor);
        entry.wonCount += 1;
      }
      continue;
    }
    if (!isOpenStage(deal.stage)) continue;
    let accumulator = entry.unscheduled;
    if (deal.expectedCloseDate !== null) {
      const dealMonth = deal.expectedCloseDate.slice(0, 7);
      const month = dealMonth < currentMonth ? currentMonth : dealMonth;
      accumulator = entry.months.get(month) ?? emptyAccumulator();
      entry.months.set(month, accumulator);
    }
    accumulator.weighted +=
      BigInt(deal.valueMinor) * BigInt(stageProbability(deal.stage, probabilities));
    accumulator.open += BigInt(deal.valueMinor);
    accumulator.count += 1;
  }

  const currencies = [...perCurrency.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([currency, entry]): CurrencyForecast => {
      const months = [...entry.months.entries()]
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([month, accumulator]) => ({ month, ...toBucket(accumulator) }));
      const unscheduled = toBucket(entry.unscheduled);
      const buckets = [...months, unscheduled];
      return {
        currency,
        months,
        unscheduled,
        weightedTotalMinor: buckets.reduce((sum, bucket) => sum + bucket.weightedMinor, 0),
        openTotalMinor: buckets.reduce((sum, bucket) => sum + bucket.openMinor, 0),
        wonToDateMinor: Number(entry.won),
        wonCount: entry.wonCount,
      };
    });
  return { asOf, currencies };
}
