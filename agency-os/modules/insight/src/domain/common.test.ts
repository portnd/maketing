import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  addDays,
  bangkokDate,
  bangkokMidnight,
  charLength,
  citedUrl,
  cleanLine,
  conflict,
  daysBetween,
  firstNonZero,
  invalid,
  parseDate,
  pickOne,
} from './common.js';

describe('common text and date rules', () => {
  it('cleans a line: NFC, one space, no invisible characters', () => {
    expect(cleanLine('  ชาม​ร้อง \n\t ราคา﻿ ')).toBe('ชามร้อง ราคา');
    expect(cleanLine('é')).toBe('é');
    expect(cleanLine('a\u0007b')).toBe('ab');
  });

  it('counts characters as code points', () => {
    expect(charLength('😀a')).toBe(2);
  });

  it('picks only values on the list', () => {
    expect(pickOne(['b2c', 'b2b'] as const, 'b2b')).toBe('b2b');
    expect(pickOne(['b2c', 'b2b'] as const, 'B2B')).toBeUndefined();
  });

  it('builds typed errors with their field or details', () => {
    expect(invalid('persona', 'name', 'too long')).toMatchObject({
      code: 'VALIDATION_FAILED',
      message: 'Invalid persona: too long',
      details: { field: 'name' },
    });
    expect(conflict('No', { reason: 'x' })).toMatchObject({
      code: 'CONFLICT',
      details: { reason: 'x' },
    });
  });

  it('orders by the first non-zero comparison', () => {
    expect(firstNonZero(0, 0, -2, 5)).toBe(-2);
    expect(firstNonZero(0, 0)).toBe(0);
    expect(firstNonZero()).toBe(0);
  });

  it('reads Bangkok dates and their midnights', () => {
    expect(bangkokDate(new Date('2026-12-02T16:59:59Z'))).toBe('2026-12-02');
    expect(bangkokDate(new Date('2026-12-02T17:00:00Z'))).toBe('2026-12-03');
    expect(bangkokMidnight('2026-12-03').toISOString()).toBe('2026-12-02T17:00:00.000Z');
  });

  it('accepts only real calendar dates', () => {
    expect(parseDate('2028-02-29')).toBe('2028-02-29');
    expect(parseDate('2026-02-29')).toBeUndefined();
    expect(parseDate('2026-1-01')).toBeUndefined();
    expect(parseDate('yesterday')).toBeUndefined();
  });

  it('adds days and measures between dates consistently', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(daysBetween('2026-12-01', '2026-11-29')).toBe(-2);
    fc.assert(
      fc.property(fc.integer({ min: -2000, max: 2000 }), (days) => {
        expect(daysBetween('2026-06-15', addDays('2026-06-15', days))).toBe(days);
      }),
    );
  });

  it('cites only https URLs without credentials, dropping the fragment', () => {
    expect(citedUrl(' https://pantip.com/topic/123#comment ')).toBe('https://pantip.com/topic/123');
    expect(citedUrl('http://example.com')).toBeUndefined();
    expect(citedUrl('https://user:pw@example.com')).toBeUndefined();
    expect(citedUrl('https://a.com/x y')).toBeUndefined();
    expect(citedUrl('not a url')).toBeUndefined();
    expect(citedUrl('')).toBeUndefined();
    expect(citedUrl(`https://a.com/${'x'.repeat(2050)}`)).toBeUndefined();
  });
});
