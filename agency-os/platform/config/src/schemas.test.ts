import { describe, expect, it } from 'vitest';
import {
  booleanFlag,
  logLevel,
  nodeEnvironment,
  port,
  positiveInteger,
  secretString,
  secretUrl,
  url,
} from './schemas.js';
import { Secret } from './secret.js';

describe('port', () => {
  it.each([
    ['1', 1],
    ['8080', 8080],
    ['65535', 65_535],
  ])('accepts %s', (input, expected) => {
    expect(port.parse(input)).toBe(expected);
  });

  it.each(['0', '65536', '-1', '80.5', 'http', '', ' 80', '123456'])('rejects %j', (input) => {
    expect(port.safeParse(input).success).toBe(false);
  });
});

describe('positiveInteger', () => {
  it('parses decimal strings', () => {
    expect(positiveInteger.parse('30000')).toBe(30_000);
  });

  it.each(['0', '-5', '1e3', '1.5', 'abc', '', '9007199254740993'])('rejects %j', (input) => {
    expect(positiveInteger.safeParse(input).success).toBe(false);
  });
});

describe('booleanFlag', () => {
  it('maps the two literals', () => {
    expect(booleanFlag.parse('true')).toBe(true);
    expect(booleanFlag.parse('false')).toBe(false);
  });

  it.each(['TRUE', '1', 'yes', '', 'on'])('rejects ambiguous value %j', (input) => {
    expect(booleanFlag.safeParse(input).success).toBe(false);
  });
});

describe('nodeEnvironment / logLevel', () => {
  it('accept known values only', () => {
    expect(nodeEnvironment.parse('production')).toBe('production');
    expect(nodeEnvironment.safeParse('prod').success).toBe(false);
    expect(logLevel.parse('info')).toBe('info');
    expect(logLevel.safeParse('verbose').success).toBe(false);
  });
});

describe('url', () => {
  const httpsOnly = url(['https:']);

  it('returns a URL object for an allowed protocol', () => {
    const parsed = httpsOnly.parse('https://idp.example.com/.well-known/jwks.json');
    expect(parsed).toBeInstanceOf(URL);
    expect(parsed.host).toBe('idp.example.com');
  });

  it.each(['http://idp.example.com', 'javascript:alert(1)', 'file:///etc/passwd', 'not a url'])(
    'rejects %j',
    (input) => {
      expect(httpsOnly.safeParse(input).success).toBe(false);
    },
  );

  it('names the allowed protocols when rejecting one', () => {
    const result = httpsOnly.safeParse('http://idp.example.com');
    expect(result.error?.issues[0]?.message).toBe('protocol must be one of https:');
  });

  it('matches the protocol exactly, not as a pattern', () => {
    expect(url(['http:']).safeParse('https://idp.example.com').success).toBe(false);
  });

  it('supports several protocols', () => {
    const local = url(['http:', 'https:']);
    expect(local.parse('http://localhost:4318').port).toBe('4318');
  });
});

describe('secretString / secretUrl', () => {
  it('wraps the value in a Secret', () => {
    const parsed = secretString.parse('token');
    expect(parsed).toBeInstanceOf(Secret);
    expect(parsed.reveal()).toBe('token');
  });

  it('rejects an empty secret', () => {
    expect(secretString.safeParse('').success).toBe(false);
  });

  it('wraps a validated URL', () => {
    const parsed = secretUrl(['postgres:']).parse('postgres://u:p@h:5432/d');
    expect(parsed.reveal().username).toBe('u');
    expect(String(parsed)).toBe('[REDACTED]');
  });

  it('rejects a disallowed protocol', () => {
    expect(secretUrl(['postgres:']).safeParse('mysql://u:p@h/d').success).toBe(false);
  });
});
