import { z } from 'zod';
import { field } from '../actions/form-state';
import { bangkokTimestamp, parseDate, timeToMinutes } from './time';

/** Booking forms (ADR 0032): every field validated here, again by the API, again in the module. */

export const AUDIENCES = ['b2c', 'b2b'] as const;
export const CANCELLATION_REASONS = [
  'customer_request',
  'customer_unreachable',
  'provider_unavailable',
  'emergency',
  'duplicate',
  'other',
] as const;
export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;

const checkbox = (form: FormData, name: string): boolean => form.get(name) === 'on';

const minutes = (label: string, min: number, max: number) =>
  z.coerce
    .number({ error: `${label}ต้องเป็นตัวเลข` })
    .int(`${label}ต้องเป็นจำนวนเต็ม`)
    .min(min, `${label}ต้องอยู่ระหว่าง ${String(min)}–${String(max)} นาที`)
    .max(max, `${label}ต้องอยู่ระหว่าง ${String(min)}–${String(max)} นาที`)
    .multipleOf(5, `${label}ต้องเป็นทีละ 5 นาที`);

/** Baht as typed (`3500`, `3,500.50`) to satang, without floating point. */
const priceMinor = z
  .string()
  .trim()
  .transform((value) => value.replaceAll(',', ''))
  .refine((value) => /^\d{1,9}(\.\d{1,2})?$/.test(value), 'ราคาต้องเป็นตัวเลข ทศนิยมไม่เกิน 2 ตำแหน่ง')
  .transform((value) => {
    const [whole = '0', fraction = ''] = value.split('.');
    return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  });

const serviceForm = z.object({
  name: z.string().trim().min(1, 'กรุณากรอกชื่อบริการ').max(200, 'ชื่อบริการยาวได้ไม่เกิน 200 ตัวอักษร'),
  durationMinutes: minutes('ระยะเวลา', 5, 720),
  bufferMinutes: minutes('เวลาเตรียม/เก็บของ', 0, 240),
  priceMinor,
  audience: z.enum(AUDIENCES, { error: 'กรุณาเลือกกลุ่มลูกค้า' }),
  active: z.boolean(),
});

export function parseServiceForm(form: FormData): ReturnType<typeof serviceForm.safeParse> {
  return serviceForm.safeParse({
    name: field(form, 'name'),
    durationMinutes: field(form, 'durationMinutes'),
    bufferMinutes: field(form, 'bufferMinutes') === '' ? '0' : field(form, 'bufferMinutes'),
    priceMinor: field(form, 'price'),
    audience: field(form, 'audience'),
    active: checkbox(form, 'active'),
  });
}

const areaForm = z.object({
  name: z.string().trim().min(1, 'กรุณากรอกชื่อพื้นที่').max(100, 'ชื่อพื้นที่ยาวได้ไม่เกิน 100 ตัวอักษร'),
  travelMinutes: minutes('เวลาเดินทาง', 0, 240),
  active: z.boolean(),
});

export function parseAreaForm(form: FormData): ReturnType<typeof areaForm.safeParse> {
  return areaForm.safeParse({
    name: field(form, 'name'),
    travelMinutes: field(form, 'travelMinutes'),
    active: checkbox(form, 'active'),
  });
}

const providerForm = z.object({
  displayName: z.string().trim().min(1, 'กรุณากรอกชื่อผู้ให้บริการ').max(100, 'ชื่อยาวได้ไม่เกิน 100 ตัวอักษร'),
  active: z.boolean(),
  serviceIds: z.array(z.uuid({ error: 'บริการที่เลือกไม่ถูกต้อง' })).max(50),
});

export function parseProviderForm(form: FormData): ReturnType<typeof providerForm.safeParse> {
  return providerForm.safeParse({
    displayName: field(form, 'displayName'),
    active: checkbox(form, 'active'),
    serviceIds: form.getAll('serviceIds').filter((value) => typeof value === 'string'),
  });
}

export interface WeeklyWindowInput {
  readonly weekday: number;
  readonly startMinute: number;
  readonly endMinute: number;
}

type Parsed<T> =
  | { readonly success: true; readonly data: T }
  | { readonly success: false; readonly error: z.ZodError };

