'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import type { FormState } from '../server/actions/form-state';
import type { Outcome } from '../server/actions/handlers';
import * as booking from '../server/booking/handlers';
import { requireApi } from '../server/request';

/**
 * Booking Server Actions (ADR 0032): thin wrappers over `server/booking/handlers`, which validate
 * every input (ids included) and call the API with the signed-in user's token. Next.js rejects
 * action POSTs from other origins (CSRF); the API authorizes each call.
 */

function finish(outcome: Outcome): FormState {
  if (outcome.revalidate !== undefined) revalidatePath(outcome.revalidate);
  if (outcome.redirectTo !== undefined) redirect(outcome.redirectTo);
  return outcome.state;
}

export async function saveServiceAction(
  tenantId: string,
  brandId: string,
  serviceId: string | undefined,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  return finish(
    await booking.saveService(await requireApi('/'), tenantId, brandId, serviceId, form),
  );
}

export async function saveAreaAction(
  tenantId: string,
  brandId: string,
  areaId: string | undefined,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  return finish(await booking.saveArea(await requireApi('/'), tenantId, brandId, areaId, form));
}

export async function saveProviderAction(
  tenantId: string,
  brandId: string,
  providerId: string | undefined,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  return finish(
    await booking.saveProvider(await requireApi('/'), tenantId, brandId, providerId, form),
  );
}

export async function saveWeeklyHoursAction(
  tenantId: string,
  brandId: string,
  providerId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  return finish(
    await booking.saveWeeklyHours(await requireApi('/'), tenantId, brandId, providerId, form),
  );
}

export async function addTimeOffAction(
  tenantId: string,
  brandId: string,
  providerId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  return finish(
    await booking.addTimeOff(await requireApi('/'), tenantId, brandId, providerId, form),
  );
}

export async function removeTimeOffAction(
  tenantId: string,
  brandId: string,
  providerId: string,
  timeOffId: string,
  _previous: FormState,
  _form: FormData,
): Promise<FormState> {
  return finish(
    await booking.removeTimeOff(await requireApi('/'), tenantId, brandId, providerId, timeOffId),
  );
}

export async function saveBookingSettingsAction(
  tenantId: string,
  brandId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  return finish(await booking.saveBookingSettings(await requireApi('/'), tenantId, brandId, form));
}

export async function createBookingAction(
  tenantId: string,
  brandId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  return finish(await booking.createBooking(await requireApi('/'), tenantId, brandId, form));
}

export async function moveBookingAction(
  tenantId: string,
  brandId: string,
  bookingId: string,
  move: booking.BookingMove,
  _previous: FormState,
  _form: FormData,
): Promise<FormState> {
  return finish(
    await booking.moveBooking(await requireApi('/'), tenantId, brandId, bookingId, move),
  );
}

export async function confirmWithCustomerAction(
  tenantId: string,
  brandId: string,
  bookingId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  return finish(
    await booking.confirmWithCustomer(await requireApi('/'), tenantId, brandId, bookingId, form),
  );
}

export async function cancelBookingAction(
  tenantId: string,
  brandId: string,
  bookingId: string,
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  return finish(
    await booking.cancelBooking(await requireApi('/'), tenantId, brandId, bookingId, form),
  );
}
