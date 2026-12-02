/**
 * Writes the API contract (OpenAPI 3.1) to apps/api/openapi.json from the real
 * route definitions. `--check` fails when the committed contract is stale (CI).
 * Breaking changes against the base branch are detected separately with oasdiff.
 */
import { AppError, err, uuidV7Generator } from '@agency-os/kernel';
import { createLogger } from '@agency-os/observability';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { format, resolveConfig } from 'prettier';
import { buildApp } from '../src/http/app.js';

const unused = () => Promise.reject(new Error('not used while generating the contract'));

const app = await buildApp({
  logger: createLogger({ service: 'openapi', level: 'silent', environment: 'build' }),
  version: '1',
  ids: uuidV7Generator,
  tokenVerifier: { verify: () => Promise.resolve(err(new AppError('UNAUTHENTICATED', 'n/a'))) },
  identity: { findUserBySubject: unused, findRole: unused, listMemberships: unused },
  tenants: { getTenant: unused },
  audit: { verify: unused },
  approvals: { listPending: unused, decide: unused },
  brandBrain: {
    listBrands: unused,
    createBrand: unused,
    getBrand: unused,
    listDocuments: unused,
    addDocument: unused,
    eraseDocument: unused,
    readDocumentText: unused,
    search: unused,
    listProfiles: unused,
    saveProfileDraft: unused,
    getProfile: unused,
    getApprovedProfile: unused,
    approveProfile: unused,
    requestProfileExtraction: unused,
    getProfileExtraction: unused,
  },
  analytics: {
    listConnections: unused,
    addConnection: unused,
    setConnectionStatus: unused,
    pageTwoKeywords: unused,
    marketingDaily: unused,
    metaAdsDaily: unused,
    weeklySummary: unused,
    listAnomalies: unused,
    acknowledgeAnomaly: unused,
  },
  onboarding: { getReadiness: unused, setRequirementStatus: unused },
  readiness: { isReady: () => Promise.resolve(true) },
  rateLimit: { max: 1, timeWindowMs: 1 },
  trustProxy: false,
});
await app.ready();
await app.close();

const target = fileURLToPath(new URL('../openapi.json', import.meta.url));
// Formatted like every other file, so running Prettier anywhere never changes it.
const contract = await format(JSON.stringify(app.swagger()), {
  ...((await resolveConfig(target)) ?? {}),
  filepath: target,
});
if (process.argv.includes('--check')) {
  if (readFileSync(target, 'utf8') !== contract) {
    console.error(
      'apps/api/openapi.json is out of date. Run `pnpm --filter @agency-os/api openapi`.',
    );
    process.exitCode = 1;
  }
} else {
  writeFileSync(target, contract);
}
