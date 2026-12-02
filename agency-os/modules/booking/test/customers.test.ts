/**
 * Customer personal data against PostgreSQL 17: encrypted at rest (no plain text anywhere in the
 * row), opened only through the service, every read audited, phone lookup by keyed hash, and
 * isolated per tenant.
 */
import type { Database } from '@agency-os/db';
import { ManualClock, withClient } from '@agency-os/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCustomerService } from '../src/application/customer-service.js';
import type { CustomerId } from '../src/domain/ids.js';
import { createUnconfiguredCustomerCipher } from '../src/infrastructure/customer-cipher.js';
import { createKyselyBookingUnitOfWork } from '../src/infrastructure/kysely-booking.js';
import {
  ACTOR,
  adminUrl,
  appUrl,
  count,
  database,
  expectOk,
  ids,
  newBrand,
  services,
  type Services,
} from './support.js';

const SOMCHAI = {
  name: 'สมชาย ใจดี',
  phone: '081-234-5678',
  lineId: '@Somchai.BKK',
  address: '99/1 ซอยสาทร 11 แขวงยานนาวา กรุงเทพฯ 10120',
};

describe('customer service (PostgreSQL)', () => {
  let db: Database;
  let svc: Services;
  const clock = new ManualClock('2026-12-01T00:00:00Z');

  beforeAll(() => {
    db = database(appUrl, 'booking-customer-tests');
    svc = services(db, clock);
  });

  afterAll(async () => {
    await db.destroy();
  });

  const auditActions = (tenantId: string) =>
    withClient(adminUrl, async (client) => {
      const result = await client.query<{ action: string; metadata: Record<string, unknown> }>(
        'SELECT action, metadata FROM core.audit_events WHERE tenant_id = $1 ORDER BY seq',
        [tenantId],
      );
      return result.rows;
    });

  it('stores personal data encrypted: nothing readable in the row, the audit or the outbox', async () => {
    const scope = await newBrand();
    const created = expectOk(await svc.customers.createCustomer(scope, SOMCHAI, ACTOR));
    expect(Object.keys(created).sort()).toEqual(['createdAt', 'id']);

    const stored = await withClient(adminUrl, async (client) => {
      const row = await client.query<{ everything: string; personal_data: Buffer; key_id: string }>(
        `SELECT row_to_json(c)::text AS everything, personal_data, key_id
           FROM booking.customers c WHERE id = $1`,
        [created.id],
      );
      const audit = await client.query<{ everything: string }>(
        "SELECT string_agg(row_to_json(a)::text, ' ') AS everything FROM core.audit_events a WHERE tenant_id = $1",
        [scope.tenantId],
      );
      return { row: row.rows[0], audit: audit.rows[0]?.everything ?? '' };
    });
    expect(stored.row?.key_id).toBe('t1');
    for (const plain of ['สมชาย', '0812345678', '+66812345678', 'somchai.bkk', 'ซอยสาทร']) {
      expect(stored.row?.everything).not.toContain(plain);
      expect(stored.row?.personal_data.includes(Buffer.from(plain, 'utf8'))).toBe(false);
      expect(stored.audit).not.toContain(plain);
    }
    expect(
      await count('SELECT count(*)::int AS n FROM core.outbox_events WHERE tenant_id = $1', [
        scope.tenantId,
      ]),
    ).toBe(0);
  });

  it('opens the data for a reader and audits every read', async () => {
    const scope = await newBrand();
    const { id } = expectOk(await svc.customers.createCustomer(scope, SOMCHAI, ACTOR));
    const read = expectOk(
      await svc.customers.readCustomer(scope, id, { type: 'user', id: 'reader-1' }),
    );
    expect(read).toEqual({
      id,
      name: 'สมชาย ใจดี',
      phone: '+66812345678',
      lineId: 'somchai.bkk',
      address: SOMCHAI.address,
      createdAt: clock.now(),
    });
    expectOk(await svc.customers.readCustomer(scope, id, ACTOR));
    const audit = await auditActions(scope.tenantId);
    expect(audit.map((event) => event.action)).toEqual([
      'booking.customer_created',
      'booking.customer_read',
      'booking.customer_read',
    ]);
    expect(audit[0]?.metadata).toEqual({
      brand_id: scope.brandId,
      has_phone: true,
      has_line_id: true,
      has_address: true,
    });
    expect(audit[1]?.metadata).toEqual({ brand_id: scope.brandId, purpose: 'read' });
  });

  it('finds customers by any spelling of their phone number, via the keyed hash', async () => {
    const scope = await newBrand();
    const { id } = expectOk(await svc.customers.createCustomer(scope, SOMCHAI, ACTOR));
    expectOk(
      await svc.customers.createCustomer(scope, { name: 'Other', phone: '0899999999' }, ACTOR),
    );
    for (const spelling of ['0812345678', '+66 81 234 5678', '66812345678']) {
      const found = expectOk(await svc.customers.findByPhone(scope, spelling, ACTOR));
      expect(found.map((customer) => customer.id)).toEqual([id]);
    }
    expect(expectOk(await svc.customers.findByPhone(scope, '0800000000', ACTOR))).toEqual([]);
    expect(await svc.customers.findByPhone(scope, 'not a phone', ACTOR)).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED' },
    });
    const audit = await auditActions(scope.tenantId);
    expect(audit.filter((event) => event.metadata['purpose'] === 'phone_search')).toHaveLength(3);
  });

  it('keeps each tenant’s and brand’s customers apart', async () => {
    const mine = await newBrand();
    const theirs = await newBrand();
    const { id } = expectOk(await svc.customers.createCustomer(theirs, SOMCHAI, ACTOR));
    expect(
      await svc.customers.readCustomer(
        { tenantId: mine.tenantId, brandId: theirs.brandId },
        id,
        ACTOR,
      ),
    ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(expectOk(await svc.customers.findByPhone(mine, SOMCHAI.phone, ACTOR))).toEqual([]);
  });

  it('refuses a customer whose data was copied into another row (bound ciphertext)', async () => {
    const scope = await newBrand();
    const original = expectOk(await svc.customers.createCustomer(scope, SOMCHAI, ACTOR));
    const decoy = expectOk(
      await svc.customers.createCustomer(scope, { name: 'Decoy', phone: '0811111111' }, ACTOR),
    );
    await withClient(adminUrl, (client) =>
      client.query(
        'UPDATE booking.customers SET personal_data = (SELECT personal_data FROM booking.customers WHERE id = $1) WHERE id = $2',
        [original.id, decoy.id],
      ),
    );
    expect(await svc.customers.readCustomer(scope, decoy.id, ACTOR)).toMatchObject({
      ok: false,
      error: { code: 'INTERNAL' },
    });
  });

  it('refuses invalid details and unknown customers', async () => {
    const scope = await newBrand();
    expect(await svc.customers.createCustomer(scope, { name: 'No contact' }, ACTOR)).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED' },
    });
    expect(
      await svc.customers.readCustomer(scope, ids.next<'CustomerId'>() as CustomerId, ACTOR),
    ).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
  });

  it('fails closed without encryption keys and stores nothing', async () => {
    const scope = await newBrand();
    const unconfigured = createCustomerService({
      uow: createKyselyBookingUnitOfWork(db, ids),
      cipher: createUnconfiguredCustomerCipher(),
      ids,
      clock,
    });
    expect(await unconfigured.createCustomer(scope, SOMCHAI, ACTOR)).toMatchObject({
      ok: false,
      error: { code: 'CONFIG_INVALID' },
    });
    expect(await unconfigured.findByPhone(scope, SOMCHAI.phone, ACTOR)).toMatchObject({
      ok: false,
      error: { code: 'CONFIG_INVALID' },
    });
    expect(
      await count('SELECT count(*)::int AS n FROM booking.customers WHERE tenant_id = $1', [
        scope.tenantId,
      ]),
    ).toBe(0);
    const { id } = expectOk(await svc.customers.createCustomer(scope, SOMCHAI, ACTOR));
    expect(await unconfigured.readCustomer(scope, id, ACTOR)).toMatchObject({
      ok: false,
      error: { code: 'CONFIG_INVALID' },
    });
    expect(
      await unconfigured.createCustomer(scope, { name: 'L', lineId: 'abc' }, ACTOR),
    ).toMatchObject({
      ok: false,
    });
  });
});