const failure = (path: string, message: string): Parsed<never> => ({
  success: false,
  error: new z.ZodError([{ code: 'custom', path: [path], message, input: undefined }]),
});

/**
 * One working window per weekday (`start-1` … `end-7`, `HH:MM`, blank for a day off). The API
 * accepts several windows a day; the Console offers one, which covers client #1's providers.
 */
export function parseWeeklyHoursForm(form: FormData): Parsed<readonly WeeklyWindowInput[]> {
  const windows: WeeklyWindowInput[] = [];
  for (const weekday of WEEKDAYS) {
    const start = field(form, `start-${String(weekday)}`).trim();
    const end = field(form, `end-${String(weekday)}`).trim();
    if (start === '' && end === '') continue;
    const startMinute = timeToMinutes(start);
    const endMinute = timeToMinutes(end);
    if (startMinute === undefined || endMinute === undefined) {
      return failure(
        `start-${String(weekday)}`,
        'กรอกทั้งเวลาเริ่มและเวลาเลิก (เช่น 09:00 และ 18:00) หรือเว้นว่างทั้งคู่',
      );
    }
    if (startMinute >= endMinute) {
      return failure(`start-${String(weekday)}`, 'เวลาเลิกต้องหลังเวลาเริ่ม');
    }
    if (startMinute % 5 !== 0 || endMinute % 5 !== 0) {
      return failure(`start-${String(weekday)}`, 'เวลาต้องเป็นทีละ 5 นาที');
    }
    windows.push({ weekday, startMinute, endMinute });
  }
  return { success: true, data: windows };
}

export interface TimeOffInput {
  readonly startsAt: string;
  readonly endsAt: string;
  readonly note?: string;
}

/** An absence from a Bangkok date and time to another. */
export function parseTimeOffForm(form: FormData): Parsed<TimeOffInput> {
  const startDate = parseDate(field(form, 'startDate'));
  const endDate = parseDate(field(form, 'endDate'));
  const startTime = field(form, 'startTime') === '' ? '00:00' : field(form, 'startTime');
  const endTime = field(form, 'endTime') === '' ? '00:00' : field(form, 'endTime');
  if (startDate === undefined || timeToMinutes(startTime) === undefined) {
    return failure('startDate', 'กรุณาเลือกวันและเวลาเริ่ม');
  }
  if (endDate === undefined || timeToMinutes(endTime) === undefined) {
    return failure('endDate', 'กรุณาเลือกวันและเวลาสิ้นสุด');
  }
  const startsAt = bangkokTimestamp(startDate, startTime);
  const endsAt = bangkokTimestamp(endDate, endTime);
  if (Date.parse(endsAt) <= Date.parse(startsAt)) {
    return failure('endDate', 'เวลาสิ้นสุดต้องหลังเวลาเริ่ม');
  }
  const note = field(form, 'note').trim();
  if (note.length > 200) return failure('note', 'หมายเหตุยาวได้ไม่เกิน 200 ตัวอักษร');
  return { success: true, data: { startsAt, endsAt, ...(note !== '' && { note }) } };
}

const settingsForm = z.object({
  lateCancellationHours: z.coerce
    .number({ error: 'กรุณากรอกจำนวนชั่วโมง' })
    .int('จำนวนชั่วโมงต้องเป็นจำนวนเต็ม')
    .min(0, 'จำนวนชั่วโมงต้องอยู่ระหว่าง 0–720')
    .max(720, 'จำนวนชั่วโมงต้องอยู่ระหว่าง 0–720'),
});

export function parseSettingsForm(form: FormData): ReturnType<typeof settingsForm.safeParse> {
  return settingsForm.safeParse({ lateCancellationHours: field(form, 'lateCancellationHours') });
}

const optionalText = (max: number, message: string) =>
  z
    .string()
    .trim()
    .max(max, message)
    .transform((value) => (value === '' ? undefined : value));

