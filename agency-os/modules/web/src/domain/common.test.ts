import { describe, expect, it } from 'vitest';
import {
  addDays,
  bangkokDate,
  boundedLine,
  charLength,
  cleanLine,
  daysBetween,
  firstNonZero,
  httpsUrl,
  isOnHost,
  parseDate,
  phraseKey,
  siteHost,
  uuidList,
} from './common.js';

describe('common helpers', () => {
  it('cleans a line: NFC, invisible characters, whitespace runs', () => {
    expect(cleanLine(' a​ b\t\nc ')).toBe('a b c');
    expect(boundedLine('  ', 5)).toBeUndefined();
    expect(boundedLine('abcdef', 5)).toBeUndefined();
    expect(boundedLine(' abc ', 5)).toBe('abc');
    expect(phraseKey(' Sound  BATH ')).toBe('sound bath');
    expect(charLength('ซาวด์')).toBe(5);
  });

  it('keeps UUIDs canonical and once, and refuses anything else', () => {
    const id = '0190a000-0000-7000-8000-000000000001';
    expect(uuidList([id.toUpperCase(), ` ${id} `])).toEqual([id]);
    expect(uuidList(['x'])).toBeUndefined();
  });

  it('compares with tie-breakers', () => {
    expect(firstNonZero(0, 0, -2, 3)).toBe(-2);
    expect(firstNonZero(0, 0)).toBe(0);
  });

  it('handles Bangkok dates', () => {
    expect(bangkokDate(new Date('2026-12-02T17:30:00Z'))).toBe('2026-12-03');
    expect(parseDate('2026-02-29')).toBeUndefined();
    expect(parseDate('3 December')).toBeUndefined();
    expect(parseDate('2028-02-29')).toBe('2028-02-29');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(daysBetween('2026-12-03', '2026-12-01')).toBe(-2);
  });

  it('takes only https URLs without credentials and drops the fragment', () => {
    expect(httpsUrl(' https://a.example/x#y ')).toBe('https://a.example/x');
    expect(httpsUrl('')).toBeUndefined();
    expect(httpsUrl('https://a.example/ b')).toBeUndefined();
    expect(httpsUrl('not a url')).toBeUndefined();
    expect(httpsUrl('http://a.example/')).toBeUndefined();
    expect(httpsUrl('https://user:pw@a.example/')).toBeUndefined();
    expect(httpsUrl(`https://a.example/${'x'.repeat(2050)}`)).toBeUndefined();
  });

  it('compares sites by host, ignoring www and allowing subdomains', () => {
    expect(siteHost('https://WWW.Brand.example/a')).toBe('brand.example');
    expect(isOnHost('https://blog.brand.example/', 'brand.example')).toBe(true);
    expect(isOnHost('https://notbrand.example/', 'brand.example')).toBe(false);
  });
});
