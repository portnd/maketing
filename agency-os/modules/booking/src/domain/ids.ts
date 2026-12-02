import type { Id } from '@agency-os/kernel';

export type BrandId = Id<'BrandId'>;
export type ServiceId = Id<'ServiceId'>;
export type ProviderId = Id<'ProviderId'>;
export type AreaId = Id<'AreaId'>;
export type TimeOffId = Id<'TimeOffId'>;
export type CustomerId = Id<'CustomerId'>;
export type BookingId = Id<'BookingId'>;

/** Who did something: pseudonymous ids only (an IdP user id, an agent name, `system`). */
export interface Actor {
  readonly type: 'user' | 'agent' | 'system';
  readonly id: string;
}
