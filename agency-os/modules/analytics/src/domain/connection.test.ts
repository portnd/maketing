import { describe, expect, it } from 'vitest';
import { isSearchConsoleProperty, isSyncable } from './connection.js';

describe('isSearchConsoleProperty', () => {
  it.each([
    'https://www.example.com/',
    'http://example.com/blog/',
    'https://xn--12c1b2a.com/',
    'sc-domain:example.com',
    'sc-domain:sound-healing.co.th',
  ])('accepts %s', (value) => {
    expect(isSearchConsoleProperty(value)).toBe(true);
  });

  it.each([
    'https://example.com',
    'example.com',
    'sc-domain:',
    'sc-domain:example',
    'sc-domain:Example.com',
    'ftp://example.com/',
    'https://exa mple.com/',
    `https://example.com/${'a'.repeat(500)}/`,
  ])('rejects %j', (value) => {
    expect(isSearchConsoleProperty(value)).toBe(false);
  });
});

describe('isSyncable', () => {
  it.each([
    ['active', true],
    ['paused', false],
    ['needs_attention', false],
    ['revoked', false],
  ] as const)('%s → %s', (status, expected) => {
    expect(isSyncable({ status })).toBe(expected);
  });
});
