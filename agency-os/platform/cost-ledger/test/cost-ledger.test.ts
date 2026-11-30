import { createDatabase, withAccessScope, type Database } from '@agency-os/db';
import { uuidV7Generator, type TenantId } from '@agency-os/kernel';
import { ManualClock, withClient } from '@agency-os/testing';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { assertSpendAllowed } from '../src/domain/budget.js';
import type { CostEntryInput } from '../src/domain/cost-entry.js';
import { getBudgetStatus, recordCost } from '../src/infrastructure/cost-ledger-repository.js';

const { adminUrl, appUrl } = inject('postgres');

async function newTenant(budget?: {
  capMicros: bigint;
  currency: string;
  warningRatio?: string;
}): Promise<TenantId> {
  const id = uuidV7Generator.next<'TenantId'>();
  const slug = `cost-${randomBytes(5).toString('hex')}`;
  await withClient(adminUrl, async (client) => {
    await client.query('INSERT INTO core.tenants (id, slug, name) VALUES ($1, $2, $3)', [
      id,
      slug,
      slug,
    ]);
    if (budget) {
      await client.query(
        'INSERT INTO core.tenant_budgets (tenant_id, monthly_cap_micros, currency, warning_ratio) VALUES ($1, $2, $3, $4)',
        [id, budget.capMicros.toString(), budget.currency, budget.warningRatio ?? '0.80'],
      );
    }
  });
  return id;
}

const entry = (
  tenantId: TenantId,
  amountMicros: bigint,
  occurredAt: string,
  currency = 'USD',
): CostEntryInput => ({
  tenantId,
  occurredAt: new Date(occurredAt),
  category: 'llm',
  provider: 'anthropic',
  model: 'claude-sonnet-5-5',
  quantity: 1_000,
  unit: 'output_tokens',
  amountMicros,
  currency,
});

describe('cost ledger (PostgreSQL)', () => {
  let db: Database;
  const clock = new ManualClock('2026-12-15T05:00:00.000Z');

  beforeAll(() => {
    db = createDatabase({
      connectionString: appUrl,
      applicationName: 'cost-ledger-tests',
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

  const record = (input: CostEntryInput) =>
    withAccessScope(db, { tenantId: input.tenantId }, (trx) =>
      recordCost(trx, input, uuidV7Generator),
    );
  const status = (tenantId: TenantId) =>
    withAccessScope(db, { tenantId }, (trx) => getBudgetStatus(trx, tenantId, clock));

  it('records an entry with exact micro-unit amounts', async () => {
    const tenantId = await newTenant();
    const result = await record(entry(tenantId, 9_007_199_254_740_993n, '2026-12-01T00:00:00Z'));
    expect(result.ok).toBe(true);
    const stored = await withClient(adminUrl, async (client) => {
      const rows = await client.query<{ amount_micros: string }>(
        'SELECT amount_micros FROM core.cost_entries WHERE tenant_id = $1',
        [tenantId],
      );
      return rows.rows[0]?.amount_micros;
    });
    expect(stored).toBe('9007199254740993');
  });

  it('rejects an invalid entry without writing', async () => {
    const tenantId = await newTenant();
    const result = await record({
      ...entry(tenantId, 1n, '2026-12-01T00:00:00Z'),
      currency: 'usd',
    });
    expect(result.ok ? undefined : result.error.code).toBe('VALIDATION_FAILED');
  });

  it('reports a tenant without a budget as unbudgeted, which blocks spend', async () => {
    const tenantId = await newTenant();
    const current = await status(tenantId);
    expect(current).toEqual({ kind: 'unbudgeted', month: { year: 2026, month: 12 } });
    expect(assertSpendAllowed(current).ok).toBe(false);
  });

  it('sums only the current Bangkok month, using Bangkok midnight as the boundary', async () => {
    const tenantId = await newTenant({ capMicros: 10_000_000n, currency: 'USD' });
    await record(entry(tenantId, 1_000_000n, '2026-11-30T16:59:59Z')); // 23:59:59 on 30 Nov in Bangkok
    await record(entry(tenantId, 2_000_000n, '2026-11-30T17:00:00Z')); // 00:00 on 1 Dec in Bangkok
    await record(entry(tenantId, 3_000_000n, '2026-12-31T16:59:59Z'));
    await record(entry(tenantId, 4_000_000n, '2026-12-31T17:00:00Z')); // January in Bangkok

    const current = await status(tenantId);
    expect(current).toMatchObject({
      kind: 'budgeted',
      spentMicros: 5_000_000n,
      capMicros: 10_000_000n,
      utilisation: 0.5,
      state: 'ok',
    });
  });

  it('moves from ok to warning to exceeded as spend accumulates', async () => {
    const tenantId = await newTenant({
      capMicros: 10_000_000n,
      currency: 'USD',
      warningRatio: '0.75',
    });
    const states: string[] = [];
    for (const amount of [5_000_000n, 2_500_000n, 2_500_000n]) {
      await record(entry(tenantId, amount, '2026-12-10T00:00:00Z'));
      const current = await status(tenantId);
      states.push(current.kind === 'budgeted' ? current.state : current.kind);
    }
    expect(states).toEqual(['ok', 'warning', 'exceeded']);
    const final = await status(tenantId);
    expect(assertSpendAllowed(final).ok ? undefined : 'blocked').toBe('blocked');
  });

  it('flags spend in another currency instead of silently ignoring it', async () => {
    const tenantId = await newTenant({ capMicros: 10_000_000n, currency: 'USD' });
    await record(entry(tenantId, 1_000_000n, '2026-12-10T00:00:00Z', 'THB'));
    await record(entry(tenantId, 1_000_000n, '2026-12-10T00:00:00Z', 'EUR'));
    const current = await status(tenantId);
    expect(current).toMatchObject({ spentMicros: 0n, uncountedCurrencies: ['EUR', 'THB'] });
    expect(assertSpendAllowed(current).ok).toBe(false);
  });

  it('never counts another tenant’s spend', async () => {
    const [mine, theirs] = await Promise.all([
      newTenant({ capMicros: 10_000_000n, currency: 'USD' }),
      newTenant({ capMicros: 10_000_000n, currency: 'USD' }),
    ]);
    await record(entry(theirs, 9_000_000n, '2026-12-10T00:00:00Z'));
    const current = await status(mine);
    expect(current).toMatchObject({ spentMicros: 0n, state: 'ok' });
  });

  it('uses the range index for the monthly sum', async () => {
    const tenantId = await newTenant({ capMicros: 10_000_000n, currency: 'USD' });
    const plan = await withClient(adminUrl, async (client) => {
      await client.query('SET enable_seqscan = off');
      const result = await client.query<{ 'QUERY PLAN': string }>(
        `EXPLAIN SELECT currency, sum(amount_micros) FROM core.cost_entries
          WHERE tenant_id = $1 AND occurred_at >= $2 AND occurred_at < $3 GROUP BY currency`,
        [tenantId, '2026-11-30T17:00:00Z', '2026-12-31T17:00:00Z'],
      );
      return result.rows.map((row) => row['QUERY PLAN']).join('\n');
    });
    expect(plan).toContain('cost_entries_tenant_occurred_idx');
  });
});
