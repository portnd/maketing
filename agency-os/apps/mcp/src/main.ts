// Composition root and process entry point. Logic lives in tested modules.
import { loadConfig, readProcessEnvironment } from '@agency-os/config';
import { createLogger } from '@agency-os/observability';
import { createRemoteJWKSet } from 'jose';
import { createAgencyApi } from './api.js';
import { createTokenVerifier } from './auth.js';
import { mcpConfigSchema } from './config.js';
import { buildMcpServer } from './server.js';

const loaded = loadConfig(mcpConfigSchema, readProcessEnvironment());
if (!loaded.ok) {
  createLogger({ service: 'mcp', level: 'error', environment: 'unknown' }).fatal(
    { issues: loaded.error.details?.['issues'] },
    'invalid configuration',
  );
  process.exit(78);
}
const config = loaded.value;
const logger = createLogger({
  service: 'mcp',
  level: config.LOG_LEVEL,
  environment: config.NODE_ENV,
});

const app = await buildMcpServer({
  publicUrl: config.PUBLIC_URL,
  issuer: config.OIDC_ISSUER,
  verify: createTokenVerifier({
    issuer: config.OIDC_ISSUER,
    audience: config.OIDC_AUDIENCE,
    keys: createRemoteJWKSet(config.OIDC_JWKS_URL, { timeoutDuration: 5_000 }),
  }),
  api: createAgencyApi({ baseUrl: config.API_URL }),
  version: config.SERVICE_VERSION,
  trustProxy: config.TRUST_PROXY,
  rateLimit: { max: config.RATE_LIMIT_PER_MINUTE, timeWindowMs: 60_000 },
  logger,
});

const shutdown = (signal: string) => {
  logger.info({ signal }, 'shutting down');
  app.close().then(
    () => process.exit(0),
    (error: unknown) => {
      logger.fatal({ err: error }, 'shutdown failed');
      process.exit(1);
    },
  );
};
process.once('SIGTERM', () => {
  shutdown('SIGTERM');
});
process.once('SIGINT', () => {
  shutdown('SIGINT');
});

await app.listen({ host: config.HOST, port: config.PORT });
