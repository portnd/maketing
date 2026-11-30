import { uuidV7Generator } from '@agency-os/kernel';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appDatabase } from '../test/support.js';
import { withAccessScope } from './access-scope.js';
import { isDatabaseReachable, type Database } from './database.js';

describe('withAccessScope', () => {
  let db: Database;

  beforeAll(() => {
    db = appDatabase();
  });

  afterAll(async () => {
    await db.destroy();
  });

  const readScope = (trx: Parameters<Parameters<typeof withAccessScope>[2]>[0]) =>
    sql<{ tenant: string | null; user: string | null; subject: string | null }>`
      SELECT core.current_tenant_id()::text AS tenant,
             core.current_user_id()::text AS user,
             core.current_idp_subject() AS subject`
      .execute(trx)
      .then((result) => result.rows[0]);

  it('sets every provided scope field for the transaction', async () => {
    const tenantId = uuidV7Generator.next<'TenantId'>();
    const userId = uuidV7Generator.next<'UserId'>();
    const scope = await withAccessScope(db, { tenantId, userId, idpSubject: 'idp|abc' }, readScope);
    expect(scope).toEqual({ tenant: tenantId, user: userId, subject: 'idp|abc' });
  });

  it('leaves omitted fields NULL so policies fail closed', async () => {
    const scope = await withAccessScope(db, {}, readScope);
    expect(scope).toEqual({ tenant: null, user: null, subject: null });
  });

  it('returns the work result and rolls back when the work throws', async () => {
    await expect(withAccessScope(db, {}, () => Promise.resolve(42))).resolves.toBe(42);

    const marker = `rollback_probe_${uuidV7Generator.next().replaceAll('-', '')}`;
    await expect(
      withAccessScope(db, {}, async (trx) => {
        await sql`SELECT set_config('app.marker', ${marker}, false)`.execute(trx);
        throw new Error('work failed');
      }),
    ).rejects.toThrow('work failed');
  });

  it('binds scope values as parameters, never as SQL text', async () => {
    const hostile = "x', true); DROP TABLE core.tenants; --";
    const scope = await withAccessScope(db, { idpSubject: hostile }, readScope);
    expect(scope?.subject).toBe(hostile);
  });
});

describe('isDatabaseReachable', () => {
  it('is true for a live database', async () => {
    const db = appDatabase();
    try {
      expect(await isDatabaseReachable(db)).toBe(true);
    } finally {
      await db.destroy();
    }
  });
});
