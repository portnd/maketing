import { err, ok, type Result } from '@agency-os/kernel';
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import {
  orderMigrations,
  parseMigrationFile,
  type Migration,
  type MigrationError,
} from './migration.js';

/** The migrations shipped with this package (works from both src/ and dist/). */
export const CORE_MIGRATIONS_DIRECTORY = fileURLToPath(
  new URL('../../migrations/', import.meta.url),
);

/** Reads every `.sql` file in a directory into an ordered, validated list. */
export async function loadMigrations(
  directory: string,
): Promise<Result<readonly Migration[], MigrationError>> {
  const entries = await readdir(directory, { withFileTypes: true });
  const migrations: Migration[] = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.sql')) continue;
    const sql = await readFile(`${directory}/${entry.name}`, 'utf8');
    const parsed = parseMigrationFile(entry.name, sql);
    if (!parsed.ok) return parsed;
    migrations.push(parsed.value);
  }
  const ordered = orderMigrations(migrations);
  return ordered.ok ? ok(ordered.value) : err(ordered.error);
}
