import { sql } from 'kysely';
import { describe, expect, it } from 'vitest';
import { postgres } from '../test/support.js';
import { createDatabase, isDatabaseReachable, type DatabaseOptions } from './database.js';

const base: Omit<DatabaseOptions, 'connectionString'> = {
  applicationName: 'database-test',
  maxConnections: 2,
  connectionTimeoutMs: 2_000,
  idleTimeoutMs: 1_000,
  statementTimeoutMs: 1_500,
  lockTimeoutMs: 750,
  idleInTransactionTimeoutMs: 3_000,
  tls: 'disabled',
};

describe('createDatabase', () => {
  it('applies application name and server-side timeouts to every connection', async () => {
    const db = createDatabase({ ...base, connectionString: postgres().appUrl });
    try {
      const settings = await sql<Record<string, string>>`
        SELECT current_setting('application_name') AS application_name,
               current_setting('statement_timeout') AS statement_timeout,
               current_setting('lock_timeout') AS lock_timeout,
               current_setting('idle_in_transaction_session_timeout') AS idle_in_transaction`.execute(
        db,
      );
      expect(settings.rows[0]).toEqual({
        application_name: 'database-test',
        statement_timeout: '1500ms',
        lock_timeout: '750ms',
        idle_in_transaction: '3s',
      });
    } finally {
      await db.destroy();
    }
  });

  it('cancels statements that exceed the statement timeout', async () => {
    const db = createDatabase({ ...base, connectionString: postgres().appUrl });
    try {
      await expect(sql`SELECT pg_sleep(3)`.execute(db)).rejects.toThrow(/statement timeout/);
    } finally {
      await db.destroy();
    }
  });

  it('requires certificate verification when TLS is enabled', async () => {
    const db = createDatabase({
      ...base,
      connectionString: postgres().appUrl,
      tls: {
        caCertificate: '-----BEGIN CERTIFICATE-----\nnot-a-real-ca\n-----END CERTIFICATE-----',
      },
    });
    try {
      // The test server does not speak TLS, so a verifying client must refuse to connect.
      expect(await isDatabaseReachable(db)).toBe(false);
    } finally {
      await db.destroy();
    }
  });
});

describe('isDatabaseReachable', () => {
  it('is false when the database cannot be reached', async () => {
    const db = createDatabase({
      ...base,
      connectionString: 'postgres://nobody:x@127.0.0.1:1/none',
    });
    try {
      expect(await isDatabaseReachable(db)).toBe(false);
    } finally {
      await db.destroy();
    }
  });
});
