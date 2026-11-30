import { withClient } from '@agency-os/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { scratchDatabase } from '../../test/support.js';
import { parseMigrationFile, type Migration } from './migration.js';
import { runMigrations } from './runner.js';

function migration(version: number, sql: string, name = `step_${String(version)}`): Migration {
  const parsed = parseMigrationFile(`${String(version).padStart(4, '0')}_${name}.sql`, sql);
  if (!parsed.ok) throw parsed.error;
  return parsed.value;
}

const tables = (url: string) =>
  withClient(url, async (client) => {
    const result = await client.query<{ tablename: string }>(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename",
    );
    return result.rows.map((row) => row.tablename);
  });

const history = (url: string) =>
  withClient(url, async (client) => {
    const result = await client.query<{ version: number; name: string }>(
      'SELECT version, name FROM agency_migrations.history ORDER BY version',
    );
    return result.rows;
  });

describe('runMigrations', () => {
  let database: Awaited<ReturnType<typeof scratchDatabase>>;

  beforeEach(async () => {
    database = await scratchDatabase();
  });

  afterEach(async () => {
    await database.drop();
  });

  const one = migration(1, 'CREATE TABLE a (id bigint PRIMARY KEY);');
  const two = migration(2, 'CREATE TABLE b (id bigint PRIMARY KEY);');

  it('applies pending migrations in order, records them and logs each one', async () => {
    const logger = { info: vi.fn() };
    const report = await withClient(database.url, (client) =>
      runMigrations(client, [one, two], { logger }),
    );

    expect(report.ok && report.value.applied.map((a) => a.version)).toEqual([1, 2]);
    expect(report.ok && report.value.alreadyApplied).toBe(0);
    expect(await tables(database.url)).toEqual(['a', 'b']);
    expect(await history(database.url)).toEqual([
      { version: 1, name: 'step_1' },
      { version: 2, name: 'step_2' },
    ]);
    expect(logger.info).toHaveBeenCalledTimes(2);
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ version: 1, name: 'step_1' }),
      'migration applied',
    );
  });

  it('is idempotent: a second run applies nothing', async () => {
    await withClient(database.url, (client) => runMigrations(client, [one, two]));
    const report = await withClient(database.url, (client) => runMigrations(client, [one, two]));
    expect(report).toEqual({ ok: true, value: { applied: [], alreadyApplied: 2 } });
  });

  it('applies only what is new', async () => {
    await withClient(database.url, (client) => runMigrations(client, [one]));
    const report = await withClient(database.url, (client) => runMigrations(client, [one, two]));
    expect(report.ok && report.value.applied.map((a) => a.version)).toEqual([2]);
  });

  it('rolls back a failing migration completely and stops', async () => {
    const broken = migration(2, 'CREATE TABLE b (id bigint); SELECT * FROM does_not_exist;');
    const three = migration(3, 'CREATE TABLE c (id bigint);');
    const report = await withClient(database.url, (client) =>
      runMigrations(client, [one, broken, three]),
    );

    expect(report.ok ? undefined : report.error).toMatchObject({
      reason: 'execution_failed',
      version: 2,
    });
    expect(report.ok ? '' : report.error.message).toContain('does_not_exist');
    expect(await tables(database.url)).toEqual(['a']);
    expect(await history(database.url)).toEqual([{ version: 1, name: 'step_1' }]);
  });

  it('refuses to run when an applied migration was edited', async () => {
    await withClient(database.url, (client) => runMigrations(client, [one]));
    const edited = migration(1, 'CREATE TABLE a (id bigint PRIMARY KEY, extra text);');
    const report = await withClient(database.url, (client) => runMigrations(client, [edited, two]));
    expect(report.ok ? undefined : report.error.reason).toBe('checksum_mismatch');
    expect(await tables(database.url)).toEqual(['a']);
  });

  it('runs no-transaction migrations (CREATE INDEX CONCURRENTLY) and resets session timeouts', async () => {
    const concurrent = migration(
      2,
      '-- migrate:no-transaction\nCREATE INDEX CONCURRENTLY a_id_idx ON a (id);',
    );
    const outcome = await withClient(database.url, async (client) => {
      const report = await runMigrations(client, [one, concurrent]);
      const timeout = await client.query<{ lock_timeout: string }>('SHOW lock_timeout');
      return { report, lockTimeout: timeout.rows[0]?.lock_timeout };
    });
    expect(outcome.report.ok && outcome.report.value.applied.map((a) => a.version)).toEqual([1, 2]);
    expect(outcome.lockTimeout).toBe('0');
  });

  it('reports a failing no-transaction migration without recording it', async () => {
    const failing = migration(
      2,
      '-- migrate:no-transaction\nCREATE INDEX CONCURRENTLY x ON missing (id);',
    );
    const report = await withClient(database.url, (client) =>
      runMigrations(client, [one, failing]),
    );
    expect(report.ok ? undefined : report.error).toMatchObject({
      reason: 'execution_failed',
      version: 2,
    });
    expect(await history(database.url)).toEqual([{ version: 1, name: 'step_1' }]);
  });

  it('applies default lock and statement timeouts inside each migration', async () => {
    const probe = migration(
      1,
      "CREATE TABLE probe AS SELECT current_setting('lock_timeout') AS lock_t, current_setting('statement_timeout') AS stmt_t;",
    );
    await withClient(database.url, (client) =>
      runMigrations(client, [probe], { lockTimeoutMs: 1234, statementTimeoutMs: 5678 }),
    );
    const row = await withClient(database.url, async (client) => {
      const result = await client.query<{ lock_t: string; stmt_t: string }>('SELECT * FROM probe');
      return result.rows[0];
    });
    expect(row).toEqual({ lock_t: '1234ms', stmt_t: '5678ms' });
  });

  it('serialises concurrent runners: each migration is applied exactly once', async () => {
    const slow = migration(1, 'SELECT pg_sleep(0.3); CREATE TABLE a (id bigint);');
    const [first, second] = await Promise.all([
      withClient(database.url, (client) => runMigrations(client, [slow, two])),
      withClient(database.url, (client) => runMigrations(client, [slow, two])),
    ]);
    const appliedCounts = [first, second].map((r) => (r.ok ? r.value.applied.length : -1));
    expect(appliedCounts.sort((a, b) => a - b)).toEqual([0, 2]);
    expect(await history(database.url)).toHaveLength(2);
  });
});
