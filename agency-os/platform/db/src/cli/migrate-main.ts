// Process entry point: `node dist/cli/migrate-main.js`. Logic lives in migrate.ts (tested).
import { readProcessEnvironment } from '@agency-os/config';
import { runMigrateCommand } from './migrate.js';

process.exitCode = await runMigrateCommand({ environment: readProcessEnvironment() });
