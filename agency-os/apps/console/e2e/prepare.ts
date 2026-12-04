/**
 * Prepares the local stack for the end-to-end tests: migrations, the app's database role and the
 * test users' tenant (the agency owner and the client's approver). Idempotent. Needs `pnpm dev:up` (Postgres, Valkey, Keycloak) first.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import pg from 'pg';
import { E2E } from './env';

const repoRoot = path.join(import.meta.dirname, '../../..');

function run(command: string, args: readonly string[], env: Record<string, string> = {}): void {
  execFileSync(command, args, { cwd: repoRoot, stdio: 'inherit', env: { ...process.env, ...env } });
}

run('pnpm', ['db:migrate'], {
  NODE_ENV: 'development',
  DATABASE_MIGRATOR_URL: E2E.ownerDatabaseUrl,
});
run('pnpm', ['db:dev-app-role']);
run('pnpm', ['db:dev-provisioner-role']);

const client = new pg.Client({ connectionString: E2E.ownerDatabaseUrl });
await client.connect();
try {
  await client.query('BEGIN');
  await client.query(
    `INSERT INTO core.users (id, idp_subject, email, display_name)
     VALUES (gen_random_uuid(), $1, 'e2e-owner@agency-os.test', 'E2E Owner')
     ON CONFLICT (idp_subject) DO NOTHING`,
    [E2E.userSubject],
  );
  await client.query(
    `INSERT INTO core.tenants (id, slug, name) VALUES (gen_random_uuid(), 'e2e', 'E2E tenant')
     ON CONFLICT (slug) DO NOTHING`,
  );
  await client.query(
    `INSERT INTO core.users (id, idp_subject, email, display_name)
     VALUES (gen_random_uuid(), $1, 'e2e-client@agency-os.test', 'E2E Client')
     ON CONFLICT (idp_subject) DO NOTHING`,
    [E2E.clientSubject],
  );
  const memberships = [
    [E2E.userSubject, 'agency_owner'],
    [E2E.clientSubject, 'client_approver'],
  ] as const;
  for (const [subject, role] of memberships) {
    await client.query(
      `INSERT INTO core.memberships (id, tenant_id, user_id, role)
       SELECT gen_random_uuid(), t.id, u.id, $2
         FROM core.tenants t, core.users u
        WHERE t.slug = 'e2e' AND u.idp_subject = $1
       ON CONFLICT DO NOTHING`,
      [subject, role],
    );
  }
  // The e2e owner is also a platform operator (ADR 0045): it opens /admin in the provisioning
  // journey. Granted by SQL only, as on every stage.
  await client.query(
    `INSERT INTO core.platform_operators (user_id)
     SELECT id FROM core.users WHERE idp_subject = $1
     ON CONFLICT DO NOTHING`,
    [E2E.userSubject],
  );
  await client.query('COMMIT');
} catch (error) {
  await client.query('ROLLBACK');
  throw error;
} finally {
  await client.end();
}
console.log('E2E stack prepared.');
