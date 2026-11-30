import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { runWithContext } from './context.js';
import { createLogger, DEFAULT_REDACT_PATHS, REDACTED } from './logger.js';

function memoryLogger(extra: { redactPaths?: readonly string[] } = {}) {
  const lines: Record<string, unknown>[] = [];
  const destination = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      lines.push(JSON.parse(chunk.toString()) as Record<string, unknown>);
      callback();
    },
  });
  const logger = createLogger({
    service: 'test-service',
    level: 'info',
    environment: 'test',
    destination,
    ...extra,
  });
  return { logger, lines };
}

describe('createLogger', () => {
  it('writes structured JSON with service, env, level label and ISO timestamp', () => {
    const { logger, lines } = memoryLogger();
    logger.info({ bookingId: 'b-1' }, 'booking created');

    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      level: 'info',
      service: 'test-service',
      env: 'test',
      message: 'booking created',
      bookingId: 'b-1',
    });
    expect(lines[0]?.['time']).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });

  it('honours the configured level', () => {
    const { logger, lines } = memoryLogger();
    logger.debug('hidden');
    expect(lines).toHaveLength(0);
  });

  it('redacts secrets and personal data at the top level and one level deep', () => {
    const { logger, lines } = memoryLogger();
    logger.info(
      {
        password: 'p',
        token: 't',
        email: 'somchai@example.co.th',
        customer: { phone: '0812345678', address: '99 Sukhumvit', lineUserId: 'U123', id: 'c-1' },
        connection: { accessToken: 'ya29', refreshToken: 'r', clientSecret: 's' },
      },
      'sensitive',
    );

    const line = lines[0] ?? {};
    expect(line['password']).toBe(REDACTED);
    expect(line['token']).toBe(REDACTED);
    expect(line['email']).toBe(REDACTED);
    expect(line['customer']).toEqual({
      phone: REDACTED,
      address: REDACTED,
      lineUserId: REDACTED,
      id: 'c-1',
    });
    expect(line['connection']).toEqual({
      accessToken: REDACTED,
      refreshToken: REDACTED,
      clientSecret: REDACTED,
    });
    expect(JSON.stringify(line)).not.toMatch(/somchai|0812345678|Sukhumvit|ya29/);
  });

  it('redacts credentials in HTTP request and response headers', () => {
    const { logger, lines } = memoryLogger();
    logger.info(
      {
        req: { headers: { authorization: 'Bearer abc', cookie: 'sid=1', 'x-api-key': 'k' } },
        res: { headers: { 'set-cookie': 'sid=2' } },
      },
      'http',
    );
    expect(lines[0]?.['req']).toEqual({
      headers: { authorization: REDACTED, cookie: REDACTED, 'x-api-key': REDACTED },
    });
    expect(lines[0]?.['res']).toEqual({ headers: { 'set-cookie': REDACTED } });
  });

  it('applies service-specific redaction paths in addition to the defaults', () => {
    const { logger, lines } = memoryLogger({ redactPaths: ['booking.notes'] });
    logger.info({ booking: { notes: 'private', id: 'b' }, password: 'x' }, 'custom');
    expect(lines[0]?.['booking']).toEqual({ notes: REDACTED, id: 'b' });
    expect(lines[0]?.['password']).toBe(REDACTED);
  });

  it('adds request correlation fields from the active context', () => {
    const { logger, lines } = memoryLogger();
    runWithContext({ requestId: 'req-9', tenantId: 'tenant-1', actorId: 'user-7' }, () => {
      logger.info('inside');
    });
    logger.info('outside');

    expect(lines[0]).toMatchObject({ requestId: 'req-9', tenantId: 'tenant-1', actorId: 'user-7' });
    expect(lines[1]).not.toHaveProperty('requestId');
  });

  it('omits optional context fields that are not set', () => {
    const { logger, lines } = memoryLogger();
    runWithContext({ requestId: 'req-1' }, () => {
      logger.info('minimal');
    });
    expect(lines[0]).toHaveProperty('requestId', 'req-1');
    expect(lines[0]).not.toHaveProperty('tenantId');
    expect(lines[0]).not.toHaveProperty('actorId');
  });

  it('never duplicates a key that a child logger already binds', () => {
    const lines: string[] = [];
    const logger = createLogger({
      service: 'test-service',
      level: 'info',
      environment: 'test',
      destination: new Writable({
        write(chunk: Buffer, _encoding, callback) {
          lines.push(chunk.toString());
          callback();
        },
      }),
    });
    runWithContext({ requestId: 'req-1', tenantId: 't-1' }, () => {
      logger.child({ requestId: 'req-1' }).info('bound by child');
    });
    expect(lines[0]?.match(/"requestId"/g)).toHaveLength(1);
    expect(lines[0]).toContain('"tenantId":"t-1"');
  });

  it('exposes the default redaction list for review', () => {
    expect(DEFAULT_REDACT_PATHS).toContain('*.password');
    expect(DEFAULT_REDACT_PATHS).toContain('req.headers.authorization');
  });
});
