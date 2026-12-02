import { AppError, err, ok, type TenantId } from '@agency-os/kernel';
import { describe, expect, it } from 'vitest';
import type { BookingTransaction, BookingUnitOfWork } from './ports.js';
import { transact } from './transaction.js';

const TENANT = '00000000-0000-7000-8000-00000000000a' as TenantId;

/** A unit of work that records whether the transaction committed. */
function recordingUow() {
  const outcomes: string[] = [];
  const uow: BookingUnitOfWork = {
    async run(_tenantId, work) {
      try {
        const value = await work({} as BookingTransaction);
        outcomes.push('commit');
        return value;
      } catch (error) {
        outcomes.push('rollback');
        throw error;
      }
    },
  };
  return { uow, outcomes };
}

describe('transact', () => {
  it('commits a successful result', async () => {
    const { uow, outcomes } = recordingUow();
    expect(await transact(uow, TENANT, () => Promise.resolve(ok(1)))).toEqual({
      ok: true,
      value: 1,
    });
    expect(outcomes).toEqual(['commit']);
  });

  it('rolls back a refusal and returns it', async () => {
    const { uow, outcomes } = recordingUow();
    const refusal = new AppError('CONFLICT', 'no');
    expect(await transact(uow, TENANT, () => Promise.resolve(err(refusal)))).toEqual({
      ok: false,
      error: refusal,
    });
    expect(outcomes).toEqual(['rollback']);
  });

  it('turns an AppError thrown by the unit of work into a refusal', async () => {
    const thrown = new AppError('NOT_FOUND', 'Brand not found');
    const uow: BookingUnitOfWork = { run: () => Promise.reject(thrown) };
    expect(await transact(uow, TENANT, () => Promise.resolve(ok(1)))).toEqual({
      ok: false,
      error: thrown,
    });
  });

  it('lets bugs propagate', async () => {
    const bug = new TypeError('oops');
    const uow: BookingUnitOfWork = { run: () => Promise.reject(bug) };
    await expect(transact(uow, TENANT, () => Promise.resolve(ok(1)))).rejects.toBe(bug);
  });
});
