'use client';

import type { ReactNode } from 'react';
import type { FormState } from '../../server/actions/form-state';
import type {
  BookableService,
  BookingProvider,
  BookingSettings,
  FreeSlot,
  ServiceArea,
  WeeklyWindow,
} from '../../server/api/client';
import { minutesToTime } from '../../server/booking/time';
import { Button, describedBy, Field, INPUT_CLASS } from '../components';
import { formatTime } from '../format';
import { audienceLabel, cancellationReasonLabel, weekdayLabel } from '../labels';
import { FormNotice } from './form-notice';
import { fieldError, useActionForm, type FormAction } from './use-action-form';

/** Booking forms (ADR 0032). The server re-validates everything; these only collect input. */

const AUDIENCES = ['b2c', 'b2b'] as const;
const REASONS = [
  'customer_request',
  'customer_unreachable',
  'provider_unavailable',
  'emergency',
  'duplicate',
  'other',
] as const;
const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;

function TextField({
  id,
  name,
  label,
  hint,
  state,
  defaultValue,
  type = 'text',
  inputMode,
  maxLength,
}: {
  readonly id: string;
  readonly name: string;
  readonly label: string;
  readonly hint?: string;
  readonly state: { readonly status: string };
  readonly defaultValue?: string;
  readonly type?: string;
  readonly inputMode?: 'numeric' | 'decimal' | 'tel';
  readonly maxLength?: number;
}): ReactNode {
  const error = fieldError(state, name);
  return (
    <Field id={id} label={label} error={error} {...(hint === undefined ? {} : { hint })}>
      <input
        id={id}
        name={name}
        type={type}
        defaultValue={defaultValue}
        inputMode={inputMode}
        maxLength={maxLength}
        className={INPUT_CLASS}
        {...describedBy(id, error)}
      />
    </Field>
  );
}

function ActiveBox({
  id,
  defaultChecked,
}: {
  readonly id: string;
  readonly defaultChecked: boolean;
}) {
  return (
    <label htmlFor={id} className="flex items-center gap-2 text-sm text-slate-800">
      <input id={id} name="active" type="checkbox" defaultChecked={defaultChecked} />
      เปิดให้จอง
    </label>
  );
}

/** A bookable service: name, duration, buffer, price in baht (sent as satang), audience. */
export function ServiceForm({
  action,
  service,
  idPrefix,
  submitLabel,
}: {
  readonly action: FormAction<FormState>;
  readonly service?: BookableService;
  readonly idPrefix: string;
  readonly submitLabel: string;
}): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(
    action,
    undefined,
    service === undefined ? 'success' : null,
  );
  const audienceId = `${idPrefix}-audience`;
  return (
    <form ref={formRef} onSubmit={onSubmit} className="space-y-3" noValidate>
      <TextField
        id={`${idPrefix}-name`}
        name="name"
        label="ชื่อบริการ"
        state={state}
        maxLength={200}
        {...(service !== undefined && { defaultValue: service.name })}
      />
      <div className="grid grid-cols-2 gap-3">
        <TextField
          id={`${idPrefix}-duration`}
          name="durationMinutes"
          label="ระยะเวลา (นาที)"
          inputMode="numeric"
          state={state}
          defaultValue={String(service?.durationMinutes ?? 60)}
        />
        <TextField
          id={`${idPrefix}-buffer`}
          name="bufferMinutes"
          label="เตรียม/เก็บของ (นาที)"
          inputMode="numeric"
          state={state}
          defaultValue={String(service?.bufferMinutes ?? 15)}
        />
      </div>
      <TextField
        id={`${idPrefix}-price`}
        name="price"
        label="ราคา (บาท)"
        inputMode="decimal"
        state={state}
        {...(service !== undefined && { defaultValue: (service.priceMinor / 100).toFixed(2) })}
      />
      <Field id={audienceId} label="กลุ่มลูกค้า" error={fieldError(state, 'audience')}>
        <select
          id={audienceId}
          name="audience"
          defaultValue={service?.audience ?? 'b2c'}
          className={INPUT_CLASS}
        >
          {AUDIENCES.map((audience) => (
            <option key={audience} value={audience}>
              {audienceLabel(audience)}
            </option>
          ))}
        </select>
      </Field>
      <ActiveBox id={`${idPrefix}-active`} defaultChecked={service?.active ?? true} />
      <FormNotice state={state} />
      <Button type="submit" disabled={pending}>
        {pending ? 'กำลังบันทึก…' : submitLabel}
      </Button>
    </form>
  );
}

