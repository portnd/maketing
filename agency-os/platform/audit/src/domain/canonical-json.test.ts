import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { canonicalJson, type JsonValue } from './canonical-json.js';

/** JSON whose numbers survive storage unchanged (finite, and integers within ±2^53). */
function storable(value: unknown): boolean {
  if (typeof value === 'number') return !Number.isInteger(value) || Number.isSafeInteger(value);
  if (Array.isArray(value)) return value.every(storable);
  if (value !== null && typeof value === 'object') return Object.values(value).every(storable);
  return true;
}

const storableJson = fc.jsonValue({ stringUnit: 'grapheme' }).filter(storable);

describe('canonicalJson', () => {
  it.each<[JsonValue, string]>([
    [null, 'null'],
    [true, 'true'],
    [0, '0'],
    [-0, '0'],
    [1.5, '1.5'],
    ['ไทย "quoted"', '"ไทย \\"quoted\\""'],
    [[3, 'a', null], '[3,"a",null]'],
    [{ b: 1, a: { d: [1, 2], c: 'x' } }, '{"a":{"c":"x","d":[1,2]},"b":1}'],
    [{}, '{}'],
  ])('serialises %j as %s', (input, expected) => {
    expect(canonicalJson(input)).toBe(expected);
  });

  it('sorts keys by code point, not locale', () => {
    expect(canonicalJson({ b: 1, B: 2, a: 3, ก: 4 })).toBe('{"B":2,"a":3,"b":1,"ก":4}');
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])(
    'rejects non-finite number %s, even nested',
    (n) => {
      expect(() => canonicalJson({ nested: [n] })).toThrow(TypeError);
    },
  );

  it('rejects unsafe integers that would lose precision in storage', () => {
    expect(() => canonicalJson({ large: 2 ** 53 })).toThrow(TypeError);
    expect(canonicalJson({ ok: 2 ** 53 - 1 })).toBe('{"ok":9007199254740991}');
  });

  it('is independent of key insertion order', () => {
    fc.assert(
      fc.property(fc.dictionary(fc.string(), storableJson), (record) => {
        const reversed = Object.fromEntries(Object.entries(record).reverse()) as JsonValue;
        expect(canonicalJson(reversed)).toBe(canonicalJson(record as JsonValue));
      }),
    );
  });

  it('round-trips: parsing the output yields an equal value', () => {
    fc.assert(
      fc.property(storableJson, (value) => {
        const output = canonicalJson(value as JsonValue);
        expect(JSON.parse(output)).toEqual(JSON.parse(JSON.stringify(value)));
        expect(output).not.toMatch(/\n/);
      }),
    );
  });
});
