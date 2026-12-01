/** Shared helpers for the PostgreSQL integration suites (admin access bypasses RLS). */
import { uuidV7Generator, type TenantId, type UserId } from '@agency-os/kernel';
import { withClient } from '@agency-os/testing';
import { randomBytes } from 'node:crypto';
import { inject } from 'vitest';
import type { Actor } from '../src/application/ports.js';
import type { DocumentInput } from '../src/domain/document.js';

const { adminUrl } = inject('postgres');

export const admin = <T>(fn: Parameters<typeof withClient<T>>[1]) => withClient(adminUrl, fn);

export interface Tenant {
  tenantId: TenantId;
  userId: UserId;
}

export async function newTenant(): Promise<Tenant> {
  const tenantId = uuidV7Generator.next<'TenantId'>();
  const userId = uuidV7Generator.next<'UserId'>();
  const suffix = randomBytes(5).toString('hex');
  await admin(async (client) => {
    await client.query('INSERT INTO core.tenants (id, slug, name) VALUES ($1, $2, $3)', [
      tenantId,
      `bb-${suffix}`,
      'T',
    ]);
    await client.query(
      'INSERT INTO core.users (id, idp_subject, email, display_name) VALUES ($1, $2, $3, $4)',
      [userId, `idp|${suffix}`, `${suffix}@example.com`, 'Creative Director'],
    );
    await client.query(
      'INSERT INTO core.memberships (id, tenant_id, user_id, role) VALUES ($1, $2, $3, $4)',
      [uuidV7Generator.next(), tenantId, userId, 'client_approver'],
    );
  });
  return { tenantId, userId };
}

export const outboxEvents = (tenantId: TenantId) =>
  admin(async (client) => {
    const result = await client.query<{ event_type: string; payload: Record<string, unknown> }>(
      'SELECT event_type, payload FROM core.outbox_events WHERE tenant_id = $1 ORDER BY created_at, id',
      [tenantId],
    );
    return result.rows;
  });

export const auditActions = (tenantId: TenantId) =>
  admin(async (client) => {
    const result = await client.query<{ action: string }>(
      'SELECT action FROM core.audit_events WHERE tenant_id = $1 ORDER BY seq',
      [tenantId],
    );
    return result.rows.map((row) => row.action);
  });

export const user = (tenant: Tenant): Actor => ({ type: 'user', id: tenant.userId });

export const doc = (overrides: Partial<DocumentInput> = {}): DocumentInput => ({
  kind: 'service_doc',
  title: 'Services',
  text: 'Sound bath for your team.',
  ...overrides,
});
