// Composition root and process entry point. Business logic lives elsewhere (and is tested there).
import { loadConfig, readProcessEnvironment } from '@agency-os/config';
import { createDatabase } from '@agency-os/db';
import { systemClock, uuidV7Generator } from '@agency-os/kernel';
import { createLogger, startTelemetry } from '@agency-os/observability';
import { createRemoteJWKSet } from 'jose';
import { createApprovalsService, createKyselyApprovalsUnitOfWork } from '@agency-os/approvals';
import { createApprovalsAdapter } from './adapters/approvals.js';
import { createPostgresAdapters } from './adapters/postgres.js';
import { createValkeyClient } from './adapters/valkey.js';
import { createJwtVerifier } from './auth/token-verifier.js';
import { apiConfigSchema } from './config.js';
import { buildApp } from './http/app.js';

const loaded = loadConfig(apiConfigSchema, readProcessEnvironment());
if (!loaded.ok) {
  createLogger({ service: 'api', level: 'error', environment: 'unknown' }).fatal(
    { issues: loaded.error.details?.['issues'] },
    'invalid configuration',
  );
  process.exit(78);
}
const config = loaded.value;

const telemetry = startTelemetry({
  serviceName: 'agency-os-api',
  serviceVersion: config.SERVICE_VERSION,
  environment: config.NODE_ENV,
  ...(config.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT && {
    otlpTracesEndpoint: config.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT,
  }),
});
const logger = createLogger({
  service: 'api',
  level: config.LOG_LEVEL,
  environment: config.NODE_ENV,
});

const db = createDatabase({
  connectionString: config.DATABASE_URL.reveal().href,
  applicationName: 'agency-os-api',
  maxConnections: config.DATABASE_POOL_MAX,
  connectionTimeoutMs: 5_000,
  idleTimeoutMs: 30_000,
  statementTimeoutMs: 5_000,
  lockTimeoutMs: 2_000,
  idleInTransactionTimeoutMs: 10_000,
  tls:
    config.DATABASE_TLS_CA === undefined ? 'disabled' : { caCertificate: config.DATABASE_TLS_CA },
});

const valkey =
  config.VALKEY_URL === undefined
    ? undefined
    : createValkeyClient({ url: config.VALKEY_URL.reveal().href });

const app = await buildApp({
  logger,
  version: config.SERVICE_VERSION,
  ids: uuidV7Generator,
  tokenVerifier: createJwtVerifier({
    issuer: config.OIDC_ISSUER,
    audience: config.OIDC_AUDIENCE,
    keys: createRemoteJWKSet(config.OIDC_JWKS_URL, {
      timeoutDuration: 5_000,
      cooldownDuration: 30_000,
      cacheMaxAge: 600_000,
    }),
    clock: systemClock,
  }),
  ...createPostgresAdapters(db),
  approvals: createApprovalsAdapter(
    createApprovalsService({
      uow: createKyselyApprovalsUnitOfWork(db, uuidV7Generator),
      ids: uuidV7Generator,
      clock: systemClock,
    }),
  ),
  rateLimit: {
    max: config.RATE_LIMIT_PER_MINUTE,
    timeWindowMs: 60_000,
    ...(valkey && { store: valkey }),
  },
  trustProxy: config.TRUST_PROXY,
});

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'shutting down');
  await app.close();
  await db.destroy();
  await valkey?.quit();
  await telemetry.shutdown();
}
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    shutdown(signal).then(
      () => process.exit(0),
      (error: unknown) => {
        logger.fatal({ err: error }, 'shutdown failed');
        process.exit(1);
      },
    );
  });
}

await app.listen({ host: config.HOST, port: config.PORT });
