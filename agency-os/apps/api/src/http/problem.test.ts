import { AppError } from '@agency-os/kernel';
import { describe, expect, it } from 'vitest';
import { mapError } from './problem.js';

describe('mapError', () => {
  it('maps an AppError to its catalog status and title, never its internal message', () => {
    const { problem, logAsError } = mapError(
      new AppError('FORBIDDEN', 'role x lacks y on tenant z'),
      'req-1',
    );
    expect(problem).toEqual({
      type: 'urn:agency-os:problem:forbidden',
      title: 'You do not have access to this resource.',
      status: 403,
      code: 'FORBIDDEN',
      requestId: 'req-1',
    });
    expect(JSON.stringify(problem)).not.toContain('tenant z');
    expect(logAsError).toBe(false);
  });

  it('logs server-side AppErrors as errors', () => {
    expect(mapError(new AppError('DEPENDENCY_UNAVAILABLE', 'x'), 'r').logAsError).toBe(true);
  });

  it.each([
    [400, 'VALIDATION_FAILED'],
    [401, 'UNAUTHENTICATED'],
    [403, 'FORBIDDEN'],
    [404, 'NOT_FOUND'],
    [409, 'CONFLICT'],
    [413, 'VALIDATION_FAILED'],
    [415, 'VALIDATION_FAILED'],
    [429, 'RATE_LIMITED'],
  ])('keeps framework client error %i as code %s', (statusCode, code) => {
    const error = Object.assign(new Error('Body is too large: 2000000 bytes'), { statusCode });
    const { problem, logAsError } = mapError(error, 'r');
    expect(problem).toMatchObject({ status: statusCode, code });
    expect(JSON.stringify(problem)).not.toContain('2000000');
    expect(logAsError).toBe(false);
  });

  it.each([
    new Error('boom'),
    'a string',
    null,
    Object.assign(new Error('x'), { statusCode: 502 }),
  ])('maps anything else to a logged, generic 500 (%#)', (error) => {
    const { problem, logAsError } = mapError(error, 'r');
    expect(problem).toMatchObject({ status: 500, code: 'INTERNAL' });
    expect(logAsError).toBe(true);
  });
});
