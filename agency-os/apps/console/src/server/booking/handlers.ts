import type { ApiClient } from '../api/client';
import { ApiProblem, problemMessage } from '../api/problem';
import { attempt, invalidForm, type FormState } from '../actions/form-state';
import type { Outcome } from '../actions/handlers';
import { id } from '../actions/inputs';
import {
  parseAreaForm,
  parseCancelForm,
  parseCustomerForm,
  parseNewBookingForm,
  parseProviderForm,
  parseServiceForm,
  parseSettingsForm,
  parseTimeOffForm,
  parseWeeklyHoursForm,
} from './inputs';

/**
 * The work behind the booking Server Actions, free of Next.js so it can be tested directly. Every
 * handler validates all of its inputs, ids included (a Server Action is a public POST endpoint).
 */

const BAD_REFERENCE: Outcome = {
  state: { status: 'error', message: 'รหัสอ้างอิงไม่ถูกต้อง กรุณารีเฟรชหน้าแล้วลองใหม่' },
};

const SLOT_TAKEN = 'เวลานี้ถูกจองไปแล้วหรือไม่ว่างแล้ว กรุณาเลือกเวลาอื่น';

function ids(...values: readonly unknown[]): readonly string[] | undefined {
  const parsed: string[] = [];
  for (const value of values) {
    const result = id.safeParse(value);
    if (!result.success) return undefined;
    parsed.push(result.data);
  }
  return parsed;
}

export function bookingPath(tenantId: string, brandId: string): string {
  return `/t/${tenantId}/brands/${brandId}/booking`;
}

/** Like {@link attempt}, but a conflict on a booking means the slot was taken. */
async function attemptBooking(call: () => Promise<void>, success: string): Promise<FormState> {
  try {
    await call();
    return { status: 'success', message: success };
  } catch (error) {
    if (error instanceof ApiProblem) {
      return {
        status: 'error',
        message: error.code === 'CONFLICT' ? SLOT_TAKEN : problemMessage(error),
      };
    }
    return { status: 'error', message: 'ไม่สามารถติดต่อระบบได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง' };
  }
}

export async function saveService(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  rawServiceId: unknown,
  form: FormData,
): Promise<Outcome> {
  const checked = ids(rawTenantId, rawBrandId);
  const serviceId = rawServiceId === undefined ? undefined : ids(rawServiceId)?.[0];
  if (checked === undefined || (rawServiceId !== undefined && serviceId === undefined)) {
    return BAD_REFERENCE;
  }
  const [tenantId = '', brandId = ''] = checked;
  const input = parseServiceForm(form);
  if (!input.success) return { state: invalidForm(input.error) };
  const state = await attempt(
    async () => {
      await api.saveService(tenantId, brandId, { ...input.data, currency: 'THB' }, serviceId);
    },
    serviceId === undefined ? `เพิ่มบริการ "${input.data.name}" แล้ว` : 'บันทึกบริการแล้ว',
  );
  return { state, revalidate: `${bookingPath(tenantId, brandId)}/catalogue` };
}

export async function saveArea(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  rawAreaId: unknown,
  form: FormData,
): Promise<Outcome> {
  const checked = ids(rawTenantId, rawBrandId);
  const areaId = rawAreaId === undefined ? undefined : ids(rawAreaId)?.[0];
  if (checked === undefined || (rawAreaId !== undefined && areaId === undefined)) {
    return BAD_REFERENCE;
  }
  const [tenantId = '', brandId = ''] = checked;
  const input = parseAreaForm(form);
  if (!input.success) return { state: invalidForm(input.error) };
  const state = await attempt(
    async () => {
      await api.saveArea(tenantId, brandId, input.data, areaId);
    },
    areaId === undefined ? `เพิ่มพื้นที่ "${input.data.name}" แล้ว` : 'บันทึกพื้นที่แล้ว',
  );
  return { state, revalidate: `${bookingPath(tenantId, brandId)}/catalogue` };
}

