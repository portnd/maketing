import type { AppError, Result } from '@agency-os/kernel';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  bangkokDate,
  charLength,
  cleanLine,
  cleanText,
  conflict,
  httpsUrl,
  invalid,
  isCalendarDate,
  labelList,
  MAX_URL_LENGTH,
  oneOf,
  optionalHttpsUrl,
  optionalLine,
  pastDate,
  requiredText,
} from './validation.js';

/** The refusal message of a result, or undefined when it succeeded. */
const messageOf = (result: Result<unknown, AppError>): string | undefined =>
  result.ok ? undefined : result.error.message;

const NOW = new Date('2026-12-04T03:00:00.000Z');

describe('errors', () => {
  it('builds a validation error naming the entity and the field', () => {
    const error = invalid('location', 'name', 'name is required');
    expect(error.code).toBe('VALIDATION_FAILED');
    expect(error.message).toBe('Invalid location: name is required');
    expect(error.details).toEqual({ field: 'name' });
  });

  it('builds a conflict with its details', () => {
    const error = conflict('Already done', { reason: 'done' });
    expect(error.code).toBe('CONFLICT');
    expect(error.message).toBe('Already done');
    expect(error.details).toEqual({ reason: 'done' });
  });
});

describe('charLength', () => {
  it('counts code points, not UTF-16 units', () => {
    expect(charLength('ab')).toBe(2);
    expect(charLength('😀')).toBe(1);
    expect(charLength('')).toBe(0);
  });
});

describe('cleanText', () => {
  it('normalises line ends, keeps line breaks and tabs, drops control characters and trims', () => {
    expect(cleanText('  a\r\nb\rc\td\u0000e\u007ff\u009fg  ')).toBe('a\nb\nc\tdefg');
  });

  it('keeps characters just outside the control ranges', () => {
    expect(cleanText('x y ~')).toBe('x y ~');
    expect(cleanText(' ')).toBe('');
  });

  it('never leaves a control character but line breaks and tabs', () => {
    fc.assert(
      fc.property(fc.string(), (value) => {
        for (const char of cleanText(value)) {
          const code = char.codePointAt(0) ?? 0;
          const control = code < 0x20 || (code >= 0x7f && code < 0xa0);
          expect(!control || char === '\n' || char === '\t').toBe(true);
        }
      }),
    );
  });
});

describe('cleanLine', () => {
  it('turns every run of whitespace into one space', () => {
    expect(cleanLine(' a \n\n b\t c ')).toBe('a b c');
  });
});

describe('requiredText', () => {
  it('accepts cleaned text within the limit', () => {
    expect(requiredText('e', 'f', '  a  b ', 3)).toEqual({ ok: true, value: 'a b' });
    expect(requiredText('e', 'f', 'a\n b', 10, { multiline: true })).toEqual({
      ok: true,
      value: 'a\n b',
    });
  });

  it('refuses blank and over-long text', () => {
    for (const value of ['   ', 'abcd']) {
      const result = requiredText('entity', 'title', value, 3);
      expect(result).toMatchObject({ ok: false, error: { details: { field: 'title' } } });
      expect(messageOf(result)).toBe('Invalid entity: title must be 1–3 characters');
    }
  });
});

describe('optionalLine', () => {
  it('reads blank or absent as null and keeps a cleaned line', () => {
    expect(optionalLine('e', 'f', undefined, 5)).toEqual({ ok: true, value: null });
    expect(optionalLine('e', 'f', null, 5)).toEqual({ ok: true, value: null });
    expect(optionalLine('e', 'f', '  ', 5)).toEqual({ ok: true, value: null });
    expect(optionalLine('e', 'f', ' a\nb ', 5)).toEqual({ ok: true, value: 'a b' });
    expect(optionalLine('e', 'f', 'abcde', 5)).toEqual({ ok: true, value: 'abcde' });
  });

  it('refuses text over the limit', () => {
    const result = optionalLine('e', 'address', 'abcdef', 5);
    expect(result).toMatchObject({ ok: false, error: { details: { field: 'address' } } });
    expect(messageOf(result)).toBe('Invalid e: address must be at most 5 characters');
  });
});

