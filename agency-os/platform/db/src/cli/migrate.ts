import {
  loadConfig,
  logLevel,
  nodeEnvironment,
  secretUrl,
  type Environment,
} from '@agency-os/config';
import { createLogger, type Logger } from '@agency-os/observability';
import pg from 'pg';
import { z } from 'zod';
import { CORE_MIGRATIONS_DIRECTORY, loadMigrations } from '../migrations/loader.js';
import { runMigrations } from '../migrations/runner.js';

const migrateConfigSchema = z.object({
  NODE_ENV: nodeEnvironment,
  LOG_LEVEL: logLevel.default('info'),
  /** Connects as the schema owner (migrator), never as the application role. */
  DATABASE_MIGRATOR_URL: secretUrl(['postgres:', 'postgresql:']),
});

export interface MigrateCommandOptions {
  readonly environment: Environment;
  readonly migrationsDirectory?: string;
  /** Injected by tests; defaults to a JSON logger on stdout. */
  readonly logger?: Logger;
}

/** Applies pending migrations. Returns the process exit code. */
export async function runMigrateCommand(options: MigrateCommandOptions): Promise<number> {
  const config = loadConfig(migrateConfigSchema, options.environment);
  if (!config.ok) {
    const fallback =
      options.logger ??
      createLogger({ service: 'db-migrate', level: 'info', environment: 'unknown' });
    fallback.error({ issues: config.error.details?.['issues'] }, 'invalid configuration');
    return 78; // EX_CONFIG
  }

  const logger =
    options.logger ??
    createLogger({
      service: 'db-migrate',
      level: config.value.LOG_LEVEL,
      environment: config.value.NODE_ENV,
    });

  const migrations = await loadMigrations(options.migrationsDirectory ?? CORE_MIGRATIONS_DIRECTORY);
  if (!migrations.ok) {
    logger.error(
      { reason: migrations.error.reason, version: migrations.error.version },
      migrations.error.message,
    );
    return 65; // EX_DATAERR
  }

  const client = new pg.Client({
    connectionString: config.value.DATABASE_MIGRATOR_URL.reveal().href,
    application_name: 'agency-os-migrate',
  });
  try {
    await client.connect();
    const report = await runMigrations(client, migrations.value, { logger });
    if (!report.ok) {
      logger.error(
        { reason: report.error.reason, version: report.error.version },
        report.error.message,
      );
      return 1;
    }
    logger.info(
      { applied: report.value.applied.length, alreadyApplied: report.value.alreadyApplied },
      'migrations complete',
    );
    return 0;
  } catch (cause) {
    logger.error(
      { error: cause instanceof Error ? cause.message : String(cause) },
      'migration run failed',
    );
    return 1;
  } finally {
    await client.end().catch(() => undefined);
  }
}
