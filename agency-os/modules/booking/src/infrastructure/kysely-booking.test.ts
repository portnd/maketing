import { describe, expect, it } from 'vitest';
import { translateDatabaseError } from './kysely-booking.js';

describe('translateDatabaseError', () => {
  it.each([
    [{ code: '23P01', constraint: 'bookings_no_overlap' }, 'CONFLICT', 'startsAt'],
    [{ code: '40P01' }, 'CONFLICT', 'startsAt'],
    [{ code: '23505', constraint: 'services_brand_name_key' }, 'CONFLICT', 'name'],
    [{ code: '23505', constraint: 'areas_brand_name_key' }, 'CONFLICT', 'name'],
    [{ code: '23505', constraint: 'providers_brand_name_key' }, 'CONFLICT', 'displayName'],
    [{ code: '23503', constraint: 'services_brand_fk' }, 'NOT_FOUND', undefined],
    [
      { code: '23503', constraint: 'provider_services_service_fk' },
      'VALIDATION_FAILED',
      'serviceIds',
    ],
  ])('maps %o to %s', (error, code, field) => {
    const translated = translateDatabaseError(error);
    expect(translated?.code).toBe(code);
    expect(translated?.details?.['field']).toBe(field);
  });

  it.each([
    [{ code: '23P01', constraint: 'weekly_hours_no_overlap' }],
    [{ code: '23505', constraint: 'reminders_once_key' }],
    [{ code: '23503', constraint: 'bookings_customer_fk' }],
    [{ code: '23514' }],
    [new Error('connection lost')],
    ['not an object'],
    [null],
  ])('leaves anything else alone: %o', (error) => {
    expect(translateDatabaseError(error)).toBeUndefined();
  });
});
