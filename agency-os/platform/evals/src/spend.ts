import type { SpendGuard, SpendRecord } from '@agency-os/agent-runtime';
import { AppError, err, ok, type TenantId } from '@agency-os/kernel';

export interface EvalSpendGuard extends SpendGuard {
  /** Total recorded so far, in micro-USD. */
  spentMicros(): bigint;
  records(): readonly SpendRecord[];
}

/**
 * A SpendGuard for eval runs: no database, a hard cap per run. Like the ledger guard it fails
 * closed, so a runaway suite stops at the cap instead of spending without limit.
 */
export function createEvalSpendGuard(capMicros: bigint): EvalSpendGuard {
  if (capMicros <= 0n) throw new RangeError('capMicros must be positive');
  const recorded: SpendRecord[] = [];
  let spent = 0n;
  return {
    assertAllowed: (_tenantId: TenantId) =>
      Promise.resolve(
        spent < capMicros
          ? ok(undefined)
          : err(
              new AppError('BUDGET_EXCEEDED', 'Eval spend cap reached', {
                details: { capMicros: capMicros.toString() },
              }),
            ),
      ),
    record: (_tenantId: TenantId, records: readonly SpendRecord[]) => {
      for (const record of records) {
        recorded.push(record);
        spent += record.costMicros;
      }
      return Promise.resolve();
    },
    spentMicros: () => spent,
    records: () => recorded,
  };
}
