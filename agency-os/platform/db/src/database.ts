import { Kysely, PostgresDialect, sql } from 'kysely';
import pg from 'pg';
import type { DB } from './generated/database.js';

export type Database = Kysely<DB>;

export interface DatabaseOptions {
  /** Revealed from a Secret at the composition root; never logged. */
  readonly connectionString: string;
  /** Shows up in pg_stat_activity — makes it obvious which service holds a connection. */
  readonly applicationName: string;
  readonly maxConnections: number;
  readonly connectionTimeoutMs: number;
  readonly idleTimeoutMs: number;
  readonly statementTimeoutMs: number;
  readonly lockTimeoutMs: number;
  readonly idleInTransactionTimeoutMs: number;
  /** Production must verify the server certificate against the RDS CA bundle. */
  readonly tls: { readonly caCertificate: string } | 'disabled';
}

/**
 * Creates the connection pool and Kysely instance. Server-side timeouts are set
 * per connection so a slow query or abandoned transaction can never pin a
 * connection indefinitely (ENGINEERING_STANDARDS §4.4).
 */
export function createDatabase(options: DatabaseOptions): Database {
  const pool = new pg.Pool({
    connectionString: options.connectionString,
    application_name: options.applicationName,
    max: options.maxConnections,
    connectionTimeoutMillis: options.connectionTimeoutMs,
    idleTimeoutMillis: options.idleTimeoutMs,
    statement_timeout: options.statementTimeoutMs,
    lock_timeout: options.lockTimeoutMs,
    idle_in_transaction_session_timeout: options.idleInTransactionTimeoutMs,
    ssl:
      options.tls === 'disabled'
        ? false
        : { ca: options.tls.caCertificate, rejectUnauthorized: true },
  });
  return new Kysely<DB>({ dialect: new PostgresDialect({ pool }) });
}

/** Readiness probe: true when a round trip to the database succeeds. */
export async function isDatabaseReachable(db: Database): Promise<boolean> {
  try {
    await sql`SELECT 1`.execute(db);
    return true;
  } catch {
    return false;
  }
}
