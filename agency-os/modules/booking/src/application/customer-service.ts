import { AppError, err, ok, type Clock, type IdGenerator, type Result } from '@agency-os/kernel';
import {
  normalisePhone,
  validateCustomerDetails,
  type CustomerDetails,
} from '../domain/customer.js';
import type { Actor, CustomerId } from '../domain/ids.js';
import { invalid } from '../domain/catalogue.js';
import type {
  BookingScope,
  BookingTransaction,
  BookingUnitOfWork,
  CustomerCipher,
  SealedCustomer,
} from './ports.js';
import { transact } from './transaction.js';

/** A customer as people with `booking.customer.read` see it. */
export interface CustomerView extends CustomerDetails {
  readonly id: CustomerId;
  readonly createdAt: Date;
}

export interface CustomerRef {
  readonly id: CustomerId;
  readonly createdAt: Date;
}

export const MAX_PHONE_MATCHES = 20;

/**
 * Customers' personal data (ADR 0032 §5). Writing needs only `booking.write`: the data is sealed
 * and the caller gets an id back, never the data. Reading opens the seal, so it needs
 * `booking.customer.read` (checked by the HTTP layer) and every customer revealed is audited in
 * the same transaction as the read.
 */
export interface CustomerService {
  createCustomer(
    scope: BookingScope,
    input: {
      readonly name: string;
      readonly phone?: string | undefined;
      readonly lineId?: string | undefined;
      readonly address?: string | undefined;
    },
    actor: Actor,
  ): Promise<Result<CustomerRef, AppError>>;
  readCustomer(
    scope: BookingScope,
    id: CustomerId,
    actor: Actor,
  ): Promise<Result<CustomerView, AppError>>;
  /** Customers with this phone number (any common Thai spelling of it). */
  findByPhone(
    scope: BookingScope,
    phone: string,
    actor: Actor,
  ): Promise<Result<readonly CustomerView[], AppError>>;
}

export function createCustomerService(deps: {
  readonly uow: BookingUnitOfWork;
  readonly cipher: CustomerCipher;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}): CustomerService {
  /** Opens one customer and audits that it was revealed (no personal data in the audit). */
  async function reveal(
    tx: BookingTransaction,
    scope: BookingScope,
    sealed: SealedCustomer,
    actor: Actor,
    purpose: 'read' | 'phone_search',
  ): Promise<Result<CustomerView, AppError>> {
    const opened = deps.cipher.open(
      { keyId: sealed.keyId, ciphertext: sealed.personalData },
      { ...scope, customerId: sealed.id },
    );
    if (!opened.ok) return opened;
    await tx.effects.audit({
      occurredAt: deps.clock.now(),
      actor,
      action: 'booking.customer_read',
      target: { type: 'booking_customer', id: sealed.id },
      metadata: { brand_id: scope.brandId, purpose },
    });
    return ok({ ...opened.value, id: sealed.id, createdAt: sealed.createdAt });
  }

  return {
    async createCustomer(scope, input, actor) {
      const details = validateCustomerDetails(input);
      if (!details.ok) return details;
      const id = deps.ids.next<'CustomerId'>();
      const sealed = deps.cipher.seal(details.value, { ...scope, customerId: id });
      if (!sealed.ok) return sealed;
      const phone =
        details.value.phone === undefined
          ? ok(null)
          : deps.cipher.lookup('phone', details.value.phone, scope);
      const lineId =
        details.value.lineId === undefined
          ? ok(null)
          : deps.cipher.lookup('line_id', details.value.lineId, scope);
      if (!phone.ok) return phone;
      if (!lineId.ok) return lineId;
      const createdAt = deps.clock.now();
      return transact(deps.uow, scope.tenantId, async (tx) => {
        await tx.customers.insert(scope, {
          id,
          keyId: sealed.value.keyId,
          personalData: sealed.value.ciphertext,
          phoneLookup: phone.value,
          lineIdLookup: lineId.value,
          createdBy: actor,
          createdAt,
        });
        await tx.effects.audit({
          occurredAt: createdAt,
          actor,
          action: 'booking.customer_created',
          target: { type: 'booking_customer', id },
          metadata: {
            brand_id: scope.brandId,
            has_phone: phone.value !== null,
            has_line_id: lineId.value !== null,
            has_address: details.value.address !== undefined,
          },
        });
        return ok({ id, createdAt });
      });
    },

    async readCustomer(scope, id, actor) {
      return transact(deps.uow, scope.tenantId, async (tx) => {
        const sealed = await tx.customers.get(scope, id);
        if (sealed === undefined) return err(new AppError('NOT_FOUND', 'Customer not found'));
        return reveal(tx, scope, sealed, actor, 'read');
      });
    },

    async findByPhone(scope, phone, actor) {
      const normalised = normalisePhone(phone);
      if (normalised === undefined) return err(invalid('phone', 'Not a phone number'));
      const lookup = deps.cipher.lookup('phone', normalised, scope);
      if (!lookup.ok) return lookup;
      return transact(deps.uow, scope.tenantId, async (tx) => {
        const matches = await tx.customers.findByPhoneLookup(
          scope,
          lookup.value,
          MAX_PHONE_MATCHES,
        );
        const views: CustomerView[] = [];
        for (const sealed of matches) {
          const view = await reveal(tx, scope, sealed, actor, 'phone_search');
          if (!view.ok) return view;
          views.push(view.value);
        }
        return ok(views);
      });
    },
  };
}
