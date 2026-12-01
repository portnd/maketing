import { createDatabase, type Database } from '@agency-os/db';
import { uuidV7Generator, type TenantId } from '@agency-os/kernel';
import { ManualClock, withClient } from '@agency-os/testing';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createLedgerSpendGuard } from '../src/infrastructure/ledger-spend-guard.js';

const { adminUrl, appUrl } = inject('postgres');

async function newTenant(capMicros?: bigint): Promise<TenantId> {
  const id = uuidV7Generator.next<'TenantId'>();
  const slug = `spend-${randomBytes(5).toString('hex')}`;
  await withClient(adminUrl, async (client) => {
    await client.query('INSERT INTO core.tenants (id, slug, name) VALUES ($1, $2, $3)', [
      id,
      slug,
      slug,
    ]);
    if (capMicros !== undefined) {
      await client.query(
        "INSERT INTO core.tenant_budgets (tenant_id, monthly_cap_micros, currency) VALUES ($1, $2, 'USD')",
        [id, capMicros.toString()],
      );
    }
  });
  return id;
}

describe('createLedgerSpendGuard (PostgreSQL)', () => {
  let db: Database;
  const clock = new ManualClock('2026-12-15T05:00:00.000Z');

  beforeAll(() => {
    db = createDatabase({
      connectionString: appUrl,
      applicationName: 'spend-guard-tests',
      maxConnections: 4,
      connectionTimeoutMs: 5_000,
      idleTimeoutMs: 1_000,
      statementTimeoutMs: 10_000,
      lockTimeoutMs: 2_000,
      idleInTransactionTimeoutMs: 10_000,
      tls: 'disabled',
    });
  });

  afterAll(async () => {
    await db.destroy();
  });

  const guard = () => createLedgerSpendGuard(db, uuidV7Generator, clock);

  it('blocks a tenant that has no budget', async () => {
    const result = await guard().assertAllowed(await newTenant());
    expect(result.ok ? undefined : result.error.code).toBe('BUDGET_EXCEEDED');
  });

  it('allows spend within budget, records it, and blocks once the cap is reached', async () => {
    const tenantId = await newTenant(10_000n);
    expect((await guard().assertAllowed(tenantId)).ok).toBe(true);

    await guard().record(tenantId, [
      {
        provider: 'anthropic',
        referenceType: 'agent_call',
        model: 'claude-sonnet-5-5',
        tokens: 1_500,
        costMicros: 7_000n,
        estimated: false,
        occurredAt: clock.now(),
        callId: 'call-1',
      },
      {
        provider: 'anthropic',
        referenceType: 'agent_call',
        model: 'claude-opus-4-8',
        tokens: 100,
        costMicros: 3_000n,
        estimated: true,
        occurredAt: clock.now(),
        callId: 'call-1',
      },
      {
        provider: 'voyage',
        referenceType: 'embedding_call',
        model: 'voyage-4',
        tokens: 20,
        costMicros: 2n,
        estimated: false,
        occurredAt: clock.now(),
        callId: 'call-2',
      },
    ]);

    const rows = await withClient(adminUrl, async (client) => {
      const result = await client.query<Record<string, string>>(
        `SELECT model, unit, amount_micros, currency, category, provider, reference_type, reference_id
           FROM core.cost_entries WHERE tenant_id = $1 ORDER BY amount_micros DESC`,
        [tenantId],
      );
      return result.rows;
    });
    expect(rows).toEqual([
      {
        model: 'claude-sonnet-5-5',
        unit: 'tokens',
        amount_micros: '7000',
        currency: 'USD',
        category: 'llm',
        provider: 'anthropic',
        reference_type: 'agent_call',
        reference_id: 'call-1',
      },
      {
        model: 'claude-opus-4-8',
        unit: 'tokens_estimated_price',
        amount_micros: '3000',
        currency: 'USD',
        category: 'llm',
        provider: 'anthropic',
        reference_type: 'agent_call',
        reference_id: 'call-1',
      },
      {
        model: 'voyage-4',
        unit: 'tokens',
        amount_micros: '2',
        currency: 'USD',
        category: 'llm',
        provider: 'voyage',
        reference_type: 'embedding_call',
        reference_id: 'call-2',
      },
    ]);

    const after = await guard().assertAllowed(tenantId);
    expect(after.ok ? undefined : after.error.code).toBe('BUDGET_EXCEEDED');
  });
});
