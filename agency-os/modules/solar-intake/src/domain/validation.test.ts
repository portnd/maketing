import { describe, expect, it } from 'vitest';
import { charLength, cleanText, integerIn, oneOf, optionalText } from './validation.js';

describe('validation helpers', () => {
  it('counts code points, not UTF-16 units', () => {
    expect(charLength('😀ก')).toBe(2);
  });

  it('strips control characters but keeps line breaks and tabs', () => {
    expect(cleanText(' a\u0000b\r\nc\td\re\u0085 ')).toBe('ab\nc\td\ne');
  });

  it('turns blank optional text into null', () => {
    expect(optionalText('x', 'f', '   ', 5)).toEqual({ ok: true, value: null });
    expect(optionalText('x', 'f', null, 5)).toEqual({ ok: true, value: null });
  });

  it('bounds integers and closed lists', () => {
    expect(integerIn('x', 'f', 3, 1, 3).ok).toBe(true);
    expect(integerIn('x', 'f', 4, 1, 3).ok).toBe(false);
    expect(oneOf('x', 'f', 'b', ['a', 'b'] as const)).toEqual({ ok: true, value: 'b' });
    expect(oneOf('x', 'f', 'c', ['a', 'b'] as const).ok).toBe(false);
  });
});
