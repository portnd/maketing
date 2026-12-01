/**
 * Generates the console's API types from the API's OpenAPI document (ADR 0027 §4).
 *
 *   pnpm --filter @agency-os/console api-types          write src/server/api/schema.ts
 *   pnpm --filter @agency-os/console api-types:check    fail if it is out of date (CI)
 */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import openapiTS, { astToString } from 'openapi-typescript';
import { format, resolveConfig } from 'prettier';

const consoleRoot = path.join(import.meta.dirname, '..');
const source = path.join(consoleRoot, '../api/openapi.json');
const target = path.join(consoleRoot, 'src/server/api/schema.ts');

const HEADER = `/**
 * GENERATED from apps/api/openapi.json by scripts/api-types.ts. Do not edit.
 * Regenerate with: pnpm --filter @agency-os/console api-types
 */
/* eslint-disable */
`;

const document = JSON.parse(await readFile(source, 'utf8')) as Parameters<typeof openapiTS>[0];
const ast = await openapiTS(document, { exportType: true, alphabetize: true });
const prettierOptions = (await resolveConfig(target)) ?? {};
const generated = await format(HEADER + astToString(ast), { ...prettierOptions, filepath: target });

if (process.argv.includes('--check')) {
  const current = await readFile(target, 'utf8').catch(() => '');
  if (current !== generated) {
    console.error(
      'src/server/api/schema.ts is out of date. Run: pnpm --filter @agency-os/console api-types',
    );
    process.exit(1);
  }
  console.log('API types are up to date.');
} else {
  await writeFile(target, generated);
  console.log(`Wrote ${path.relative(consoleRoot, target)}`);
}
