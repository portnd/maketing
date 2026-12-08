import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  REFERENCE_RANDOM_BYTES,
  formatReferenceCode,
  normaliseReferenceCode,
  parseReferencePrefix,
} from './reference.js';

describe('formatReferenceCode', () => {
  it('maps each byte to one character of the Crockford alphabet', () => {
    expect(formatReferenceCode('JE', Uint8Array.from([0, 9, 10, 31, 32]))).toBe('JE-09AZ0');
  });

  it('always yields a code that reads back unchanged', () => {
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 5, maxLength: 5 }), (bytes) => {
        const code = formatReferenceCode('JES', bytes);
        expect(normaliseReferenceCode(code)).toBe(code);
      }),
    );
  });

  it('treats a bad prefix or byte count as a bug', () => {
    expect(() => formatReferenceCode('je', new Uint8Array(REFERENCE_RANDOM_BYTES))).toThrow();
    expect(() => formatReferenceCode('JE', new Uint8Array(4))).toThrow();
  });
});

describe('normaliseReferenceCode', () => {
  it('forgives case, spaces and look-alike letters in the suffix', () => {
    expect(normaliseReferenceCode(' je-7k3qo ')).toBe('JE-7K3Q0');
    expect(normaliseReferenceCode('JE-I1L00')).toBe('JE-11100');
  });

  it.each(['JE7K3Q0', 'JE-7K3Q', 'JE-7K3Q0-1', 'J-7K3Q0', 'JE-7K3QU', ''])(
    'rejects %s',
    (value) => {
      expect(normaliseReferenceCode(value)).toBeNull();
    },
  );
});

describe('parseReferencePrefix', () => {
  it('accepts two to four capital letters', () => {
    expect(parseReferencePrefix('JE')).toEqual({ ok: true, value: 'JE' });
    expect(parseReferencePrefix('JESO').ok).toBe(true);
  });

  it.each(['J', 'JESOL', 'je', 'J1'])('refuses %s', (value) => {
    expect(parseReferencePrefix(value).ok).toBe(false);
  });
});
