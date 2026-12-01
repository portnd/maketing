// Composition root and process entry point. Logic lives in tested modules.
import {
  createEmbedder,
  createAgentRuntime,
  createAnthropicGatewayFromOptions,
  createLedgerSpendGuard,
  createUnconfiguredEmbeddingGateway,
  createUnconfiguredModelGateway,
  createVoyageGateway,
} from '@agency-os/agent-runtime';
import { createApprovalsService, createKyselyApprovalsUnitOfWork } from '@agency-os/approvals';
import {
  createBrandBrainService,
  createKyselyBrandBrainUnitOfWork,
  createProfileExtractionRunner,
  createProfileExtractor,
} from '@agency-os/brand-brain';
import { loadConfig, readProcessEnvironment } from '@agency-os/config';
import { createDatabase, type DatabaseOptions } from '@agency-os/db';
import { systemClock, uuidV7Generator } from '@agency-os/kernel';
import { createLogger, startTelemetry } from '@agency-os/observability';
import { createOutboxRelay, runRelayLoop } from '@agency-os/outbox';
import { Client, Connection } from '@temporalio/client';
import { NativeConnection, Runtime, Worker } from '@temporalio/worker';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createApprovalActivities } from './activities/approval-activities.js';
import { createBrandBrainActivities } from './activities/brand-brain-activities.js';
import { createProfileExtractionActivities } from './activities/profile-extraction-activities.js';
import { workflowBundlerOptions, workflowsPath } from './bundler.js';
import { workerConfigSchema } from './config.js';
import { createTemporalEventPublisher } from './publishing/temporal-publisher.js';

const loaded = loadConfig(workerConfigSchema, readProcessEnvironment());
if (!loaded.ok) {
  createLogger({ service: 'worker', level: 'error', environment: 'unknown' }).fatal(
    { issues: loaded.error.details?.['issues'] },
    'invalid configuration',
  );
  process.exit(78);
}
const config = loaded.value;

const telemetry = startTelemetry({
  serviceName: 'agency-os-worker',
  serviceVersion: config.SERVICE_VERSION,
  environment: config.NODE_ENV,
  ...(config.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT && {
    otlpTracesEndpoint: config.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT,
  }),
});
const logger = createLogger({
  service: 'worker',
  level: config.LOG_LEVEL,
  environment: config.NODE_ENV,
});

const databaseDefaults: Omit<DatabaseOptions, 'connectionString' | 'applicationName'> = {
  maxConnections: 5,
  connectionTimeoutMs: 5_000,
  idleTimeoutMs: 30_000,
  statementTimeoutMs: 15_000,
  lockTimeoutMs: 5_000,
  idleInTransactionTimeoutMs: 30_000,
  tls:
    config.DATABASE_TLS_CA === undefined ? 'disabled' : { caCertificate: config.DATABASE_TLS_CA },
};
const db = createDatabase({
  ...databaseDefaults,
  connectionString: config.DATABASE_URL.reveal().href,
  applicationName: 'agency-os-worker',
});
const relayDb = createDatabase({
  ...databaseDefaults,
  connectionString: config.DATABASE_RELAY_URL.reveal().href,
  applicationName: 'agency-os-outbox-relay',
});

// We own shutdown (relay first, then the worker), so Temporal must not install signal handlers.
Runtime.install({ shutdownSignals: [] });
const connectionOptions = {
  address: config.TEMPORAL_ADDRESS,
  tls: config.TEMPORAL_TLS,
  ...(config.TEMPORAL_API_KEY && { apiKey: config.TEMPORAL_API_KEY.reveal() }),
};
const nativeConnection = await NativeConnection.connect(connectionOptions);
const clientConnection = await Connection.connect(connectionOptions);
const client = new Client({ connection: clientConnection, namespace: config.TEMPORAL_NAMESPACE });

const approvals = createApprovalsService({
  uow: createKyselyApprovalsUnitOfWork(db, uuidV7Generator),
  ids: uuidV7Generator,
  clock: systemClock,
});

if (config.VOYAGE_API_KEY === undefined) {
  logger.warn('VOYAGE_API_KEY is not set: Brand Brain documents will fail to embed');
}
const brandBrain = createBrandBrainService({
  uow: createKyselyBrandBrainUnitOfWork(db, uuidV7Generator),
  embedder: createEmbedder({
    gateway:
      config.VOYAGE_API_KEY === undefined
        ? createUnconfiguredEmbeddingGateway()
        : createVoyageGateway({ apiKey: config.VOYAGE_API_KEY.reveal() }),
    spend: createLedgerSpendGuard(db, uuidV7Generator, systemClock),
    clock: systemClock,
    ids: uuidV7Generator,
  }),
  ids: uuidV7Generator,
  clock: systemClock,
});

if (config.ANTHROPIC_API_KEY === undefined) {
  logger.warn('ANTHROPIC_API_KEY is not set: AI profile extraction jobs will fail');
}
const profileExtractionRunner = createProfileExtractionRunner({
  uow: createKyselyBrandBrainUnitOfWork(db, uuidV7Generator),
  extractor: createProfileExtractor({
    runtime: createAgentRuntime({
      gateway:
        config.ANTHROPIC_API_KEY === undefined
          ? createUnconfiguredModelGateway()
          : createAnthropicGatewayFromOptions({ apiKey: config.ANTHROPIC_API_KEY.reveal() }),
      spend: createLedgerSpendGuard(db, uuidV7Generator, systemClock),
      clock: systemClock,
      ids: uuidV7Generator,
    }),
  }),
  ids: uuidV7Generator,
  clock: systemClock,
});

const bundlePath = fileURLToPath(new URL('./workflow-bundle.js', import.meta.url));
const worker = await Worker.create({
  connection: nativeConnection,
  namespace: config.TEMPORAL_NAMESPACE,
  taskQueue: config.TEMPORAL_TASK_QUEUE,
  activities: {
    ...createApprovalActivities({ approvals }),
    ...createBrandBrainActivities({ brandBrain }),
    ...createProfileExtractionActivities({ runner: profileExtractionRunner }),
  },
  ...(existsSync(bundlePath)
    ? { workflowBundle: { codePath: bundlePath } }
    : { workflowsPath: workflowsPath('.ts'), bundlerOptions: workflowBundlerOptions }),
});

const relay = createOutboxRelay({
  db: relayDb,
  publisher: createTemporalEventPublisher({
    workflows: client.workflow,
    taskQueue: config.TEMPORAL_TASK_QUEUE,
  }),
  policy: { baseDelayMs: 1_000, maxDelayMs: 300_000, maxAttempts: 12 },
  random: () => (crypto.getRandomValues(new Uint32Array(1))[0] ?? 0) / 2 ** 32,
  logger,
  batchSize: config.OUTBOX_BATCH_SIZE,
  leaseMs: config.OUTBOX_LEASE_MS,
});

const stop = new AbortController();
const relayLoop = runRelayLoop(relay, {
  idleIntervalMs: config.OUTBOX_IDLE_INTERVAL_MS,
  errorBackoffMs: 5_000,
  signal: stop.signal,
  logger,
});
const workerRun = worker.run();
logger.info({ taskQueue: config.TEMPORAL_TASK_QUEUE }, 'worker started');

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'shutting down');
  stop.abort();
  worker.shutdown();
  await Promise.allSettled([relayLoop, workerRun]);
  await Promise.allSettled([
    db.destroy(),
    relayDb.destroy(),
    nativeConnection.close(),
    clientConnection.close(),
  ]);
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

await workerRun.catch((error: unknown) => {
  logger.fatal({ err: error }, 'worker stopped unexpectedly');
  process.exitCode = 1;
});
