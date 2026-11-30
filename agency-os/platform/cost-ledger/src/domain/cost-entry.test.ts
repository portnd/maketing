import type { TenantId } from '@agency-os/kernel';
import { describe, expect, it } from 'vitest';
import { validateCostEntry, type CostEntryInput } from './cost-entry.js';

const valid: CostEntryInput = {
  tenantId: '00000000-0000-7000-8000-000000000001' as TenantId,
  occurredAt: new Date('2026-12-01T00:00:00.000Z'),
  category: 'llm',
  provider: 'anthropic',
  model: 'claude-sonnet-5-5',
  quantity: 12_345,
  unit: 'input_tokens',
  amountMicros: 37_035n,
  currency: 'USD',
  reference: { type: 'agent_run', id: 'run-1' },
};

const fieldOf = (input: CostEntryInput) => {
  const result = validateCostEntry(input);
  return result.ok ? undefined : result.error.details?.['field'];
};

describe('validateCostEntry', () => {
  it('accepts a well-formed entry, with or without optional fields', () => {
    expect(validateCostEntry(valid).ok).toBe(true);
    const { model: _model, reference: _reference, ...minimal } = valid;
    expect(validateCostEntry(minimal).ok).toBe(true);
  });

  it.each([0, 1.5, 0.000001, 123_456.123456])('accepts quantity %s', (quantity) => {
    expect(validateCostEntry({ ...valid, quantity }).ok).toBe(true);
  });

  it.each<[string, Partial<CostEntryInput>]>([
    ['occurredAt', { occurredAt: new Date(Number.NaN) }],
    ['category', { category: 'coffee' as 'llm' }],
    ['provider', { provider: '' }],
    ['model', { model: '' }],
    ['quantity', { quantity: -1 }],
    ['quantity', { quantity: Number.NaN }],
    ['quantity', { quantity: 1e15 }],
    ['quantity', { quantity: 0.0000001 }],
    ['unit', { unit: '' }],
    ['amountMicros', { amountMicros: -1n }],
    ['amountMicros', { amountMicros: 2n ** 63n }],
    ['currency', { currency: 'usd' }],
    ['currency', { currency: 'BAHT' }],
    ['reference', { reference: { type: '', id: 'x' } }],
    ['reference', { reference: { type: 'x', id: 'y'.repeat(201) } }],
  ])('rejects an invalid %s', (field, change) => {
    expect(fieldOf({ ...valid, ...change })).toBe(field);
  });
});
