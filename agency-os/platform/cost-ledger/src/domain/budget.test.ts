import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  assertSpendAllowed,
  evaluateBudget,
  utilisationOf,
  type Budget,
  type BudgetStatus,
} from './budget.js';

const budget: Budget = { capMicros: 100_000_000n, currency: 'USD', warningRatio: 0.8 };
const month = { year: 2026, month: 12 };

describe('evaluateBudget', () => {
  it.each<[bigint, string]>([
    [0n, 'ok'],
    [79_999_999n, 'ok'],
    [80_000_000n, 'warning'],
    [99_999_999n, 'warning'],
    [100_000_000n, 'exceeded'],
    [250_000_000n, 'exceeded'],
  ])('spent %s µ → %s', (spent, state) => {
    expect(evaluateBudget(spent, budget)).toBe(state);
  });

  it('is monotonic: spending more never improves the state', () => {
    const rank = { ok: 0, warning: 1, exceeded: 2 };
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 10n ** 12n }),
        fc.bigInt({ min: 0n, max: 10n ** 12n }),
        (a, b) => {
          const [low, high] = a <= b ? [a, b] : [b, a];
          expect(rank[evaluateBudget(low, budget)]).toBeLessThanOrEqual(
            rank[evaluateBudget(high, budget)],
          );
        },
      ),
    );
  });
});

describe('utilisationOf', () => {
  it('rounds down to four decimals', () => {
    expect(utilisationOf(33_333_333n, 100_000_000n)).toBe(0.3333);
    expect(utilisationOf(150_000_000n, 100_000_000n)).toBe(1.5);
  });
});

describe('assertSpendAllowed', () => {
  const budgeted = (
    overrides: Partial<Extract<BudgetStatus, { kind: 'budgeted' }>> = {},
  ): BudgetStatus => ({
    kind: 'budgeted',
    month,
    state: 'ok',
    spentMicros: 1n,
    capMicros: 100n,
    currency: 'USD',
    utilisation: 0.01,
    uncountedCurrencies: [],
    ...overrides,
  });

  it('allows spend within budget, including the warning band', () => {
    expect(assertSpendAllowed(budgeted()).ok).toBe(true);
    expect(assertSpendAllowed(budgeted({ state: 'warning' })).ok).toBe(true);
  });

  it.each<[string, BudgetStatus, string]>([
    ['no budget', { kind: 'unbudgeted', month }, 'No budget is configured for this tenant'],
    ['exceeded', budgeted({ state: 'exceeded', utilisation: 1.2 }), 'Monthly budget exceeded'],
    [
      'mixed currency',
      budgeted({ uncountedCurrencies: ['THB'] }),
      'Spend exists in currencies the budget cannot count',
    ],
  ])('fails closed when %s', (_label, status, message) => {
    const result = assertSpendAllowed(status);
    expect(result.ok ? undefined : result.error).toMatchObject({
      code: 'BUDGET_EXCEEDED',
      message,
    });
    expect(result.ok ? undefined : result.error.details?.['month']).toBe('2026-12');
  });
});
