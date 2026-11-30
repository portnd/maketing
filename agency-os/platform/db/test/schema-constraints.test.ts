/** Invariants enforced by the database itself, independent of application code. */
import { uuidV7Generator } from '@agency-os/kernel';
import { beforeAll, describe, expect, it } from 'vitest';
import { asAdmin, seedTenantWithMember, type SeededTenant } from './support.js';

const expectInsertFails = (statement: string, params: unknown[]) =>
  expect(asAdmin((client) => client.query(statement, params))).rejects.toThrow(
    /violates (check|unique|foreign key) constraint/,
  );

describe('core.tenants', () => {
  const insert = 'INSERT INTO core.tenants (id, slug, name, status) VALUES ($1, $2, $3, $4)';

  it.each(['UPPER', '-leading', 'trailing-', 'has space', 'ภาษาไทย', '', 'a'.repeat(64)])(
    'rejects slug %j',
    async (slug) => {
      await expectInsertFails(insert, [uuidV7Generator.next(), slug, 'Name', 'active']);
    },
  );

  it('rejects an unknown status and a blank name', async () => {
    await expectInsertFails(insert, [uuidV7Generator.next(), 'valid-slug-1', 'Name', 'deleted']);
    await expectInsertFails(insert, [uuidV7Generator.next(), 'valid-slug-2', '   ', 'active']);
  });

  it('maintains updated_at on update', async () => {
    const tenant = await seedTenantWithMember();
    const times = await asAdmin(async (client) => {
      const before = await client.query<{ updated_at: Date }>(
        'SELECT updated_at FROM core.tenants WHERE id = $1',
        [tenant.tenantId],
      );
      await client.query("UPDATE core.tenants SET status = 'suspended' WHERE id = $1", [
        tenant.tenantId,
      ]);
      const after = await client.query<{ updated_at: Date }>(
        'SELECT updated_at FROM core.tenants WHERE id = $1',
        [tenant.tenantId],
      );
      return [before.rows[0]?.updated_at.getTime() ?? 0, after.rows[0]?.updated_at.getTime() ?? 0];
    });
    expect(times[1]).toBeGreaterThan(times[0] ?? Number.POSITIVE_INFINITY);
  });
});

describe('core.users', () => {
  const insert =
    'INSERT INTO core.users (id, idp_subject, email, display_name) VALUES ($1, $2, $3, $4)';

  it.each(['Mixed@Example.com', 'no-at-sign', 'a@b', '@example.com'])(
    'rejects email %j',
    async (email) => {
      await expectInsertFails(insert, [uuidV7Generator.next(), `sub-${email}`, email, 'Name']);
    },
  );

  it('rejects a duplicate email', async () => {
    await asAdmin((client) =>
      client.query(insert, [uuidV7Generator.next(), 'sub-dup-1', 'dup@example.com', 'A']),
    );
    await expectInsertFails(insert, [uuidV7Generator.next(), 'sub-dup-2', 'dup@example.com', 'B']);
  });
});

describe('core.memberships', () => {
  let tenant: SeededTenant;

  beforeAll(async () => {
    tenant = await seedTenantWithMember();
  });

  it('rejects an unknown role and a duplicate membership', async () => {
    const insert =
      'INSERT INTO core.memberships (id, tenant_id, user_id, role) VALUES ($1, $2, $3, $4)';
    await expectInsertFails(insert, [
      uuidV7Generator.next(),
      tenant.tenantId,
      tenant.userId,
      'superadmin',
    ]);
    await expectInsertFails(insert, [
      uuidV7Generator.next(),
      tenant.tenantId,
      tenant.userId,
      'creative',
    ]);
  });

  it('refuses to delete a tenant that still has members', async () => {
    await expect(
      asAdmin((client) =>
        client.query('DELETE FROM core.tenants WHERE id = $1', [tenant.tenantId]),
      ),
    ).rejects.toThrow(/foreign key constraint/);
  });
});

