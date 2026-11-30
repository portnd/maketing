import { parseId } from '@agency-os/kernel';
import { describe, expect, it } from 'vitest';
import { SequentialIdGenerator } from './sequential-id-generator.js';

describe('SequentialIdGenerator', () => {
  it('produces predictable, valid version-7 UUIDs', () => {
    const ids = new SequentialIdGenerator();
    const first = ids.next<'TenantId'>();
    const second = ids.next<'TenantId'>();
    expect(first).toBe('00000000-0000-7000-8000-000000000001');
    expect(second).toBe('00000000-0000-7000-8000-000000000002');
    expect(parseId('TenantId', first).ok).toBe(true);
  });

  it('produces lexicographically sortable ids', () => {
    const ids = new SequentialIdGenerator(250);
    const generated = Array.from({ length: 20 }, () => ids.next<'UserId'>());
    expect([...generated].sort((a, b) => a.localeCompare(b))).toEqual(generated);
  });

  it.each([0, -1, 1.5, 2 ** 48])('rejects start value %s', (start) => {
    expect(() => new SequentialIdGenerator(start)).toThrow(RangeError);
  });

  it('fails loudly instead of overflowing', () => {
    const ids = new SequentialIdGenerator(2 ** 48 - 1);
    expect(ids.next<'X'>()).toBe('00000000-0000-7000-8000-ffffffffffff');
    expect(() => ids.next<'X'>()).toThrow('exhausted');
  });
});