const customerFields = z.object({
  name: z.string().trim().max(200, 'ชื่อยาวได้ไม่เกิน 200 ตัวอักษร'),
  phone: optionalText(30, 'เบอร์โทรยาวเกินไป'),
  lineId: optionalText(60, 'LINE ID ยาวเกินไป'),
  address: optionalText(1000, 'ที่อยู่ยาวได้ไม่เกิน 1,000 ตัวอักษร'),
});

export interface CustomerInput {
  readonly name: string;
  readonly phone?: string;
  readonly lineId?: string;
  readonly address?: string;
}

function customerFrom(data: z.output<typeof customerFields>): CustomerInput | undefined {
  if (data.name === '') return undefined;
  return {
    name: data.name,
    ...(data.phone !== undefined && { phone: data.phone }),
    ...(data.lineId !== undefined && { lineId: data.lineId }),
    ...(data.address !== undefined && { address: data.address }),
  };
}

function readCustomerFields(form: FormData): ReturnType<typeof customerFields.safeParse> {
  return customerFields.safeParse({
    name: field(form, 'name'),
    phone: field(form, 'phone'),
    lineId: field(form, 'lineId'),
    address: field(form, 'address'),
  });
}

const contactRequired = (customer: CustomerInput): boolean =>
  customer.phone !== undefined || customer.lineId !== undefined;

/** The customer to add before confirming a booking that has none. */
export function parseCustomerForm(form: FormData): Parsed<CustomerInput> {
  const parsed = readCustomerFields(form);
  if (!parsed.success) return parsed;
  const customer = customerFrom(parsed.data);
  if (customer === undefined) return failure('name', 'กรุณากรอกชื่อลูกค้า');
  if (!contactRequired(customer)) return failure('phone', 'กรุณากรอกเบอร์โทรหรือ LINE ID');
  return { success: true, data: customer };
}

export interface NewBookingInput {
  readonly serviceId: string;
  readonly areaId: string;
  readonly providerId: string;
  readonly startsAt: string;
  readonly notes?: string;
  readonly customer?: CustomerInput;
  readonly confirmNow: boolean;
}

const slotValue = /^([0-9a-f-]{36})\|(\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:\d{2}))$/i;

/**
 * The slot picked (`providerId|startsAt`, as the slot list renders it), optional notes and an
 * optional customer. Confirming straight away needs the customer (a provider is never sent to an
 * unknown home, ACTION_PLAN §3.3).
 */
export function parseNewBookingForm(form: FormData): Parsed<NewBookingInput> {
  const ids = z.object({ serviceId: z.uuid(), areaId: z.uuid() }).safeParse({
    serviceId: field(form, 'serviceId'),
    areaId: field(form, 'areaId'),
  });
  if (!ids.success) return failure('slot', 'กรุณาเลือกบริการและพื้นที่ใหม่');
  const slot = slotValue.exec(field(form, 'slot'));
  if (slot === null) return failure('slot', 'กรุณาเลือกเวลาที่ว่าง');
  const notes = field(form, 'notes').trim();
  if (notes.length > 2000) return failure('notes', 'หมายเหตุยาวได้ไม่เกิน 2,000 ตัวอักษร');
  const fields = readCustomerFields(form);
  if (!fields.success) return fields;
  const customer = customerFrom(fields.data);
  if (customer !== undefined && !contactRequired(customer)) {
    return failure('phone', 'กรุณากรอกเบอร์โทรหรือ LINE ID ของลูกค้า');
  }
  const confirmNow = checkbox(form, 'confirmNow');
  if (confirmNow && customer === undefined) {
    return failure('name', 'ต้องมีข้อมูลลูกค้าก่อนยืนยันการจอง');
  }
  return {
    success: true,
    data: {
      ...ids.data,
      providerId: (slot[1] ?? '').toLowerCase(),
      startsAt: slot[2] ?? '',
      ...(notes !== '' && { notes }),
      ...(customer !== undefined && { customer }),
      confirmNow,
    },
  };
}

const cancelForm = z.object({
  reason: z.enum(CANCELLATION_REASONS, { error: 'กรุณาเลือกเหตุผลที่ยกเลิก' }),
});

export function parseCancelForm(form: FormData): ReturnType<typeof cancelForm.safeParse> {
  return cancelForm.safeParse({ reason: field(form, 'reason') });
}