/** A service area and the one-way travel time to it. */
export function AreaForm({
  action,
  area,
  idPrefix,
  submitLabel,
}: {
  readonly action: FormAction<FormState>;
  readonly area?: ServiceArea;
  readonly idPrefix: string;
  readonly submitLabel: string;
}): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(
    action,
    undefined,
    area === undefined ? 'success' : null,
  );
  return (
    <form ref={formRef} onSubmit={onSubmit} className="space-y-3" noValidate>
      <TextField
        id={`${idPrefix}-name`}
        name="name"
        label="ชื่อพื้นที่"
        hint="เช่น สาทร, ทองหล่อ, บางนา"
        state={state}
        maxLength={100}
        {...(area !== undefined && { defaultValue: area.name })}
      />
      <TextField
        id={`${idPrefix}-travel`}
        name="travelMinutes"
        label="เวลาเดินทางไป (นาที)"
        hint="ระบบกันเวลานี้ไว้ทั้งก่อนและหลัง session"
        inputMode="numeric"
        state={state}
        defaultValue={String(area?.travelMinutes ?? 30)}
      />
      <ActiveBox id={`${idPrefix}-active`} defaultChecked={area?.active ?? true} />
      <FormNotice state={state} />
      <Button type="submit" disabled={pending}>
        {pending ? 'กำลังบันทึก…' : submitLabel}
      </Button>
    </form>
  );
}

/** A provider (practitioner) and the services they deliver. */
export function ProviderForm({
  action,
  provider,
  services,
  idPrefix,
  submitLabel,
}: {
  readonly action: FormAction<FormState>;
  readonly provider?: BookingProvider;
  readonly services: readonly BookableService[];
  readonly idPrefix: string;
  readonly submitLabel: string;
}): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(
    action,
    undefined,
    provider === undefined ? 'success' : null,
  );
  return (
    <form ref={formRef} onSubmit={onSubmit} className="space-y-3" noValidate>
      <TextField
        id={`${idPrefix}-name`}
        name="displayName"
        label="ชื่อผู้ให้บริการ"
        state={state}
        maxLength={100}
        {...(provider !== undefined && { defaultValue: provider.displayName })}
      />
      <fieldset className="space-y-1">
        <legend className="text-sm font-medium text-slate-800">บริการที่ทำได้</legend>
        {services.length === 0 ? (
          <p className="text-xs text-slate-500">ยังไม่มีบริการ เพิ่มบริการก่อน</p>
        ) : (
          services.map((service) => (
            <label key={service.id} className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                name="serviceIds"
                value={service.id}
                defaultChecked={provider?.serviceIds.includes(service.id) ?? false}
              />
              {service.name}
            </label>
          ))
        )}
      </fieldset>
      <ActiveBox id={`${idPrefix}-active`} defaultChecked={provider?.active ?? true} />
      <FormNotice state={state} />
      <Button type="submit" disabled={pending}>
        {pending ? 'กำลังบันทึก…' : submitLabel}
      </Button>
    </form>
  );
}

/** A provider's week: one window per day, blank for a day off (Bangkok time). */
export function WeeklyHoursForm({
  action,
  windows,
}: {
  readonly action: FormAction<FormState>;
  readonly windows: readonly WeeklyWindow[];
}): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action, undefined, null);
  return (
    <form ref={formRef} onSubmit={onSubmit} className="space-y-2" noValidate>
      {WEEKDAYS.map((weekday) => {
        const window = windows.find((candidate) => candidate.weekday === weekday);
        const error = fieldError(state, `start-${String(weekday)}`);
        const startId = `start-${String(weekday)}`;
        return (
          <div key={weekday} className="grid grid-cols-[6rem_1fr_1fr] items-center gap-2">
            <span className="text-sm text-slate-700">{weekdayLabel(weekday)}</span>
            <input
              id={startId}
              name={startId}
              type="time"
              step={300}
              aria-label={`เริ่มงานวัน${weekdayLabel(weekday)}`}
              defaultValue={window === undefined ? '' : minutesToTime(window.startMinute)}
              className={INPUT_CLASS}
              {...describedBy(startId, error)}
            />
            <input
              name={`end-${String(weekday)}`}
              type="time"
              step={300}
              aria-label={`เลิกงานวัน${weekdayLabel(weekday)}`}
              defaultValue={window === undefined ? '' : minutesToTime(window.endMinute)}
              className={INPUT_CLASS}
            />
            {error === undefined ? null : (
              <p id={`${startId}-error`} className="col-span-3 text-xs text-red-700">
                {error}
              </p>
            )}
          </div>
        );
      })}
      <FormNotice state={state} />
      <Button type="submit" disabled={pending}>
        {pending ? 'กำลังบันทึก…' : 'บันทึกเวลาทำงาน'}
      </Button>
    </form>
  );
}

