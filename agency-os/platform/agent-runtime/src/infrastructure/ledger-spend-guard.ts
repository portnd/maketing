import { assertSpendAllowed, getBudgetStatus, recordCost } from '@agency-os/cost-ledger';
import { withAccessScope, type Database } from '@agency-os/db';
import { expectOk, map, type Clock, type IdGenerator } from '@agency-os/kernel';
import type { SpendGuard } from '../application/ports.js';
import { PRICING_CURRENCY } from '../domain/pricing.js';

/** SpendGuard backed by the tenant budget and cost ledger in PostgreSQL (RLS-scoped). */
export function createLedgerSpendGuard(db: Database, ids: IdGenerator, clock: Clock): SpendGuard {
  return {
    assertAllowed: (tenantId) =>
      withAccessScope(db, { tenantId }, async (trx) =>
        map(assertSpendAllowed(await getBudgetStatus(trx, tenantId, clock)), () => undefined),
      ),

    record: (tenantId, records) =>
      withAccessScope(db, { tenantId }, async (trx) => {
        for (const record of records) {
          expectOk(
            await recordCost(
              trx,
              {
                tenantId,
                occurredAt: record.occurredAt,
                category: 'llm',
                provider: record.provider,
                model: record.model,
                quantity: record.tokens,
                unit: record.estimated ? 'tokens_estimated_price' : 'tokens',
                amountMicros: record.costMicros,
                currency: PRICING_CURRENCY,
                reference: { type: record.referenceType, id: record.callId },
              },
              ids,
            ),
          );
        }
      }),
  };
}