describe('httpsUrl', () => {
  it('returns https links in canonical form', () => {
    expect(httpsUrl(' https://example.com ')).toBe('https://example.com/');
    expect(httpsUrl('https://g.page/r/abc/review')).toBe('https://g.page/r/abc/review');
  });

  it.each(['', '   ', 'http://example.com', 'https://exa mple.com', 'not a url', 'ftp://x.y'])(
    'refuses %j',
    (value) => {
      expect(httpsUrl(value)).toBeUndefined();
    },
  );

  it('refuses links longer than the limit and accepts one at it', () => {
    const base = 'https://example.com/';
    expect(httpsUrl(base + 'a'.repeat(MAX_URL_LENGTH - base.length))).toBeDefined();
    expect(httpsUrl(base + 'a'.repeat(MAX_URL_LENGTH - base.length + 1))).toBeUndefined();
  });
});

describe('optionalHttpsUrl', () => {
  it('reads blank or absent as null', () => {
    expect(optionalHttpsUrl('e', 'f', undefined)).toEqual({ ok: true, value: null });
    expect(optionalHttpsUrl('e', 'f', null)).toEqual({ ok: true, value: null });
    expect(optionalHttpsUrl('e', 'f', '  ')).toEqual({ ok: true, value: null });
  });

  it('keeps an https link and refuses anything else', () => {
    expect(optionalHttpsUrl('e', 'f', 'https://a.co')).toEqual({
      ok: true,
      value: 'https://a.co/',
    });
    const result = optionalHttpsUrl('e', 'mapsUrl', 'http://a.co');
    expect(result).toMatchObject({ ok: false, error: { details: { field: 'mapsUrl' } } });
    expect(messageOf(result)).toBe('Invalid e: mapsUrl must be an https link');
  });
});

describe('oneOf', () => {
  it('accepts only listed strings', () => {
    expect(oneOf(['a', 'b'], 'a')).toBe(true);
    expect(oneOf(['a', 'b'], 'c')).toBe(false);
    expect(oneOf(['a', 'b'], 1)).toBe(false);
  });
});

describe('labelList', () => {
  const limits = { maxItems: 2, maxChars: 4 };

  it('cleans labels and drops duplicates ignoring case', () => {
    expect(labelList('e', 'tags', [' Ab ', 'ab', 'cd'], limits)).toEqual({
      ok: true,
      value: ['Ab', 'cd'],
    });
  });

  it('refuses blank or long labels and too many', () => {
    for (const values of [[''], ['abcde']]) {
      const result = labelList('e', 'tags', values, limits);
      expect(result).toMatchObject({ ok: false, error: { details: { field: 'tags' } } });
      expect(messageOf(result)).toBe('Invalid e: each tags entry must be 1–4 characters');
    }
    const many = labelList('e', 'tags', ['a', 'b', 'c'], limits);
    expect(many).toMatchObject({ ok: false });
    expect(messageOf(many)).toBe('Invalid e: at most 2 tags entries');
    expect(labelList('e', 'tags', ['a', 'b'], limits)).toMatchObject({ ok: true });
    expect(labelList('e', 'tags', ['abcd'], limits)).toMatchObject({ ok: true });
  });
});

describe('isCalendarDate', () => {
  it.each([
    ['2026-02-28', true],
    ['2028-02-29', true],
    ['2026-02-29', false],
    ['2026-13-01', false],
    ['2026-04-31', false],
    ['2026-1-01', false],
    ['x2026-01-01', false],
  ])('%s → %s', (value, expected) => {
    expect(isCalendarDate(value)).toBe(expected);
  });
});

describe('bangkokDate', () => {
  it('uses the Bangkok calendar day (UTC+7)', () => {
    expect(bangkokDate(new Date('2026-12-03T16:59:59Z'))).toBe('2026-12-03');
    expect(bangkokDate(new Date('2026-12-03T17:00:00Z'))).toBe('2026-12-04');
  });
});

describe('pastDate', () => {
  it('accepts today and dates back to the limit', () => {
    expect(pastDate('e', 'd', '2026-12-04', NOW, 10)).toEqual({ ok: true, value: '2026-12-04' });
    expect(pastDate('e', 'd', '2026-11-24', NOW, 10)).toEqual({ ok: true, value: '2026-11-24' });
  });

  it('refuses malformed, future and too-old dates with the reason', () => {
    const cases: [string, string][] = [
      ['2026-11-31', 'Invalid e: d must be YYYY-MM-DD'],
      ['2026-12-05', 'Invalid e: d cannot be in the future'],
      ['2026-11-23', 'Invalid e: d is more than 10 days ago'],
    ];
    for (const [value, message] of cases) {
      const result = pastDate('e', 'd', value, NOW, 10);
      expect(result).toMatchObject({ ok: false, error: { details: { field: 'd' } } });
      expect(messageOf(result)).toBe(message);
    }
  });
});
