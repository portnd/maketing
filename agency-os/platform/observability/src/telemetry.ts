import { context, propagation, trace } from '@opentelemetry/api';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { PgInstrumentation } from '@opentelemetry/instrumentation-pg';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { NodeSDK } from '@opentelemetry/sdk-node';
import { BatchSpanProcessor, type SpanProcessor } from '@opentelemetry/sdk-trace';
import { ATTR_SERVICE_NAME, ATTR_SERVICE_VERSION } from '@opentelemetry/semantic-conventions';

export interface TelemetryOptions {
  readonly serviceName: string;
  readonly serviceVersion: string;
  readonly environment: string;
  /** OTLP/HTTP traces endpoint (e.g. `http://collector:4318/v1/traces`). */
  readonly otlpTracesEndpoint?: URL;
  /** Explicit processors (used by tests); takes precedence over the OTLP endpoint. */
  readonly spanProcessors?: readonly SpanProcessor[];
  /**
   * Register HTTP and Postgres auto-instrumentation. In ESM processes this also
   * requires starting Node with `--import @opentelemetry/instrumentation/hook.mjs`.
   */
  readonly autoInstrument?: boolean;
}

export interface Telemetry {
  readonly enabled: boolean;
  /** Flushes pending spans and unregisters global providers. Idempotent. */
  shutdown(): Promise<void>;
}

const DISABLED: Telemetry = { enabled: false, shutdown: () => Promise.resolve() };

/**
 * Starts tracing. With neither an endpoint nor processors, tracing stays off and
 * nothing is sent anywhere (no implicit defaults from OTEL_* variables).
 */
export function startTelemetry(options: TelemetryOptions): Telemetry {
  const spanProcessors: SpanProcessor[] = options.spanProcessors
    ? [...options.spanProcessors]
    : options.otlpTracesEndpoint
      ? [
          new BatchSpanProcessor({
            exporter: new OTLPTraceExporter({ url: options.otlpTracesEndpoint.href }),
          }),
        ]
      : [];

  if (spanProcessors.length === 0) {
    return DISABLED;
  }

  const sdk = new NodeSDK({
    resource: resourceFromAttributes({
      [ATTR_SERVICE_NAME]: options.serviceName,
      [ATTR_SERVICE_VERSION]: options.serviceVersion,
      'deployment.environment.name': options.environment,
    }),
    // Explicit resource only: host/process detectors can capture argv and env.
    resourceDetectors: [],
    spanProcessors,
    instrumentations:
      options.autoInstrument === false
        ? []
        : [
            new HttpInstrumentation({ ignoreIncomingRequestHook: isHealthCheck }),
            new PgInstrumentation({ enhancedDatabaseReporting: false }),
          ],
  });
  sdk.start();

  let stopped: Promise<void> | undefined;
  return {
    enabled: true,
    shutdown: () => {
      stopped ??= sdk.shutdown().finally(() => {
        trace.disable();
        context.disable();
        propagation.disable();
      });
      return stopped;
    },
  };
}

/** Health probes are high-volume noise; they are never traced. */
export function isHealthCheck(request: { url?: string | undefined }): boolean {
  return request.url?.startsWith('/health/') ?? false;
}
