import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  checksumOf,
  MigrationError,
  orderMigrations,
  parseMigrationFile,
  planMigrations,
  type Migration,
} from './migration.js';

function migration(
  version: number,
  name = `step_${String(version)}`,
  sql = `SELECT ${String(version)};`,
): Migration {
  const parsed = parseMigrationFile(`${String(version).padStart(4, '0')}_${name}.sql`, sql);
  if (!parsed.ok) throw parsed.error;
  return parsed.value;
}

describe('parseMigrationFile', () => {
  it('parses version, name, checksum and transactional mode', () => {
    const result = parseMigrationFile('0002_core_tenancy.sql', 'CREATE TABLE t (id int);');
    expect(result).toEqual({
      ok: true,
      value: {
        version: 2,
        name: 'core_tenancy',
        sql: 'CREATE TABLE t (id int);',
        checksum: checksumOf('CREATE TABLE t (id int);'),
        transactional: true,
      },
    });
  });

  it('detects the no-transaction directive on its own line', () => {
    const sql = '-- migrate:no-transaction\nCREATE INDEX CONCURRENTLY i ON t (c);';
    const result = parseMigrationFile('0005_add_index.sql', sql);
    expect(result.ok && result.value.transactional).toBe(false);
  });

  it('does not treat the directive inside other text as an opt-out', () => {
    const sql = '-- do not use migrate:no-transaction here\nSELECT 1;';
    const result = parseMigrationFile('0005_add_index.sql', sql);
    expect(result.ok && result.value.transactional).toBe(true);
  });

  it.each([
    '2_short.sql',
    '0002-core.sql',
    '0002_Core.sql',
    '0002_core.SQL',
    '0002_core__double.sql',
    '0002_.sql',
    '../0002_core.sql',
  ])('rejects invalid file name %j', (fileName) => {
    const result = parseMigrationFile(fileName, 'SELECT 1;');
    expect(result.ok ? undefined : result.error.reason).toBe('invalid_file_name');
  });

  it('rejects version zero', () => {
    const result = parseMigrationFile('0000_init.sql', 'SELECT 1;');
    expect(result.ok ? undefined : result.error.reason).toBe('invalid_file_name');
  });

  it('rejects an empty file', () => {
    const result = parseMigrationFile('0001_empty.sql', '  \n ');
    expect(result.ok ? undefined : result.error).toMatchObject({
      reason: 'empty_file',
      version: 1,
    });
  });
});

describe('checksumOf', () => {
  it('is a stable sha256 hex digest', () => {
    expect(checksumOf('SELECT 1;')).toMatch(/^[0-9a-f]{64}$/);
    expect(checksumOf('SELECT 1;')).toBe(checksumOf('SELECT 1;'));
  });

  it('changes when any byte changes, including whitespace', () => {
    expect(checksumOf('SELECT 1;')).not.toBe(checksumOf('SELECT 1; '));
  });
});

describe('orderMigrations', () => {
  it('sorts contiguous migrations by version', () => {
    const result = orderMigrations([migration(3), migration(1), migration(2)]);
    expect(result.ok && result.value.map((m) => m.version)).toEqual([1, 2, 3]);
  });

  it('accepts an empty list', () => {
    expect(orderMigrations([])).toEqual({ ok: true, value: [] });
  });

  it('rejects duplicate versions', () => {
    const result = orderMigrations([migration(1), migration(2, 'a'), migration(2, 'b')]);
    expect(result.ok ? undefined : result.error).toMatchObject({
      reason: 'duplicate_version',
      version: 2,
    });
  });

  it('rejects gaps, naming the missing version', () => {
    const result = orderMigrations([migration(1), migration(3)]);
    expect(result.ok ? undefined : result.error).toMatchObject({
      reason: 'version_gap',
      version: 2,
    });
  });

  it('rejects lists that do not start at 1', () => {
    const result = orderMigrations([migration(2)]);
    expect(result.ok ? undefined : result.error).toMatchObject({
      reason: 'version_gap',
      version: 1,
    });
  });

  it('orders any permutation of a contiguous set', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 30 }).chain((n) =>
          fc.shuffledSubarray(
            Array.from({ length: n }, (_, i) => i + 1),
            { minLength: n, maxLength: n },
          ),
        ),
        (versions) => {
          const result = orderMigrations(versions.map((v) => migration(v)));
          expect(result.ok && result.value.map((m) => m.version)).toEqual(
            [...versions].sort((a, b) => a - b),
          );
        },
      ),
    );
  });
});

describe('planMigrations', () => {
  const [one, two, three] = [migration(1), migration(2), migration(3)];
  const files = [one, two, three];
  const record = (m: Migration) => ({ version: m.version, name: m.name, checksum: m.checksum });

  it('returns every migration for an empty database', () => {
    expect(planMigrations(files, [])).toEqual({ ok: true, value: files });
  });

  it('returns only the migrations not yet applied', () => {
    const result = planMigrations(files, [record(one)]);
    expect(result.ok && result.value.map((m) => m.version)).toEqual([2, 3]);
  });

  it('returns nothing when the database is up to date', () => {
    expect(planMigrations(files, files.map(record))).toEqual({ ok: true, value: [] });
  });

  it('refuses when an applied file was edited', () => {
    const edited = { ...record(one), checksum: checksumOf('something else') };
    const result = planMigrations(files, [edited]);
    expect(result.ok ? undefined : result.error).toBeInstanceOf(MigrationError);
    expect(result.ok ? undefined : result.error).toMatchObject({
      reason: 'checksum_mismatch',
      version: 1,
    });
  });

  it('refuses when an applied file was renamed', () => {
    const renamed = { ...record(two), name: 'old_name' };
    const result = planMigrations(files, [record(one), renamed]);
    expect(result.ok ? undefined : result.error).toMatchObject({
      reason: 'name_mismatch',
      version: 2,
    });
  });

  it('refuses when the database has a migration with no file', () => {
    const result = planMigrations(files, [{ version: 9, name: 'ghost', checksum: 'x' }]);
    expect(result.ok ? undefined : result.error).toMatchObject({
      reason: 'unknown_applied_version',
      version: 9,
    });
  });
});

describe('MigrationError', () => {
  it('keeps reason, version and cause', () => {
    const cause = new Error('syntax error');
    const error = new MigrationError('execution_failed', 'failed', { version: 4, cause });
    expect(error).toMatchObject({ name: 'MigrationError', reason: 'execution_failed', version: 4 });
    expect(error.cause).toBe(cause);
  });

  it('has no version or cause unless given', () => {
    const error = new MigrationError('version_gap', 'gap');
    expect(error.version).toBeUndefined();
    expect(error).not.toHaveProperty('cause');
  });
});
