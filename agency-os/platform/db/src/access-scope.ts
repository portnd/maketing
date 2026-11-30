import type { TenantId, UserId } from '@agency-os/kernel';
import { sql, type Transaction } from 'kysely';
import type { Database } from './database.js';
import type { DB } from './generated/database.js';

/**
 * Who a unit of work acts as. Row-Level Security policies read these values; any
 * field left out stays NULL, so the corresponding rows stay invisible.
 */
export interface AccessScope {
  readonly tenantId?: TenantId;
  readonly userId?: UserId;
  /** Only for resolving the signed-in user from the IdP subject. */
  readonly idpSubject?: string;
}

export type ScopedTransaction = Transaction<DB>;

/**
 * Runs `work` in a transaction whose RLS scope is set with transaction-local
 * settings (`set_config(..., true)`), so the scope can never leak to the next
 * user of a pooled connection.
 */
export async function withAccessScope<T>(
  db: Database,
  scope: AccessScope,
  work: (trx: ScopedTransaction) => Promise<T>,
): Promise<T> {
  return db.transaction().execute(async (trx) => {
    await sql`
      SELECT set_config('app.tenant_id', ${scope.tenantId ?? ''}, true),
             set_config('app.user_id', ${scope.userId ?? ''}, true),
             set_config('app.idp_subject', ${scope.idpSubject ?? ''}, true)
    `.execute(trx);
    return work(trx);
  });
}
