/**
 * Generates Kysely types from the real, fully migrated schema (ENGINEERING_STANDARDS §4.1:
 * types are never hand-written). `--check` fails when the committed file is stale (CI gate).
 */
import { startPostgres, withClient } from '@agency-os/testing';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { format, resolveConfig } from 'prettier';
import { CORE_MIGRATIONS_DIRECTORY, loadMigrations, runMigrations } from '../src/index.js';

const checkOnly = process.argv.includes('--check');
const committed = fileURLToPath(new URL('../src/generated/database.ts', import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), 'agency-os-codegen-'));
const output = checkOnly ? join(scratch, 'database.ts') : committed;

const postgres = await startPostgres();
try {
  const migrations = await loadMigrations(CORE_MIGRATIONS_DIRECTORY);
  if (!migrations.ok) throw migrations.error;
  await withClient(postgres.adminUrl, async (client) => {
    const report = await runMigrations(client, migrations.value);
    if (!report.ok) throw report.error;
  });

  execFileSync(
    'kysely-codegen',
    [
      '--dialect=postgres',
      `--url=${postgres.adminUrl}`,
      `--out-file=${output}`,
      '--include-pattern={core,brand_brain,vault,analytics,analytics_read,onboarding,booking,pipeline,content,feedback,growth,insight,media,web,local_search,reporting}.*',
      '--runtime-enums=false',
    ],
    { stdio: 'inherit' },
  );

  // Format like every other source file, so running Prettier anywhere never changes it.
  const options = (await resolveConfig(committed)) ?? {};
  writeFileSync(
    output,
    await format(readFileSync(output, 'utf8'), { ...options, filepath: committed }),
  );

  if (checkOnly && readFileSync(output, 'utf8') !== readFileSync(committed, 'utf8')) {
    console.error('src/generated/database.ts is out of date. Run `pnpm db:codegen` and commit.');
    process.exitCode = 1;
  }
} finally {
  await postgres.stop();
  rmSync(scratch, { recursive: true, force: true });
}