describe('core.audit_events', () => {
  it('is append-only even for a superuser (UPDATE, DELETE, TRUNCATE)', async () => {
    // Row-level triggers only fire when a row is affected, so seed one first.
    const tenant = await seedTenantWithMember();
    await asAdmin((client) =>
      client.query(
        `INSERT INTO core.audit_events (id, tenant_id, seq, occurred_at, actor_type, actor_id, action, prev_hash, hash)
         VALUES ($1, $2, 1, now(), 'system', 'test', 'tenant.created', $3, $4)`,
        [uuidV7Generator.next(), tenant.tenantId, Buffer.alloc(32), Buffer.alloc(32, 1)],
      ),
    );
    for (const statement of [
      `UPDATE core.audit_events SET action = 'x.y' WHERE tenant_id = '${tenant.tenantId}'`,
      `DELETE FROM core.audit_events WHERE tenant_id = '${tenant.tenantId}'`,
      'TRUNCATE core.audit_events',
    ]) {
      await expect(asAdmin((client) => client.query(statement))).rejects.toThrow(/append-only/);
    }
  });
});

describe('core.approval_requests', () => {
  let tenant: SeededTenant;
  const insert = `INSERT INTO core.approval_requests
    (id, tenant_id, kind, subject_type, subject_id, requested_by_type, requested_by_id, status, decided_by, decided_at)
    VALUES ($1, $2, 'content.publish', 'content_item', 'c-1', 'agent', 'a-1', $3, $4, $5)`;

  beforeAll(async () => {
    tenant = await seedTenantWithMember();
  });

  it('requires a decider exactly when approved or rejected', async () => {
    await expectInsertFails(insert, [
      uuidV7Generator.next(),
      tenant.tenantId,
      'approved',
      null,
      null,
    ]);
    await expectInsertFails(insert, [
      uuidV7Generator.next(),
      tenant.tenantId,
      'pending',
      tenant.userId,
      new Date(),
    ]);
    await expectInsertFails(insert, [
      uuidV7Generator.next(),
      tenant.tenantId,
      'rejected',
      tenant.userId,
      null,
    ]);
  });

  it('caps the kind at 100 characters', async () => {
    const withKind = `INSERT INTO core.approval_requests
      (id, tenant_id, kind, subject_type, subject_id, requested_by_type, requested_by_id)
      VALUES ($1, $2, $3, 'content_item', 'c-1', 'agent', 'a-1')`;
    await expectInsertFails(withKind, [
      uuidV7Generator.next(),
      tenant.tenantId,
      `a.${'b'.repeat(99)}`,
    ]);
    const inserted = await asAdmin(async (client) => {
      const result = await client.query(withKind, [
        uuidV7Generator.next(),
        tenant.tenantId,
        `a.${'b'.repeat(98)}`,
      ]);
      return result.rowCount;
    });
    expect(inserted).toBe(1);
  });

  it('accepts consistent pending and decided requests', async () => {
    const inserted = await asAdmin(async (client) => {
      const pending = await client.query(insert, [
        uuidV7Generator.next(),
        tenant.tenantId,
        'pending',
        null,
        null,
      ]);
      const approved = await client.query(insert, [
        uuidV7Generator.next(),
        tenant.tenantId,
        'approved',
        tenant.userId,
        new Date(),
      ]);
      return (pending.rowCount ?? 0) + (approved.rowCount ?? 0);
    });
    expect(inserted).toBe(2);
  });
});

describe('core.cost_entries', () => {
  let tenant: SeededTenant;
  const insert = `INSERT INTO core.cost_entries
    (id, tenant_id, occurred_at, category, provider, quantity, unit, amount_micros, currency)
    VALUES ($1, $2, now(), $3, 'anthropic', $4, 'input_tokens', $5, $6)`;

  beforeAll(async () => {
    tenant = await seedTenantWithMember();
  });

  it.each([
    ['unknown category', 'other', 1, 1, 'USD'],
    ['negative quantity', 'llm', -1, 1, 'USD'],
    ['negative amount', 'llm', 1, -1, 'USD'],
    ['lower-case currency', 'llm', 1, 1, 'usd'],
    ['non ISO currency', 'llm', 1, 1, 'BAHT'],
  ])('rejects %s', async (_label, category, quantity, amount, currency) => {
    await expectInsertFails(insert, [
      uuidV7Generator.next(),
      tenant.tenantId,
      category,
      quantity,
      amount,
      currency,
    ]);
  });
});
