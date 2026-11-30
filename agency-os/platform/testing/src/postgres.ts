import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';

/**
 * Must match the production engine major version (Aurora PostgreSQL 17, ADR 0004)
 * and ship pgvector. Pinned to an exact tag for reproducible test runs.
 */
export const POSTGRES_IMAGE = 'pgvector/pgvector:0.8.1-pg17';

export interface StartedPostgres {
  /** Superuser connection string. Bypasses RLS — use only for provisioning and seeding. */
  readonly adminUrl: string;
  stop(): Promise<void>;
}

export async function startPostgres(): Promise<StartedPostgres> {
  const container: StartedPostgreSqlContainer = await new PostgreSqlContainer(POSTGRES_IMAGE)
    .withDatabase('agency_os')
    .withUsername('postgres_admin')
    .withPassword('postgres_admin')
    .withCommand(['postgres', '-c', 'fsync=off', '-c', 'synchronous_commit=off'])
    .start();

  return {
    adminUrl: container.getConnectionUri(),
    stop: async () => {
      await container.stop();
    },
  };
}

/** Runs `fn` with a dedicated connection that is always closed afterwards. */
export async function withClient<T>(
  connectionString: string,
  fn: (client: pg.Client) => Promise<T>,
): Promise<T> {
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

const ROLE_NAME = /^[a-z_][a-z0-9_]{0,62}$/;

export interface LoginRole {
  readonly name: string;
  readonly password: string;
  /** Group role to inherit privileges from (e.g. `agency_app`). */
  readonly memberOf: string;
}

/**
 * Creates a LOGIN role that inherits a group role — how infrastructure provisions
 * application credentials in every environment. Returns its connection string.
 */
export async function createLoginRole(adminUrl: string, role: LoginRole): Promise<string> {
  for (const name of [role.name, role.memberOf]) {
    if (!ROLE_NAME.test(name)) {
      throw new RangeError(`Invalid role name: ${name}`);
    }
  }

  await withClient(adminUrl, async (client) => {
    await client.query(
      `CREATE ROLE ${role.name} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS ` +
        `PASSWORD ${client.escapeLiteral(role.password)} IN ROLE ${role.memberOf}`,
    );
  });

  const url = new URL(adminUrl);
  url.username = role.name;
  url.password = role.password;
  return url.href;
}
