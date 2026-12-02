import { AppError, err, ok, type TenantId } from '@agency-os/kernel';
import { SequentialIdGenerator } from '@agency-os/testing';
import { describe, expect, it } from 'vitest';
import type { BrandId, CustomerId } from '../domain/ids.js';
import { createCustomerService } from './customer-service.js';
import type { BookingTransaction, BookingUnitOfWork, CustomerCipher } from './ports.js';

const SCOPE = {
  tenantId: '00000000-0000-7000-8000-00000000000a' as TenantId,
  brandId: '00000000-0000-7000-8000-0000000000b1' as BrandId,
};
const ACTOR = { type: 'user' as const, id: 'u1' };
const failure = () => err(new AppError('CONFIG_INVALID', 'lookup key missing'));

/** Fails the test if a use case reaches the database after a refusal it should stop at. */
const untouchable: BookingUnitOfWork = {
  run: () => Promise.reject(new Error('the database must not be reached')),
};

function service(cipher: Partial<CustomerCipher>, uow = untouchable) {
  const base: CustomerCipher = {
    seal: () => ok({ keyId: 'k1', ciphertext: Buffer.alloc(40) }),
    open: () => ok({ name: 'A', phone: '+66812345678' }),
    lookup: () => ok(Buffer.alloc(32)),
  };
  return createCustomerService({
    uow,
    cipher: { ...base, ...cipher },
    ids: new SequentialIdGenerator(),
    clock: { now: () => new Date('2026-12-01T00:00:00Z') },
  });
}

describe('createCustomer', () => {
  it('stops before the database when a lookup hash cannot be made', async () => {
    expect(
      await service({
        lookup: (kind) => (kind === 'phone' ? failure() : ok(Buffer.alloc(32))),
      }).createCustomer(SCOPE, { name: 'A', phone: '0812345678' }, ACTOR),
    ).toMatchObject({ ok: false, error: { code: 'CONFIG_INVALID' } });
    expect(
      await service({
        lookup: (kind) => (kind === 'line_id' ? failure() : ok(Buffer.alloc(32))),
      }).createCustomer(SCOPE, { name: 'A', lineId: 'abc' }, ACTOR),
    ).toMatchObject({ ok: false, error: { code: 'CONFIG_INVALID' } });
  });
});

describe('findByPhone', () => {
  it('stops at the first customer that cannot be opened', async () => {
    const sealed = {
      id: '00000000-0000-7000-8000-0000000000c1' as CustomerId,
      keyId: 'k1',
      personalData: Buffer.alloc(40),
      createdAt: new Date(),
    };
    const audits: unknown[] = [];
    const uow: BookingUnitOfWork = {
      run: (_tenant, work) =>
        work({
          customers: { findByPhoneLookup: () => Promise.resolve([sealed, sealed]) },
          effects: {
            audit: (record: unknown) => {
              audits.push(record);
              return Promise.resolve();
            },
          },
        } as unknown as BookingTransaction),
    };
    const result = await service(
      { open: () => err(new AppError('INTERNAL', 'tampered')) },
      uow,
    ).findByPhone(SCOPE, '0812345678', ACTOR);
    expect(result).toMatchObject({ ok: false, error: { code: 'INTERNAL' } });
    expect(audits).toEqual([]);
  });
});
