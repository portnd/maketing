import { AppError, err, ok, type Result } from '@agency-os/kernel';
import { formatMonth, type CalendarMonth } from './bangkok-month.js';

export interface Budget {
  readonly capMicros: bigint;
  readonly currency: string;
  /** Fraction of the cap (0–1, two decimals) at which spend becomes a warning. */
  readonly warningRatio: number;
}

export type BudgetState = 'ok' | 'warning' | 'exceeded';

export type BudgetStatus =
  | {
      readonly kind: 'budgeted';
      readonly month: CalendarMonth;
      readonly state: BudgetState;
      readonly spentMicros: bigint;
      readonly capMicros: bigint;
      readonly currency: string;
      /** spent / cap, rounded down to 4 decimals. */
      readonly utilisation: number;
      /** Spend this month recorded in a currency other than the budget's (cannot be compared). */
      readonly uncountedCurrencies: readonly string[];
    }
  | { readonly kind: 'unbudgeted'; readonly month: CalendarMonth };

/** Integer arithmetic only: money never touches floating point. */
export function evaluateBudget(spentMicros: bigint, budget: Budget): BudgetState {
  if (spentMicros >= budget.capMicros) return 'exceeded';
  const warningPercent = BigInt(Math.round(budget.warningRatio * 100));
  return spentMicros * 100n >= budget.capMicros * warningPercent ? 'warning' : 'ok';
}

export function utilisationOf(spentMicros: bigint, capMicros: bigint): number {
  return Number((spentMicros * 10_000n) / capMicros) / 10_000;
}

/**
 * Gate in front of any paid work (LLM calls, generation, ad spend). Fails
 * closed: no budget, an exceeded budget, or spend that cannot be compared with
 * the budget all block.
 */
export function assertSpendAllowed(status: BudgetStatus): Result<BudgetStatus, AppError> {
  const month = formatMonth(status.month);
  if (status.kind === 'unbudgeted') {
    return err(
      new AppError('BUDGET_EXCEEDED', 'No budget is configured for this tenant', {
        details: { month },
      }),
    );
  }
  if (status.uncountedCurrencies.length > 0) {
    return err(
      new AppError('BUDGET_EXCEEDED', 'Spend exists in currencies the budget cannot count', {
        details: { month, currencies: status.uncountedCurrencies },
      }),
    );
  }
  if (status.state === 'exceeded') {
    return err(
      new AppError('BUDGET_EXCEEDED', 'Monthly budget exceeded', {
        details: { month, utilisation: status.utilisation },
      }),
    );
  }
  return ok(status);
}
