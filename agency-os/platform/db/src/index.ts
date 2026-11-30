export { withAccessScope, type AccessScope, type ScopedTransaction } from './access-scope.js';
export { runMigrateCommand, type MigrateCommandOptions } from './cli/migrate.js';
export {
  createDatabase,
  isDatabaseReachable,
  type Database,
  type DatabaseOptions,
} from './database.js';
export type * from './generated/database.js';
export { CORE_MIGRATIONS_DIRECTORY, loadMigrations } from './migrations/loader.js';
export {
  checksumOf,
  MigrationError,
  orderMigrations,
  parseMigrationFile,
  planMigrations,
  type AppliedMigration,
  type Migration,
  type MigrationErrorReason,
} from './migrations/migration.js';
export {
  MIGRATION_LOCK_KEY,
  runMigrations,
  type AppliedReport,
  type MigrationLogger,
  type MigrationReport,
  type RunMigrationsOptions,
} from './migrations/runner.js';
