import type { ScopedTransaction } from '@agency-os/db';
import {
  ok,
  type AppError,
  type Clock,
  type Id,
  type IdGenerator,
  type Result,
  type TenantId,
} from '@agency-os/kernel';
import { sql } from 'kysely';
import { bangkokMonthOf, bangkokMonthRange } from '../domain/bangkok-month.js';
import { evaluateBudget, utilisationOf, type BudgetStatus } from '../domain/budget.js';
import { validateCostEntry, type CostEntryInput } from '../domain/cost-entry.js';

export type CostEntryId = Id<'CostEntryId'>;

/** Records spend inside the caller's (tenant-scoped) transaction. */
export async function recordCost(
  trx: ScopedTransaction,
  input: CostEntryInput,
  ids: IdGenerator,
): Promise<Result<CostEntryId, AppError>> {
  const valid = validateCostEntry(input);
  if (!valid.ok) return valid;

  const id = ids.next<'CostEntryId'>();
  await trx
    .insertInto('core.cost_entries')
    .values({
      id,
      tenant_id: input.tenantId,
      occurred_at: input.occurredAt,
      category: input.category,
      provider: input.provider,
      model: input.model ?? null,
      quantity: input.quantity,
      unit: input.unit,
      amount_micros: input.amountMicros.toString(),
      currency: input.currency,
      reference_type: input.reference?.type ?? null,
      reference_id: input.reference?.id ?? null,
    })
    .execute();
  return ok(id);
}

/**
 * Current Bangkok-month spend against the tenant's budget. One indexed range
 * scan on (tenant_id, occurred_at), summed per currency in the database.
 */
export async function getBudgetStatus(
  trx: ScopedTransaction,
  tenantId: TenantId,
  clock: Clock,
): Promise<BudgetStatus> {
  const month = bangkokMonthOf(clock.now());
  const { start, end } = bangkokMonthRange(month);

  const budget = await trx
    .selectFrom('core.tenant_budgets')
    .select(['monthly_cap_micros', 'currency', 'warning_ratio'])
    .where('tenant_id', '=', tenantId)
    .executeTakeFirst();
  if (!budget) return { kind: 'unbudgeted', month };

  const totals = await trx
    .selectFrom('core.cost_entries')
    .select(['currency', sql<string>`sum(amount_micros)::text`.as('total')])
    .where('tenant_id', '=', tenantId)
    .where('occurred_at', '>=', start)
    .where('occurred_at', '<', end)
    .groupBy('currency')
    .execute();

  const capMicros = BigInt(budget.monthly_cap_micros);
  const spentMicros = BigInt(totals.find((row) => row.currency === budget.currency)?.total ?? '0');
  const uncountedCurrencies = totals
    .filter((row) => row.currency !== budget.currency && BigInt(row.total) > 0n)
    .map((row) => row.currency)
    .sort((a, b) => a.localeCompare(b));

  return {
    kind: 'budgeted',
    month,
    state: evaluateBudget(spentMicros, {
      capMicros,
      currency: budget.currency,
      warningRatio: Number(budget.warning_ratio),
    }),
    spentMicros,
    capMicros,
    currency: budget.currency,
    utilisation: utilisationOf(spentMicros, capMicros),
    uncountedCurrencies,
  };
}
