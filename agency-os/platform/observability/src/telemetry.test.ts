import { trace } from '@opentelemetry/api';
import { InMemorySpanExporter, SimpleSpanProcessor } from '@opentelemetry/sdk-trace';
import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createLogger } from './logger.js';
import { isHealthCheck, startTelemetry } from './telemetry.js';

const base = { serviceName: 'api', serviceVersion: '1.2.3', environment: 'test' } as const;

describe('startTelemetry', () => {
  it('stays disabled when neither an endpoint nor processors are configured', async () => {
    const telemetry = startTelemetry(base);
    expect(telemetry.enabled).toBe(false);
    await expect(telemetry.shutdown()).resolves.toBeUndefined();
  });

  it('exports spans with the service resource attributes', async () => {
    const exporter = new InMemorySpanExporter();
    const telemetry = startTelemetry({
      ...base,
      autoInstrument: false,
      spanProcessors: [new SimpleSpanProcessor({ exporter })],
    });
    try {
      expect(telemetry.enabled).toBe(true);
      trace.getTracer('test').startActiveSpan('work', (span) => {
        span.end();
      });

      const spans = exporter.getFinishedSpans();
      expect(spans.map((s) => s.name)).toEqual(['work']);
      expect(spans[0]?.resource.attributes).toMatchObject({
        'service.name': 'api',
        'service.version': '1.2.3',
        'deployment.environment.name': 'test',
      });
    } finally {
      await telemetry.shutdown();
    }
  });

  it('correlates log lines with the active trace and span', async () => {
    const exporter = new InMemorySpanExporter();
    const telemetry = startTelemetry({
      ...base,
      autoInstrument: false,
      spanProcessors: [new SimpleSpanProcessor({ exporter })],
    });
    const lines: Record<string, unknown>[] = [];
    const logger = createLogger({
      service: 'api',
      level: 'info',
      environment: 'test',
      destination: new Writable({
        write(chunk: Buffer, _encoding, callback) {
          lines.push(JSON.parse(chunk.toString()) as Record<string, unknown>);
          callback();
        },
      }),
    });
    try {
      trace.getTracer('test').startActiveSpan('request', (span) => {
        logger.info('inside span');
        span.end();
      });
      const span = exporter.getFinishedSpans()[0];
      expect(lines[0]).toMatchObject({
        traceId: span?.spanContext().traceId,
        spanId: span?.spanContext().spanId,
      });
    } finally {
      await telemetry.shutdown();
    }
  });

  it('registers auto-instrumentation and an OTLP exporter without sending anything at start', async () => {
    const telemetry = startTelemetry({
      ...base,
      otlpTracesEndpoint: new URL('http://127.0.0.1:1/v1/traces'),
    });
    expect(telemetry.enabled).toBe(true);
    await expect(telemetry.shutdown()).resolves.toBeUndefined();
  });

  it('makes shutdown idempotent', async () => {
    const telemetry = startTelemetry({
      ...base,
      autoInstrument: false,
      spanProcessors: [new SimpleSpanProcessor({ exporter: new InMemorySpanExporter() })],
    });
    const first = telemetry.shutdown();
    expect(telemetry.shutdown()).toBe(first);
    await first;
  });
});

describe('isHealthCheck', () => {
  it.each([
    ['/health/live', true],
    ['/health/ready', true],
    ['/v1/tenants', false],
    ['/healthy', false],
    [undefined, false],
  ])('%s -> %s', (url, expected) => {
    expect(isHealthCheck({ url })).toBe(expected);
  });
});
