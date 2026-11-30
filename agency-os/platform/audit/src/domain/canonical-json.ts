export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | readonly JsonValue[] | JsonObject;
export interface JsonObject {
  readonly [key: string]: JsonValue;
}

/**
 * Deterministic JSON: object keys sorted by code point, no insignificant
 * whitespace, non-finite numbers rejected. Two semantically equal values always
 * produce the same bytes, which is what makes the audit hash reproducible.
 */
export function canonicalJson(value: JsonValue): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new TypeError('Non-finite numbers cannot be canonicalised');
    }
    if (Number.isInteger(value) && !Number.isSafeInteger(value)) {
      // Would not survive a round trip through storage unchanged; send it as a string.
      throw new TypeError('Integers beyond ±2^53 cannot be canonicalised');
    }
    return JSON.stringify(Object.is(value, -0) ? 0 : value);
  }
  if (isJsonArray(value)) {
    return `[${value.map(canonicalJson).join(',')}]`;
  }
  const keys = Object.keys(value).sort(compareCodePoints);
  return `{${keys
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key] as JsonValue)}`)
    .join(',')}}`;
}

function compareCodePoints(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** `Array.isArray` does not narrow readonly arrays out of a union; this guard does. */
function isJsonArray(value: JsonValue): value is readonly JsonValue[] {
  return Array.isArray(value);
}
