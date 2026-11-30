import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import { Secret } from './secret.js';

describe('Secret', () => {
  const secret = new Secret('s3cr3t-value');

  it('reveals the wrapped value on explicit request', () => {
    expect(secret.reveal()).toBe('s3cr3t-value');
  });

  it('redacts string conversion and interpolation', () => {
    expect(String(secret)).toBe('[REDACTED]');
    expect(`token=${secret.toString()}`).toBe('token=[REDACTED]');
  });

  it('redacts JSON serialisation, including when nested', () => {
    expect(JSON.stringify({ db: { password: secret } })).toBe('{"db":{"password":"[REDACTED]"}}');
  });

  it('redacts util.inspect output used by console and loggers', () => {
    expect(inspect({ secret })).toBe('{ secret: [REDACTED] }');
  });

  it('wraps non-string values', () => {
    const url = new Secret(new URL('postgres://user:pw@db:5432/app'));
    expect(url.reveal().password).toBe('pw');
    expect(JSON.stringify(url)).toBe('"[REDACTED]"');
  });
});
