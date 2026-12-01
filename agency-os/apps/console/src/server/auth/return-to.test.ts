import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { safeReturnTo } from './return-to';

describe('safeReturnTo', () => {
  it.each([
    ['/t/abc', '/t/abc'],
    ['/t/abc/brands?tab=1#top', '/t/abc/brands?tab=1#top'],
    ['/', '/'],
    ['/t/../t/x', '/t/x'],
  ])('keeps the same-origin path %s', (input, expected) => {
    expect(safeReturnTo(input)).toBe(expected);
  });

  it.each([
    ['missing', undefined],
    ['null', null],
    ['empty', ''],
    ['protocol-relative', '//evil.example/x'],
    ['backslash trick', '/\\evil.example'],
    ['absolute URL', 'https://evil.example/'],
    ['javascript URL', 'javascript:alert(1)'],
    ['relative path', 't/abc'],
    ['control character', '/t/\u0000abc'],
    ['tab', '/\t/evil.example'],
    ['embedded backslash', '/t\\..\\x'],
    ['an auth route (no login loops)', '/auth/login'],
    ['too long', `/${'a'.repeat(2048)}`],
  ])('falls back to home for %s', (_case, input) => {
    expect(safeReturnTo(input)).toBe('/');
  });

  it('never returns anything that leaves the origin, for any input', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 300 }), (input) => {
        const result = safeReturnTo(input);
        expect(result.startsWith('/')).toBe(true);
        expect(result.startsWith('//')).toBe(false);
        expect(new URL(result, 'https://console.example').origin).toBe('https://console.example');
      }),
      { numRuns: 2000 },
    );
  });
});
