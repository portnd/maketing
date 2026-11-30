import { trace } from '@opentelemetry/api';
import {
  pino,
  stdTimeFunctions,
  type DestinationStream,
  type Logger,
  type LevelWithSilent,
} from 'pino';
import { currentContext } from './context.js';

export type { Logger } from 'pino';

export const REDACTED = '[REDACTED]';

const SENSITIVE_KEYS = [
  // Credentials and secrets
  'password',
  'secret',
  'token',
  'accessToken',
  'refreshToken',
  'idToken',
  'apiKey',
  'authorization',
  'cookie',
  'clientSecret',
  // Personal data (PDPA) — log pseudonymous ids instead
  'email',
  'phone',
  'phoneNumber',
  'address',
  'fullName',
  'lineUserId',
  'idpSubject',
] as const;

/**
 * Redaction paths applied to every log line: each sensitive key at the top
 * level and one level deep, plus HTTP header locations. Deeper payloads must not
 * be logged raw — log identifiers and use serializers instead.
 */
export const DEFAULT_REDACT_PATHS: readonly string[] = [
  ...SENSITIVE_KEYS.flatMap((key) => [key, `*.${key}`]),
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-api-key"]',
  'res.headers["set-cookie"]',
];

export interface LoggerOptions {
  readonly service: string;
  readonly level: LevelWithSilent;
  readonly environment: string;
  /** Additional redaction paths for a specific service. */
  readonly redactPaths?: readonly string[];
  /** Defaults to stdout; tests inject an in-memory stream. */
  readonly destination?: DestinationStream;
}

/**
 * Fields that tie a log line to its request and its trace. Fields a child logger
 * already binds (e.g. Fastify's per-request `requestId`) are skipped, so a line
 * never carries the same key twice.
 */
function correlationFields(
  _mergeObject: object,
  _level: number,
  logger: Logger,
): Record<string, string> {
  const fields: Record<string, string> = {};
  const context = currentContext();
  if (context) {
    const bound = logger.bindings();
    const add = (key: string, value: string | undefined): void => {
      if (value !== undefined && !(key in bound)) fields[key] = value;
    };
    add('requestId', context.requestId);
    add('tenantId', context.tenantId);
    add('actorId', context.actorId);
  }
  const spanContext = trace.getActiveSpan()?.spanContext();
  if (spanContext) {
    fields['traceId'] = spanContext.traceId;
    fields['spanId'] = spanContext.spanId;
  }
  return fields;
}

export function createLogger(options: LoggerOptions): Logger {
  return pino(
    {
      level: options.level,
      base: { service: options.service, env: options.environment },
      timestamp: stdTimeFunctions.isoTime,
      messageKey: 'message',
      formatters: { level: (label) => ({ level: label }) },
      redact: {
        paths: [...DEFAULT_REDACT_PATHS, ...(options.redactPaths ?? [])],
        censor: REDACTED,
      },
      mixin: correlationFields,
    },
    options.destination,
  );
}
