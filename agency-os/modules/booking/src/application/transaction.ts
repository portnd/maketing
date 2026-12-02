import { AppError, err, type Result, type TenantId } from '@agency-os/kernel';
import type { BookingTransaction, BookingUnitOfWork } from './ports.js';

/** Carries a refusal out of the transaction so it rolls back. */
class Refused extends Error {
  readonly refusal: AppError;

  constructor(refusal: AppError) {
    super(refusal.message);
    this.refusal = refusal;
  }
}

/**
 * Runs a use case in one transaction: a refused result rolls everything back, and an expected
 * database refusal (thrown by the unit of work as an {@link AppError}) becomes a result too.
 */
export async function transact<T>(
  uow: BookingUnitOfWork,
  tenantId: TenantId,
  work: (tx: BookingTransaction) => Promise<Result<T, AppError>>,
): Promise<Result<T, AppError>> {
  try {
    return await uow.run(tenantId, async (tx) => {
      const result = await work(tx);
      if (!result.ok) throw new Refused(result.error);
      return result;
    });
  } catch (error) {
    if (error instanceof Refused) return err(error.refusal);
    if (error instanceof AppError) return err(error);
    throw error;
  }
}