export async function saveProvider(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  rawProviderId: unknown,
  form: FormData,
): Promise<Outcome> {
  const checked = ids(rawTenantId, rawBrandId);
  const providerId = rawProviderId === undefined ? undefined : ids(rawProviderId)?.[0];
  if (checked === undefined || (rawProviderId !== undefined && providerId === undefined)) {
    return BAD_REFERENCE;
  }
  const [tenantId = '', brandId = ''] = checked;
  const input = parseProviderForm(form);
  if (!input.success) return { state: invalidForm(input.error) };
  const state = await attempt(
    async () => {
      await api.saveProvider(tenantId, brandId, input.data, providerId);
    },
    providerId === undefined
      ? `เพิ่มผู้ให้บริการ "${input.data.displayName}" แล้ว ตั้งเวลาทำงานต่อได้เลย`
      : 'บันทึกผู้ให้บริการแล้ว',
  );
  return { state, revalidate: `${bookingPath(tenantId, brandId)}/catalogue` };
}

export async function saveWeeklyHours(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  rawProviderId: unknown,
  form: FormData,
): Promise<Outcome> {
  const checked = ids(rawTenantId, rawBrandId, rawProviderId);
  if (checked === undefined) return BAD_REFERENCE;
  const [tenantId = '', brandId = '', providerId = ''] = checked;
  const input = parseWeeklyHoursForm(form);
  if (!input.success) return { state: invalidForm(input.error) };
  const state = await attempt(async () => {
    await api.replaceWeeklyHours(tenantId, brandId, providerId, input.data);
  }, 'บันทึกเวลาทำงานแล้ว');
  return { state, revalidate: `${bookingPath(tenantId, brandId)}/providers/${providerId}` };
}

export async function addTimeOff(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  rawProviderId: unknown,
  form: FormData,
): Promise<Outcome> {
  const checked = ids(rawTenantId, rawBrandId, rawProviderId);
  if (checked === undefined) return BAD_REFERENCE;
  const [tenantId = '', brandId = '', providerId = ''] = checked;
  const input = parseTimeOffForm(form);
  if (!input.success) return { state: invalidForm(input.error) };
  const state = await attempt(async () => {
    await api.addTimeOff(tenantId, brandId, providerId, input.data);
  }, 'เพิ่มวันหยุดแล้ว ช่วงนี้จะไม่มีเวลาว่างให้จอง');
  return { state, revalidate: `${bookingPath(tenantId, brandId)}/providers/${providerId}` };
}

export async function removeTimeOff(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  rawProviderId: unknown,
  rawTimeOffId: unknown,
): Promise<Outcome> {
  const checked = ids(rawTenantId, rawBrandId, rawProviderId, rawTimeOffId);
  if (checked === undefined) return BAD_REFERENCE;
  const [tenantId = '', brandId = '', providerId = '', timeOffId = ''] = checked;
  const state = await attempt(async () => {
    await api.removeTimeOff(tenantId, brandId, providerId, timeOffId);
  }, 'ลบวันหยุดแล้ว');
  return { state, revalidate: `${bookingPath(tenantId, brandId)}/providers/${providerId}` };
}

export async function saveBookingSettings(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  form: FormData,
): Promise<Outcome> {
  const checked = ids(rawTenantId, rawBrandId);
  if (checked === undefined) return BAD_REFERENCE;
  const [tenantId = '', brandId = ''] = checked;
  const input = parseSettingsForm(form);
  if (!input.success) return { state: invalidForm(input.error) };
  const state = await attempt(async () => {
    await api.updateBookingSettings(tenantId, brandId, input.data);
  }, 'บันทึกนโยบายการยกเลิกแล้ว');
  return { state, revalidate: `${bookingPath(tenantId, brandId)}/catalogue` };
}

/**
 * Books the chosen slot: adds the customer first when one was entered (their data is sealed by
 * the API), requests the booking, and confirms it when asked. A taken slot is reported as such.
 */
