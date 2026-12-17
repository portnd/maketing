import { tmpdir } from 'node:os';
import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';
import { E2E } from './e2e/env';

const repoRoot = path.join(import.meta.dirname, '../..');
// eslint-disable-next-line no-restricted-properties -- CI detection for the test runner only
const ci = process.env['CI'] === 'true';

/**
 * End-to-end tests: a real browser against the built console, the built API and the development
 * Keycloak (ADR 0027 §6). Run `pnpm dev:up && pnpm build` first; `pnpm test:e2e` prepares the
 * database and starts both servers.
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  forbidOnly: ci,
  retries: 0,
  timeout: 60_000,
  reporter: ci ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: E2E.consoleUrl,
    locale: 'th-TH',
    timezoneId: 'Asia/Bangkok',
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'pnpm --filter @agency-os/api start',
      cwd: repoRoot,
      url: `${E2E.apiUrl}/health/ready`,
      reuseExistingServer: !ci,
      timeout: 60_000,
      env: {
        NODE_ENV: 'development',
        LOG_LEVEL: 'warn',
        PORT: String(E2E.ports.api),
        DATABASE_URL: E2E.appDatabaseUrl,
        OIDC_ISSUER: E2E.issuer,
        OIDC_AUDIENCE: 'agency-os-api',
        OIDC_JWKS_URL: `${E2E.issuer}/protocol/openid-connect/certs`,
        DATABASE_PROVISIONER_URL: E2E.provisionerDatabaseUrl,
        KEYCLOAK_ADMIN_URL: E2E.keycloakUrl,
        KEYCLOAK_PROVISIONER_CLIENT_SECRET: E2E.provisionerClientSecret,
        // One test user does in a minute what a person does in a day; the limit has its own tests.
        RATE_LIMIT_PER_MINUTE: '2000',
        MEDIA_ROOT: path.join(tmpdir(), 'agency-os-e2e-media'),
      },
    },
    {
      // The standalone server, exactly as it is deployed.
      command: 'pnpm --filter @agency-os/console start',
      cwd: repoRoot,
      url: `${E2E.consoleUrl}/auth/signed-out`,
      reuseExistingServer: !ci,
      timeout: 60_000,
      env: {
        PORT: String(E2E.ports.console),
        HOSTNAME: '127.0.0.1',
        APP_URL: E2E.consoleUrl,
        OIDC_ISSUER: E2E.issuer,
        OIDC_CLIENT_ID: 'agency-os-console',
        OIDC_CLIENT_SECRET: E2E.clientSecret,
        API_URL: E2E.apiUrl,
        VALKEY_URL: E2E.valkeyUrl,
        LOGIN_STATE_KEY: E2E.loginStateKey,
        GOOGLE_SERVICE_ACCOUNT_EMAIL: 'sync@agency-os-e2e.iam.gserviceaccount.com',
      },
    },
  ],
});
