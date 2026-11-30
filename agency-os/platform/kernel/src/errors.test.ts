import { describe, expect, it } from 'vitest';
import { AppError, ERROR_CATALOG, isAppError, type ErrorCode } from './errors.js';

describe('ERROR_CATALOG', () => {
  it('maps every code to a client or server HTTP status', () => {
    for (const definition of Object.values(ERROR_CATALOG)) {
      expect(definition.httpStatus).toBeGreaterThanOrEqual(400);
      expect(definition.httpStatus).toBeLessThan(600);
      expect(definition.title.length).toBeGreaterThan(0);
    }
  });
});

describe('AppError', () => {
  it('exposes code, catalog status and catalog title', () => {
    const error = new AppError('NOT_FOUND', 'tenant 123 missing');
    expect(error.code).toBe('NOT_FOUND');
    expect(error.httpStatus).toBe(404);
    expect(error.title).toBe(ERROR_CATALOG.NOT_FOUND.title);
    expect(error.message).toBe('tenant 123 missing');
    expect(error.name).toBe('AppError');
    expect(error.details).toBeUndefined();
  });

  it('keeps the original cause and structured details', () => {
    const cause = new Error('socket hang up');
    const error = new AppError('DEPENDENCY_UNAVAILABLE', 'db down', {
      cause,
      details: { dependency: 'postgres' },
    });
    expect(error.cause).toBe(cause);
    expect(error.details).toEqual({ dependency: 'postgres' });
  });

  it('does not set a cause when none is given', () => {
    expect(new AppError('INTERNAL', 'x')).not.toHaveProperty('cause');
  });

  it.each(Object.keys(ERROR_CATALOG) as ErrorCode[])('resolves the status for %s', (code) => {
    expect(new AppError(code, 'm').httpStatus).toBe(ERROR_CATALOG[code].httpStatus);
  });
});

describe('isAppError', () => {
  it('recognises AppError instances', () => {
    expect(isAppError(new AppError('CONFLICT', 'dup'))).toBe(true);
  });

  it.each([new Error('plain'), 'string', null, undefined, { code: 'CONFLICT' }])(
    'rejects %p',
    (value) => {
      expect(isAppError(value)).toBe(false);
    },
  );
});
