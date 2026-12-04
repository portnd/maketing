import { createLoginRole, startPostgres, withClient } from '@agency-os/testing';
import type { TestProject } from 'vitest/node';
import { CORE_MIGRATIONS_DIRECTORY, loadMigrations } from '../migrations/loader.js';
import { runMigrations } from '../migrations/runner.js';

export interface ProvidedPostgres {
  /** Superuser: bypasses RLS. Only for seeding fixtures and inspecting catalogs. */
  readonly adminUrl: string;
  /** Unprivileged login role that inherits `agency_app` — what the services use. */
  readonly appUrl: string;
  /** Login role that inherits `agency_outbox_relay` — what the outbox relay uses. */
  readonly relayUrl: string;
  /** Login role that inherits `agency_agent_reader` — what agent-written SQL runs as. */
  readonly readerUrl: string;
  /** Login role that inherits `agency_provisioner` — the API's provisioning path (ADR 0048). */
  readonly provisionerUrl: string;
}

declare module 'vitest' {
  export interface ProvidedContext {
    postgres: ProvidedPostgres;
  }
}

/**
 * Vitest global setup: one PostgreSQL container per test run, migrated to the
 * latest schema, with an application login role. Tests isolate themselves by
 * creating their own tenants (fresh UUIDv7 ids), never by truncating.
 */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const postgres = await startPostgres();
  const migrations = await loadMigrations(CORE_MIGRATIONS_DIRECTORY);
  if (!migrations.ok) throw migrations.error;

  await withClient(postgres.adminUrl, async (client) => {
    const report = await runMigrations(client, migrations.value);
    if (!report.ok) throw report.error;
  });

  const appUrl = await createLoginRole(postgres.adminUrl, {
    name: 'agency_app_login',
    password: 'agency_app_login',
    memberOf: 'agency_app',
  });

  const relayUrl = await createLoginRole(postgres.adminUrl, {
    name: 'agency_outbox_relay_login',
    password: 'agency_outbox_relay_login',
    memberOf: 'agency_outbox_relay',
  });

  const readerUrl = await createLoginRole(postgres.adminUrl, {
    name: 'agency_agent_reader_login',
    password: 'agency_agent_reader_login',
    memberOf: 'agency_agent_reader',
  });

  const provisionerUrl = await createLoginRole(postgres.adminUrl, {
    name: 'agency_provisioner_login',
    password: 'agency_provisioner_login',
    memberOf: 'agency_provisioner',
  });

  project.provide('postgres', {
    adminUrl: postgres.adminUrl,
    appUrl,
    relayUrl,
    readerUrl,
    provisionerUrl,
  });
  return () => postgres.stop();
}