/** An absence: from a Bangkok date and time to another. */
export function TimeOffForm({ action }: { readonly action: FormAction<FormState> }): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action);
  return (
    <form ref={formRef} onSubmit={onSubmit} className="space-y-3" noValidate>
      <div className="grid grid-cols-2 gap-3">
        <TextField
          id="time-off-start-date"
          name="startDate"
          label="ตั้งแต่วันที่"
          type="date"
          state={state}
        />
        <TextField
          id="time-off-start-time"
          name="startTime"
          label="เวลา"
          type="time"
          state={state}
        />
        <TextField id="time-off-end-date" name="endDate" label="ถึงวันที่" type="date" state={state} />
        <TextField id="time-off-end-time" name="endTime" label="เวลา" type="time" state={state} />
      </div>
      <TextField
        id="time-off-note"
        name="note"
        label="หมายเหตุ (ไม่บังคับ)"
        maxLength={200}
        state={state}
      />
      <FormNotice state={state} />
      <Button type="submit" disabled={pending}>
        {pending ? 'กำลังบันทึก…' : 'เพิ่มวันหยุด'}
      </Button>
    </form>
  );
}

/** The brand's cancellation policy. */
export function BookingSettingsForm({
  action,
  settings,
}: {
  readonly action: FormAction<FormState>;
  readonly settings: BookingSettings;
}): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action, undefined, null);
  return (
    <form ref={formRef} onSubmit={onSubmit} className="space-y-3" noValidate>
      <TextField
        id="late-cancellation-hours"
        name="lateCancellationHours"
        label="ยกเลิกช้า ถ้ายกเลิกก่อนเวลานัดไม่ถึง (ชั่วโมง)"
        hint="0 = ไม่นับว่าช้าเลย การยกเลิกช้าจะถูกทำเครื่องหมายไว้ให้ทีมเห็น"
        inputMode="numeric"
        state={state}
        defaultValue={String(settings.lateCancellationHours)}
      />
      <FormNotice state={state} />
      <Button type="submit" disabled={pending}>
        {pending ? 'กำลังบันทึก…' : 'บันทึกนโยบาย'}
      </Button>
    </form>
  );
}

function CustomerFields({
  state,
  idPrefix,
}: {
  readonly state: { readonly status: string };
  readonly idPrefix: string;
}): ReactNode {
  return (
    <>
      <TextField id={`${idPrefix}-name`} name="name" label="ชื่อลูกค้า" maxLength={200} state={state} />
      <div className="grid grid-cols-2 gap-3">
        <TextField
          id={`${idPrefix}-phone`}
          name="phone"
          label="เบอร์โทร"
          type="tel"
          inputMode="tel"
          maxLength={30}
          state={state}
        />
        <TextField
          id={`${idPrefix}-line`}
          name="lineId"
          label="LINE ID"
          maxLength={60}
          state={state}
        />
      </div>
      <Field
        id={`${idPrefix}-address`}
        label="ที่อยู่สำหรับ session ที่บ้าน"
        error={fieldError(state, 'address')}
      >
        <textarea
          id={`${idPrefix}-address`}
          name="address"
          rows={2}
          maxLength={1000}
          className={INPUT_CLASS}
          {...describedBy(`${idPrefix}-address`, fieldError(state, 'address'))}
        />
      </Field>
      <p className="text-xs text-slate-500">
        ข้อมูลลูกค้าถูกเข้ารหัสก่อนเก็บ และเปิดดูได้เฉพาะผู้มีสิทธิ์ ทุกครั้งที่เปิดดูจะถูกบันทึกไว้
      </p>
    </>
  );
}

