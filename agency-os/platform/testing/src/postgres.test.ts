import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLoginRole, startPostgres, withClient, type StartedPostgres } from './postgres.js';

describe('Postgres test container', () => {
  let postgres: StartedPostgres;

  beforeAll(async () => {
    postgres = await startPostgres();
  });

  afterAll(async () => {
    await postgres.stop();
  });

  it('runs PostgreSQL 17 with pgvector available', async () => {
    const result = await withClient(postgres.adminUrl, async (client) => {
      const version = await client.query<{ server_version_num: string }>('SHOW server_version_num');
      const vector = await client.query<{ name: string }>(
        "SELECT name FROM pg_available_extensions WHERE name = 'vector'",
      );
      return { version: Number(version.rows[0]?.server_version_num), vector: vector.rowCount };
    });
    expect(result.version).toBeGreaterThanOrEqual(170_000);
    expect(result.version).toBeLessThan(180_000);
    expect(result.vector).toBe(1);
  });

  it('closes the connection even when the callback throws', async () => {
    await expect(
      withClient(postgres.adminUrl, () => Promise.reject(new Error('boom'))),
    ).rejects.toThrow('boom');
  });

  it('creates an unprivileged login role that inherits its group role', async () => {
    await withClient(postgres.adminUrl, (client) => client.query('CREATE ROLE test_group NOLOGIN'));
    const url = await createLoginRole(postgres.adminUrl, {
      name: 'test_login',
      password: "pa'ss\\word",
      memberOf: 'test_group',
    });

    const facts = await withClient(url, async (client) => {
      const self = await client.query<{
        rolsuper: boolean;
        rolbypassrls: boolean;
        member: boolean;
      }>(
        `SELECT rolsuper, rolbypassrls, pg_has_role(current_user, 'test_group', 'MEMBER') AS member
           FROM pg_roles WHERE rolname = current_user`,
      );
      return self.rows[0];
    });

    expect(new URL(url).username).toBe('test_login');
    expect(facts).toEqual({ rolsuper: false, rolbypassrls: false, member: true });
  });

  it.each([
    { name: 'Robert"; DROP ROLE x; --', memberOf: 'test_group' },
    { name: 'ok_name', memberOf: 'evil group' },
  ])('rejects unsafe role identifiers %#', async (role) => {
    await expect(
      createLoginRole(postgres.adminUrl, { ...role, password: 'x' }),
    ).rejects.toBeInstanceOf(RangeError);
  });
});