export async function createBooking(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  form: FormData,
): Promise<Outcome> {
  const checked = ids(rawTenantId, rawBrandId);
  if (checked === undefined) return BAD_REFERENCE;
  const [tenantId = '', brandId = ''] = checked;
  const input = parseNewBookingForm(form);
  if (!input.success) return { state: invalidForm(input.error) };
  const { customer, confirmNow, ...slot } = input.data;
  const state = await attemptBooking(
    async () => {
      const customerId =
        customer === undefined
          ? undefined
          : (await api.createCustomer(tenantId, brandId, customer)).id;
      const booking = await api.requestBooking(tenantId, brandId, {
        ...slot,
        ...(customerId !== undefined && { customerId }),
      });
      if (confirmNow) await api.confirmBooking(tenantId, brandId, booking.id);
    },
    confirmNow ? 'จองและยืนยันแล้ว' : 'สร้างคำขอจองแล้ว รอยืนยันในรายการจอง',
  );
  const path = bookingPath(tenantId, brandId);
  return state.status === 'success'
    ? { state, revalidate: path, redirectTo: path }
    : { state, revalidate: path };
}

export type BookingMove = 'confirm' | 'complete' | 'no_show';

const MOVED: Readonly<Record<BookingMove, string>> = {
  confirm: 'ยืนยันการจองแล้ว',
  complete: 'บันทึกว่าให้บริการแล้ว',
  no_show: 'บันทึกว่าลูกค้าไม่มาตามนัดแล้ว',
};

export async function moveBooking(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  rawBookingId: unknown,
  rawMove: unknown,
): Promise<Outcome> {
  const checked = ids(rawTenantId, rawBrandId, rawBookingId);
  if (
    checked === undefined ||
    (rawMove !== 'confirm' && rawMove !== 'complete' && rawMove !== 'no_show')
  ) {
    return BAD_REFERENCE;
  }
  const [tenantId = '', brandId = '', bookingId = ''] = checked;
  const call: Readonly<Record<BookingMove, () => Promise<void>>> = {
    confirm: () => api.confirmBooking(tenantId, brandId, bookingId),
    complete: () => api.completeBooking(tenantId, brandId, bookingId),
    no_show: () => api.markNoShow(tenantId, brandId, bookingId),
  };
  const state = await attempt(call[rawMove], MOVED[rawMove]);
  return { state, revalidate: bookingPath(tenantId, brandId) };
}

/** Adds the customer a request lacks and confirms it, in that order. */
export async function confirmWithCustomer(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  rawBookingId: unknown,
  form: FormData,
): Promise<Outcome> {
  const checked = ids(rawTenantId, rawBrandId, rawBookingId);
  if (checked === undefined) return BAD_REFERENCE;
  const [tenantId = '', brandId = '', bookingId = ''] = checked;
  const input = parseCustomerForm(form);
  if (!input.success) return { state: invalidForm(input.error) };
  const state = await attempt(async () => {
    const { id: customerId } = await api.createCustomer(tenantId, brandId, input.data);
    await api.confirmBooking(tenantId, brandId, bookingId, customerId);
  }, 'เพิ่มลูกค้าและยืนยันการจองแล้ว');
  return { state, revalidate: bookingPath(tenantId, brandId) };
}

export async function cancelBooking(
  api: ApiClient,
  rawTenantId: unknown,
  rawBrandId: unknown,
  rawBookingId: unknown,
  form: FormData,
): Promise<Outcome> {
  const checked = ids(rawTenantId, rawBrandId, rawBookingId);
  if (checked === undefined) return BAD_REFERENCE;
  const [tenantId = '', brandId = '', bookingId = ''] = checked;
  const input = parseCancelForm(form);
  if (!input.success) return { state: invalidForm(input.error) };
  const state = await attempt(async () => {
    await api.cancelBooking(tenantId, brandId, bookingId, input.data.reason);
  }, 'ยกเลิกการจองแล้ว');
  return { state, revalidate: bookingPath(tenantId, brandId) };
}