/** Pick a free slot, optionally add the customer, and request (or book and confirm) it. */
export function NewBookingForm({
  action,
  serviceId,
  areaId,
  slots,
  providerNames,
}: {
  readonly action: FormAction<FormState>;
  readonly serviceId: string;
  readonly areaId: string;
  readonly slots: readonly FreeSlot[];
  readonly providerNames: Readonly<Record<string, string>>;
}): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action);
  const slotError = fieldError(state, 'slot');
  return (
    <form ref={formRef} onSubmit={onSubmit} className="space-y-4" noValidate>
      <input type="hidden" name="serviceId" value={serviceId} />
      <input type="hidden" name="areaId" value={areaId} />
      <fieldset
        className="space-y-2"
        aria-describedby={slotError === undefined ? undefined : 'slot-error'}
      >
        <legend className="text-sm font-medium text-slate-800">เวลาที่ว่าง</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {slots.map((slot) => {
            const value = `${slot.providerId}|${slot.startsAt}`;
            return (
              <label
                key={value}
                className="flex items-center gap-2 rounded-md border border-slate-200 px-2 py-1 text-sm"
              >
                <input type="radio" name="slot" value={value} />
                <span>
                  {formatTime(slot.startsAt)}–{formatTime(slot.endsAt)}
                  <span className="block text-xs text-slate-500">
                    {providerNames[slot.providerId] ?? 'ผู้ให้บริการ'}
                  </span>
                </span>
              </label>
            );
          })}
        </div>
        {slotError === undefined ? null : (
          <p id="slot-error" className="text-xs text-red-700">
            {slotError}
          </p>
        )}
      </fieldset>
      <CustomerFields state={state} idPrefix="new-booking" />
      <TextField
        id="new-booking-notes"
        name="notes"
        label="หมายเหตุ (ไม่บังคับ)"
        maxLength={2000}
        state={state}
      />
      <label htmlFor="confirm-now" className="flex items-center gap-2 text-sm text-slate-800">
        <input id="confirm-now" name="confirmNow" type="checkbox" />
        ยืนยันการจองทันที (ต้องมีข้อมูลลูกค้า)
      </label>
      <FormNotice state={state} />
      <Button type="submit" disabled={pending}>
        {pending ? 'กำลังจอง…' : 'จองเวลานี้'}
      </Button>
    </form>
  );
}

/** The customer a request lacks, then confirm it. */
export function ConfirmWithCustomerForm({
  action,
  idPrefix,
}: {
  readonly action: FormAction<FormState>;
  readonly idPrefix: string;
}): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action);
  return (
    <form ref={formRef} onSubmit={onSubmit} className="space-y-3" noValidate>
      <CustomerFields state={state} idPrefix={idPrefix} />
      <FormNotice state={state} />
      <Button type="submit" disabled={pending}>
        {pending ? 'กำลังยืนยัน…' : 'เพิ่มลูกค้าและยืนยัน'}
      </Button>
    </form>
  );
}

/** Cancel with a reason from the closed list. */
export function CancelBookingForm({
  action,
  idPrefix,
}: {
  readonly action: FormAction<FormState>;
  readonly idPrefix: string;
}): ReactNode {
  const { state, pending, formRef, onSubmit } = useActionForm(action);
  const reasonId = `${idPrefix}-reason`;
  return (
    <form ref={formRef} onSubmit={onSubmit} className="flex flex-wrap items-end gap-2" noValidate>
      <Field id={reasonId} label="เหตุผลที่ยกเลิก" error={fieldError(state, 'reason')}>
        <select id={reasonId} name="reason" defaultValue="" className={INPUT_CLASS}>
          <option value="" disabled>
            เลือกเหตุผล
          </option>
          {REASONS.map((reason) => (
            <option key={reason} value={reason}>
              {cancellationReasonLabel(reason)}
            </option>
          ))}
        </select>
      </Field>
      <Button type="submit" variant="danger" disabled={pending}>
        {pending ? 'กำลังยกเลิก…' : 'ยกเลิกการจอง'}
      </Button>
      <FormNotice state={state} />
    </form>
  );
}
