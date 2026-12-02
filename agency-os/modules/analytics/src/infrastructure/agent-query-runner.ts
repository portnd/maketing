import type { Database } from '@agency-os/db';
import { AppError, err, ok, type Result, type TenantId } from '@agency-os/kernel';
import { sql } from 'kysely';
import { checkAgentSql } from '../domain/agent-sql.js';

export interface AgentQueryResult {
  readonly rows: readonly Record<string, unknown>[];
  /** True when there were more rows than the limit; the agent should aggregate or filter. */
  readonly truncated: boolean;
}

export interface AgentQueryOptions {
  readonly maxRows?: number;
  readonly timeoutMs?: number;
}

const DEFAULT_MAX_ROWS = 1_000;
const DEFAULT_TIMEOUT_MS = 5_000;

/** PostgreSQL error codes worth telling the agent about, so it can fix its query. */
const EXPLAINED: Readonly<Record<string, string>> = {
  '57014': 'the query took too long; aggregate more or narrow the date range',
  '42501': 'the query reads something agents may not read; use the analytics_read views',
  '25006': 'the query tried to write; only reads are allowed',
  '42P01': 'a table or view in the query does not exist',
  '42703': 'a column in the query does not exist',
  '42601': 'the query has a syntax error',
  // e.g. a data-changing WITH, which cannot run inside the row-limit wrapper.
  '0A000': 'the query uses a feature that is not allowed here; write a plain SELECT',
};

/**
 * Runs SQL an agent wrote, for one tenant (ADR 0028 §5):
 * - checked to be a single SELECT/WITH first;
 * - inside a READ ONLY transaction with a short statement timeout;
 * - on a connection whose role (agency_agent_reader) can only read the analytics views and
 *   their fact tables, scoped by RLS to the tenant sealed into this transaction;
 * - with at most `maxRows` rows returned.
 */
export async function runAgentQuery(
  reader: Database,
  tenantId: TenantId,
  text: string,
  options: AgentQueryOptions = {},
): Promise<Result<AgentQueryResult, AppError>> {
  const checked = checkAgentSql(text);
  if (!checked.ok) return checked;
  const maxRows = options.maxRows ?? DEFAULT_MAX_ROWS;
  const timeoutMs = Math.trunc(options.timeoutMs ?? DEFAULT_TIMEOUT_MS);

  try {
    const rows = await reader.transaction().execute(async (trx) => {
      // Seal the tenant first (migration 0025): the reader's policies read this, never
      // app.tenant_id, which the agent's own SQL could rewrite with set_config. Entering writes,
      // so it must come before READ ONLY, and a second entry is refused.
      await sql`SELECT analytics.enter_agent_scope(${tenantId})`.execute(trx);
      await sql`SET TRANSACTION READ ONLY`.execute(trx);
      await sql`SELECT set_config('statement_timeout', ${`${String(timeoutMs)}ms`}, true)`.execute(
        trx,
      );
      // nosemgrep: kysely-sql-raw-with-dynamic-input -- running agent-written SQL is this function's purpose; it is checked above and runs read-only, time-limited, as a read-only role under RLS.
      const query = sql.raw<Record<string, unknown>>(checked.value);
      const result = await sql<
        Record<string, unknown>
      >`SELECT * FROM (${query}) AS agent_query LIMIT ${maxRows + 1}`.execute(trx);
      return result.rows;
    });
    return ok({ rows: rows.slice(0, maxRows), truncated: rows.length > maxRows });
  } catch (error) {
    const code =
      typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : '';
    const explanation = EXPLAINED[code];
    if (explanation !== undefined) {
      return err(
        new AppError('VALIDATION_FAILED', `Query failed: ${explanation}`, {
          details: { sqlstate: code },
        }),
      );
    }
    return err(new AppError('INTERNAL', 'The query could not run', { cause: error }));
  }
}
