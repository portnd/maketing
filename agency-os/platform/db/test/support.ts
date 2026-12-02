import { uuidV7Generator, type TenantId, type UserId } from '@agency-os/kernel';
import { withClient } from '@agency-os/testing';
import { randomBytes } from 'node:crypto';
import { inject } from 'vitest';
import { createDatabase, type Database } from '../src/database.js';
import type { ProvidedPostgres } from '../src/testing/global-setup.js';

export const postgres = (): ProvidedPostgres => inject('postgres');

/** Kysely connected as the unprivileged application role (RLS applies). */
export function appDatabase(): Database {
  return databaseAs(postgres().appUrl, 'db-tests');
}

/** Kysely connected as any login role, e.g. the relay's or the agent reader's. */
export function databaseAs(connectionString: string, applicationName: string): Database {
  return createDatabase({
    connectionString,
    applicationName,
    maxConnections: 4,
    connectionTimeoutMs: 5_000,
    idleTimeoutMs: 1_000,
    statementTimeoutMs: 10_000,
    lockTimeoutMs: 2_000,
    idleInTransactionTimeoutMs: 10_000,
    tls: 'disabled',
  });
}

export function asAdmin<T>(fn: Parameters<typeof withClient<T>>[1]): Promise<T> {
  return withClient(postgres().adminUrl, fn);
}

export interface SeededTenant {
  readonly tenantId: TenantId;
  readonly userId: UserId;
  readonly idpSubject: string;
}

/** Creates a tenant with one member, bypassing RLS as superuser (provisioning path). */
export async function seedTenantWithMember(role = 'strategist'): Promise<SeededTenant> {
  const tenantId = uuidV7Generator.next<'TenantId'>();
  const userId = uuidV7Generator.next<'UserId'>();
  const suffix = randomBytes(6).toString('hex');
  const idpSubject = `idp|${suffix}`;
  await asAdmin(async (client) => {
    await client.query('INSERT INTO core.tenants (id, slug, name) VALUES ($1, $2, $3)', [
      tenantId,
      `tenant-${suffix}`,
      `Tenant ${suffix}`,
    ]);
    await client.query(
      'INSERT INTO core.users (id, idp_subject, email, display_name) VALUES ($1, $2, $3, $4)',
      [userId, idpSubject, `user-${suffix}@example.com`, `User ${suffix}`],
    );
    await client.query(
      'INSERT INTO core.memberships (id, tenant_id, user_id, role) VALUES ($1, $2, $3, $4)',
      [uuidV7Generator.next(), tenantId, userId, role],
    );
  });
  return { tenantId, userId, idpSubject };
}

/** A throwaway database for tests that must start from an empty schema. */
export async function scratchDatabase(): Promise<{ url: string; drop: () => Promise<void> }> {
  const name = `scratch_${randomBytes(6).toString('hex')}`;
  await asAdmin((client) => client.query(`CREATE DATABASE ${name}`));
  const url = new URL(postgres().adminUrl);
  url.pathname = `/${name}`;
  return {
    url: url.href,
    drop: () =>
      asAdmin((client) => client.query(`DROP DATABASE ${name} WITH (FORCE)`)).then(() => undefined),
  };
}
