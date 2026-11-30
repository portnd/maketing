import type { SpendRecord } from '@agency-os/agent-runtime';
import type { TenantId } from '@agency-os/kernel';
import { describe, expect, it } from 'vitest';
import { createEvalSpendGuard } from './spend.js';

const TENANT = '00000000-0000-7000-8000-000000000001' as TenantId;
const record = (costMicros: bigint): SpendRecord => ({
  provider: 'anthropic',
  referenceType: 'agent_call',
  model: 'claude-sonnet-5-5',
  tokens: 100,
  costMicros,
  estimated: false,
  occurredAt: new Date('2026-12-01T00:00:00Z'),
  callId: 'c',
});

describe('createEvalSpendGuard', () => {
  it('allows spend below the cap and tallies it', async () => {
    const guard = createEvalSpendGuard(1_000n);
    expect((await guard.assertAllowed(TENANT)).ok).toBe(true);
    await guard.record(TENANT, [record(400n), record(500n)]);
    expect(guard.spentMicros()).toBe(900n);
    expect(guard.records()).toHaveLength(2);
    expect((await guard.assertAllowed(TENANT)).ok).toBe(true);
  });

  it('fails closed once the cap is reached', async () => {
    const guard = createEvalSpendGuard(1_000n);
    await guard.record(TENANT, [record(1_000n)]);
    const result = await guard.assertAllowed(TENANT);
    expect(result.ok ? undefined : result.error).toMatchObject({
      code: 'BUDGET_EXCEEDED',
      details: { capMicros: '1000' },
    });
  });

  it.each([0n, -1n])('rejects a cap of %d', (cap) => {
    expect(() => createEvalSpendGuard(cap)).toThrow(RangeError);
  });
});
