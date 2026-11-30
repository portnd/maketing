import { err, ok, type Result } from '@agency-os/kernel';
import type pg from 'pg';
import { performance } from 'node:perf_hooks';
import {
  MigrationError,
  planMigrations,
  type AppliedMigration,
  type Migration,
} from './migration.js';

/** Arbitrary constant shared by every runner so only one can migrate at a time. */
export const MIGRATION_LOCK_KEY = 7_294_413_029_174_219n;

export interface MigrationLogger {
  info(fields: Record<string, unknown>, message: string): void;
}

export interface RunMigrationsOptions {
  readonly logger?: MigrationLogger;
  /** Defaults applied before each migration; a file may tighten or relax them with SET LOCAL. */
  readonly lockTimeoutMs?: number;
  readonly statementTimeoutMs?: number;
}

export interface AppliedReport {
  readonly version: number;
  readonly name: string;
  readonly durationMs: number;
}

export interface MigrationReport {
  readonly applied: readonly AppliedReport[];
  readonly alreadyApplied: number;
}

const HISTORY_DDL = `
  CREATE SCHEMA IF NOT EXISTS agency_migrations;
  REVOKE ALL ON SCHEMA agency_migrations FROM PUBLIC;
  CREATE TABLE IF NOT EXISTS agency_migrations.history (
    version      integer     PRIMARY KEY,
    name         text        NOT NULL,
    checksum     text        NOT NULL,
    duration_ms  integer     NOT NULL,
    applied_at   timestamptz NOT NULL DEFAULT now()
  );
`;

/**
 * Applies pending migrations under a cluster-wide advisory lock. Each
 * transactional migration and its history row commit atomically, so a failure
 * leaves the database exactly at the previous version.
 */
export async function runMigrations(
  client: pg.ClientBase,
  migrations: readonly Migration[],
  options: RunMigrationsOptions = {},
): Promise<Result<MigrationReport, MigrationError>> {
  const lockTimeout = `${String(options.lockTimeoutMs ?? 5_000)}ms`;
  const statementTimeout = `${String(options.statementTimeoutMs ?? 600_000)}ms`;

  await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_KEY.toString()]);
  try {
    await client.query(HISTORY_DDL);
    const history = await client.query<AppliedMigration>(
      'SELECT version, name, checksum FROM agency_migrations.history ORDER BY version',
    );
    const plan = planMigrations(migrations, history.rows);
    if (!plan.ok) return plan;

    const applied: AppliedReport[] = [];
    for (const migration of plan.value) {
      const started = performance.now();
      const outcome = migration.transactional
        ? await applyInTransaction(client, migration, lockTimeout, statementTimeout, started)
        : await applyWithoutTransaction(client, migration, lockTimeout, statementTimeout, started);
      if (!outcome.ok) return outcome;
      applied.push(outcome.value);
      options.logger?.info(
        { version: migration.version, name: migration.name, durationMs: outcome.value.durationMs },
        'migration applied',
      );
    }
    return ok({ applied, alreadyApplied: history.rows.length });
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_KEY.toString()]);
  }
}

async function applyInTransaction(
  client: pg.ClientBase,
  migration: Migration,
  lockTimeout: string,
  statementTimeout: string,
  started: number,
): Promise<Result<AppliedReport, MigrationError>> {
  try {
    await client.query('BEGIN');
    await client.query(
      `SELECT set_config('lock_timeout', $1, true), set_config('statement_timeout', $2, true)`,
      [lockTimeout, statementTimeout],
    );
    await client.query(migration.sql);
    const durationMs = Math.round(performance.now() - started);
    await recordApplied(client, migration, durationMs);
    await client.query('COMMIT');
    return ok({ version: migration.version, name: migration.name, durationMs });
  } catch (cause) {
    await client.query('ROLLBACK');
    return err(executionFailed(migration, cause));
  }
}

async function applyWithoutTransaction(
  client: pg.ClientBase,
  migration: Migration,
  lockTimeout: string,
  statementTimeout: string,
  started: number,
): Promise<Result<AppliedReport, MigrationError>> {
  try {
    await client.query(
      `SELECT set_config('lock_timeout', $1, false), set_config('statement_timeout', $2, false)`,
      [lockTimeout, statementTimeout],
    );
    await client.query(migration.sql);
    const durationMs = Math.round(performance.now() - started);
    await recordApplied(client, migration, durationMs);
    return ok({ version: migration.version, name: migration.name, durationMs });
  } catch (cause) {
    return err(executionFailed(migration, cause));
  } finally {
    await client.query('RESET lock_timeout; RESET statement_timeout');
  }
}

async function recordApplied(
  client: pg.ClientBase,
  migration: Migration,
  durationMs: number,
): Promise<void> {
  await client.query(
    'INSERT INTO agency_migrations.history (version, name, checksum, duration_ms) VALUES ($1, $2, $3, $4)',
    [migration.version, migration.name, migration.checksum, durationMs],
  );
}

function executionFailed(migration: Migration, cause: unknown): MigrationError {
  const detail = cause instanceof Error ? cause.message : String(cause);
  return new MigrationError(
    'execution_failed',
    `Migration ${String(migration.version)} (${migration.name}) failed: ${detail}`,
    { version: migration.version, cause },
  );
}
