import { err, ok, type Result } from '@agency-os/kernel';
import { createHash } from 'node:crypto';

/** A forward-only SQL migration file, e.g. `0002_core_tenancy.sql`. */
export interface Migration {
  readonly version: number;
  readonly name: string;
  readonly sql: string;
  /** sha256 of the exact file contents; detects edits to already-applied files. */
  readonly checksum: string;
  /** False when the file opts out with `-- migrate:no-transaction` (e.g. CREATE INDEX CONCURRENTLY). */
  readonly transactional: boolean;
}

export interface AppliedMigration {
  readonly version: number;
  readonly name: string;
  readonly checksum: string;
}

export type MigrationErrorReason =
  | 'invalid_file_name'
  | 'empty_file'
  | 'duplicate_version'
  | 'version_gap'
  | 'unknown_applied_version'
  | 'checksum_mismatch'
  | 'name_mismatch'
  | 'execution_failed';

export class MigrationError extends Error {
  readonly reason: MigrationErrorReason;
  readonly version: number | undefined;

  constructor(
    reason: MigrationErrorReason,
    message: string,
    options: { version?: number; cause?: unknown } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'MigrationError';
    this.reason = reason;
    this.version = options.version;
  }
}

const FILE_NAME = /^(\d{4})_([a-z0-9]+(?:_[a-z0-9]+)*)\.sql$/;
const NO_TRANSACTION_DIRECTIVE = /^\s*--\s*migrate:no-transaction\s*$/m;

export function checksumOf(sql: string): string {
  return createHash('sha256').update(sql, 'utf8').digest('hex');
}

export function parseMigrationFile(
  fileName: string,
  sql: string,
): Result<Migration, MigrationError> {
  const match = FILE_NAME.exec(fileName);
  const versionText = match?.[1];
  const name = match?.[2];
  if (versionText === undefined || name === undefined) {
    return err(
      new MigrationError(
        'invalid_file_name',
        `Migration file "${fileName}" must match NNNN_snake_case_name.sql`,
      ),
    );
  }
  const version = Number(versionText);
  if (version === 0) {
    return err(new MigrationError('invalid_file_name', 'Migration versions start at 0001'));
  }
  if (sql.trim().length === 0) {
    return err(new MigrationError('empty_file', `Migration ${fileName} is empty`, { version }));
  }
  return ok({
    version,
    name,
    sql,
    checksum: checksumOf(sql),
    transactional: !NO_TRANSACTION_DIRECTIVE.test(sql),
  });
}

/** Sorts migrations and requires versions to be unique and contiguous from 1. */
export function orderMigrations(
  migrations: readonly Migration[],
): Result<readonly Migration[], MigrationError> {
  const sorted = [...migrations].sort((a, b) => a.version - b.version);
  for (const [index, migration] of sorted.entries()) {
    const expected = index + 1;
    if (migration.version < expected) {
      return err(
        new MigrationError(
          'duplicate_version',
          `Duplicate migration version ${String(migration.version)}`,
          {
            version: migration.version,
          },
        ),
      );
    }
    if (migration.version > expected) {
      return err(
        new MigrationError('version_gap', `Missing migration version ${String(expected)}`, {
          version: expected,
        }),
      );
    }
  }
  return ok(sorted);
}

/**
 * Decides which migrations still need to run. Refuses to proceed when history
 * and files disagree: an applied file was edited, renamed or deleted.
 */
export function planMigrations(
  available: readonly Migration[],
  applied: readonly AppliedMigration[],
): Result<readonly Migration[], MigrationError> {
  const byVersion = new Map(available.map((migration) => [migration.version, migration]));
  for (const record of applied) {
    const file = byVersion.get(record.version);
    if (!file) {
      return err(
        new MigrationError(
          'unknown_applied_version',
          `Database has migration ${String(record.version)} (${record.name}) but no such file exists`,
          { version: record.version },
        ),
      );
    }
    if (file.name !== record.name) {
      return err(
        new MigrationError(
          'name_mismatch',
          `Migration ${String(record.version)} was applied as "${record.name}" but the file is "${file.name}"`,
          { version: record.version },
        ),
      );
    }
    if (file.checksum !== record.checksum) {
      return err(
        new MigrationError(
          'checksum_mismatch',
          `Migration ${String(record.version)} (${record.name}) was modified after being applied; add a new migration instead`,
          { version: record.version },
        ),
      );
    }
  }
  const appliedVersions = new Set(applied.map((record) => record.version));
  return ok(available.filter((migration) => !appliedVersions.has(migration.version)));
}
