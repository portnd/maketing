import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  B2B_CONVERSIONS,
  B2C_CONVERSIONS,
  CONVERSION_LABELS,
  conversionLabel,
} from './conversions';

/** Every string enum in the API contract that lists the widened conversions. */
function conversionEnums(): string[][] {
  const contract: unknown = JSON.parse(
    readFileSync(new URL('../../../api/openapi.json', import.meta.url), 'utf8'),
  );
  const found: string[][] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const child of node) walk(child);
      return;
    }
    if (typeof node !== 'object' || node === null) return;
    const value = (node as { enum?: unknown }).enum;
    if (Array.isArray(value) && value.includes('b2b_quote') && value.includes('quote_request'))
      found.push(value as string[]);
    for (const child of Object.values(node)) walk(child);
  };
  walk(contract);
  return found;
}

describe('conversions', () => {
  it('match the lead conversions of the API contract (ADR 0049)', () => {
    const lead = [...new Set([...B2C_CONVERSIONS, ...B2B_CONVERSIONS])].sort();
    const enums = conversionEnums();
    expect(enums.length).toBeGreaterThan(0);
    for (const values of enums) {
      expect(values.filter((value) => value !== 'awareness').sort()).toEqual(lead);
    }
  });

  it('keep the per-audience lists the personas CHECK enforces', () => {
    expect(B2C_CONVERSIONS).toEqual([
      'line_add',
      'booking_request',
      'quote_request',
      'phone_call',
      'form_lead',
      'purchase',
    ]);
    expect(B2B_CONVERSIONS).toEqual(['b2b_quote', 'line_add', 'phone_call', 'form_lead']);
  });

  it('labels every conversion in Thai and falls back to the value', () => {
    for (const value of [...B2C_CONVERSIONS, ...B2B_CONVERSIONS, 'awareness']) {
      expect(CONVERSION_LABELS[value]).toMatch(/[฀-๿]/);
    }
    expect(conversionLabel('quote_request')).toBe('ขอใบเสนอราคา');
    expect(conversionLabel('carrier_pigeon')).toBe('carrier_pigeon');
  });
});
