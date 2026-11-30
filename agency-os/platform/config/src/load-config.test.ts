import { isAppError } from '@agency-os/kernel';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { loadConfig, readProcessEnvironment } from './load-config.js';
import { port, secretString, secretUrl } from './schemas.js';

const schema = z.object({
  PORT: port,
  API_TOKEN: secretString,
  DATABASE_URL: secretUrl(['postgres:', 'postgresql:']),
});

describe('loadConfig', () => {
  it('returns the parsed, frozen configuration when the environment is valid', () => {
    const result = loadConfig(schema, {
      PORT: '8080',
      API_TOKEN: 'abc',
      DATABASE_URL: 'postgres://app:pw@localhost:5432/agency',
    });

    expect(result.ok).toBe(true);
    const config = result.ok ? result.value : undefined;
    expect(config?.PORT).toBe(8080);
    expect(config?.API_TOKEN.reveal()).toBe('abc');
    expect(config?.DATABASE_URL.reveal().hostname).toBe('localhost');
    expect(Object.isFrozen(config)).toBe(true);
  });

  it('ignores unrelated environment variables', () => {
    const result = loadConfig(schema, {
      PORT: '1',
      API_TOKEN: 'abc',
      DATABASE_URL: 'postgres://h/db',
      HOME: '/root',
    });
    expect(result.ok && Object.keys(result.value).sort()).toEqual([
      'API_TOKEN',
      'DATABASE_URL',
      'PORT',
    ]);
  });

  it('reports every invalid variable by name with a CONFIG_INVALID error', () => {
    const result = loadConfig(schema, { PORT: 'eighty', DATABASE_URL: 'http://h/db' });

    expect(result.ok).toBe(false);
    const error = result.ok ? undefined : result.error;
    expect(isAppError(error)).toBe(true);
    expect(error?.code).toBe('CONFIG_INVALID');
    const paths = (error?.details?.['issues'] as { path: string }[]).map((issue) => issue.path);
    expect(paths.sort()).toEqual(['API_TOKEN', 'DATABASE_URL', 'PORT']);
  });

  it('never includes offending values in the error, so secrets cannot leak into logs', () => {
    // nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_password -- fake secret the test asserts is never echoed
    const leakedPassword = 'hunter2-super-secret';
    const result = loadConfig(schema, {
      PORT: leakedPassword,
      API_TOKEN: '',
      DATABASE_URL: `mysql://root:${leakedPassword}@db/app`,
    });

    const error = result.ok ? undefined : result.error;
    expect(error).toBeDefined();
    expect(JSON.stringify({ message: error?.message, details: error?.details })).not.toContain(
      leakedPassword,
    );
  });

  it('labels root-level failures', () => {
    const result = loadConfig(z.string(), {});
    const error = result.ok ? undefined : result.error;
    const issues = error?.details?.['issues'] as { path: string; message: string }[];
    expect(issues.map((issue) => issue.path)).toEqual(['(root)']);
    expect(issues[0]?.message.length).toBeGreaterThan(0);
  });
});

describe('readProcessEnvironment', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('returns a snapshot that later environment changes do not affect', () => {
    vi.stubEnv('AGENCY_OS_TEST_VAR', 'before');
    const snapshot = readProcessEnvironment();
    vi.stubEnv('AGENCY_OS_TEST_VAR', 'after');
    expect(snapshot['AGENCY_OS_TEST_VAR']).toBe('before');
  });
});
