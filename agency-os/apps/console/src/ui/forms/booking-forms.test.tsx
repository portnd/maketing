// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FormState } from '../../server/actions/form-state';
import type { BookableService, BookingProvider, ServiceArea } from '../../server/api/client';
import {
  AreaForm,
  BookingSettingsForm,
  CancelBookingForm,
  ConfirmWithCustomerForm,
  NewBookingForm,
  ProviderForm,
  ServiceForm,
  TimeOffForm,
  WeeklyHoursForm,
} from './booking-forms';

afterEach(cleanup);

const S = '01938f3e-0000-7000-8000-000000000003';
const P = '01938f3e-0000-7000-8000-000000000004';
const A = '01938f3e-0000-7000-8000-000000000005';

type Seen = Record<string, FormDataEntryValue | FormDataEntryValue[]>;

function actionReturning(state: FormState) {
  const seen: Seen[] = [];
  const action = vi.fn((_previous: FormState, form: FormData) => {
    const entries: Seen = {};
    for (const key of new Set(form.keys())) {
      const values = form.getAll(key);
      entries[key] = values.length > 1 ? values : (values[0] ?? '');
    }
    seen.push(entries);
    return Promise.resolve(state);
  });
  return { action, seen };
}

const SUCCESS: FormState = { status: 'success', message: 'บันทึกแล้ว' };
const service: BookableService = {
  id: S,
  name: 'Sound bath',
  durationMinutes: 90,
  bufferMinutes: 15,
  priceMinor: 350_050,
  currency: 'THB',
  audience: 'b2b',
  active: false,
  createdAt: '2026-12-01T00:00:00.000Z',
};

describe('ServiceForm', () => {
  it('submits a new service with sensible defaults and clears after success', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning(SUCCESS);
    render(<ServiceForm action={action} idPrefix="new" submitLabel="เพิ่มบริการ" />);
    await user.type(screen.getByLabelText('ชื่อบริการ'), 'Sound bath');
    await user.type(screen.getByLabelText('ราคา (บาท)'), '3500');
    await user.click(screen.getByRole('button', { name: 'เพิ่มบริการ' }));
    expect(await screen.findByRole('status')).toHaveProperty('textContent', 'บันทึกแล้ว');
    expect(seen[0]).toEqual({
      name: 'Sound bath',
      durationMinutes: '60',
      bufferMinutes: '15',
      price: '3500',
      audience: 'b2c',
      active: 'on',
    });
    await waitFor(() => {
      expect(screen.getByLabelText<HTMLInputElement>('ชื่อบริการ').value).toBe('');
    });
  });

  it('prefills an existing service and keeps it after saving', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning(SUCCESS);
    render(<ServiceForm action={action} service={service} idPrefix="edit" submitLabel="บันทึก" />);
    expect(screen.getByLabelText<HTMLInputElement>('ราคา (บาท)').value).toBe('3500.50');
    await user.click(screen.getByRole('button', { name: 'บันทึก' }));
    await screen.findByRole('status');
    expect(seen[0]).toMatchObject({ name: 'Sound bath', audience: 'b2b', durationMinutes: '90' });
    expect(seen[0]).not.toHaveProperty('active');
    expect(screen.getByLabelText<HTMLInputElement>('ชื่อบริการ').value).toBe('Sound bath');
  });

  it('marks invalid fields', async () => {
    const user = userEvent.setup();
    const { action } = actionReturning({
      status: 'error',
      message: 'กรุณาตรวจสอบข้อมูลที่กรอก',
      fieldErrors: { name: 'กรุณากรอกชื่อบริการ' },
    });
    render(<ServiceForm action={action} idPrefix="new" submitLabel="เพิ่มบริการ" />);
    await user.click(screen.getByRole('button', { name: 'เพิ่มบริการ' }));
    await screen.findByRole('alert');
    expect(screen.getByLabelText('ชื่อบริการ').getAttribute('aria-invalid')).toBe('true');
  });
});

describe('AreaForm and ProviderForm', () => {
  it('submits an area', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning(SUCCESS);
    render(<AreaForm action={action} idPrefix="a" submitLabel="เพิ่มพื้นที่" />);
    await user.type(screen.getByLabelText('ชื่อพื้นที่'), 'Sathorn');
    await user.click(screen.getByRole('button', { name: 'เพิ่มพื้นที่' }));
    await screen.findByRole('status');
    expect(seen[0]).toEqual({ name: 'Sathorn', travelMinutes: '30', active: 'on' });
  });

  it('prefills an area', () => {
    const area: ServiceArea = {
      id: A,
      name: 'Thonglor',
      travelMinutes: 45,
      active: true,
      createdAt: '2026-12-01T00:00:00.000Z',
    };
    render(<AreaForm action={vi.fn()} area={area} idPrefix="e" submitLabel="บันทึก" />);
    expect(screen.getByLabelText<HTMLInputElement>('เวลาเดินทางไป (นาที)').value).toBe('45');
  });

  it('submits a provider with the ticked services', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning(SUCCESS);
    const provider: BookingProvider = {
      id: P,
      displayName: 'Ploy',
      active: true,
      serviceIds: [S],
      createdAt: '2026-12-01T00:00:00.000Z',
    };
    render(
      <ProviderForm
        action={action}
        provider={provider}
        services={[service, { ...service, id: A, name: 'Workshop' }]}
        idPrefix="p"
        submitLabel="บันทึก"
      />,
    );
    await user.click(screen.getByLabelText('Workshop'));
    await user.click(screen.getByRole('button', { name: 'บันทึก' }));
    await screen.findByRole('status');
    expect(seen[0]).toEqual({ displayName: 'Ploy', serviceIds: [S, A], active: 'on' });
  });

  it('says when there are no services to pick', () => {
    render(<ProviderForm action={vi.fn()} services={[]} idPrefix="p" submitLabel="เพิ่ม" />);
    expect(screen.getByText('ยังไม่มีบริการ เพิ่มบริการก่อน')).toBeTruthy();
  });
});

describe('WeeklyHoursForm', () => {
  it('shows the current week and submits every day', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning(SUCCESS);
    render(
      <WeeklyHoursForm
        action={action}
        windows={[{ weekday: 1, startMinute: 540, endMinute: 1080 }]}
      />,
    );
    expect(screen.getByLabelText<HTMLInputElement>('เริ่มงานวันจันทร์').value).toBe('09:00');
    expect(screen.getByLabelText<HTMLInputElement>('เลิกงานวันจันทร์').value).toBe('18:00');
    await user.click(screen.getByRole('button', { name: 'บันทึกเวลาทำงาน' }));
    await screen.findByRole('status');
    expect(seen[0]).toMatchObject({ 'start-1': '09:00', 'end-1': '18:00', 'start-7': '' });
  });

  it('shows a day’s error next to it', async () => {
    const user = userEvent.setup();
    const { action } = actionReturning({
      status: 'error',
      message: 'กรุณาตรวจสอบข้อมูลที่กรอก',
      fieldErrors: { 'start-3': 'เวลาเลิกต้องหลังเวลาเริ่ม' },
    });
    render(<WeeklyHoursForm action={action} windows={[]} />);
    await user.click(screen.getByRole('button', { name: 'บันทึกเวลาทำงาน' }));
    expect(await screen.findByText('เวลาเลิกต้องหลังเวลาเริ่ม')).toBeTruthy();
    expect(screen.getByLabelText('เริ่มงานวันพุธ').getAttribute('aria-invalid')).toBe('true');
  });
});

describe('TimeOffForm and BookingSettingsForm', () => {
  it('submits an absence', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning(SUCCESS);
    render(<TimeOffForm action={action} />);
    await user.type(screen.getByLabelText('หมายเหตุ (ไม่บังคับ)'), 'Holiday');
    await user.click(screen.getByRole('button', { name: 'เพิ่มวันหยุด' }));
    await screen.findByRole('status');
    expect(seen[0]).toMatchObject({ note: 'Holiday', startDate: '', endDate: '' });
  });

  it('submits the policy, prefilled', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning(SUCCESS);
    render(<BookingSettingsForm action={action} settings={{ lateCancellationHours: 24 }} />);
    await user.click(screen.getByRole('button', { name: 'บันทึกนโยบาย' }));
    await screen.findByRole('status');
    expect(seen[0]).toEqual({ lateCancellationHours: '24' });
  });
});

describe('NewBookingForm', () => {
  it('lists slots in Bangkok time with the provider and books the chosen one', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning(SUCCESS);
    render(
      <NewBookingForm
        action={action}
        serviceId={S}
        areaId={A}
        slots={[
          {
            providerId: P,
            startsAt: '2026-12-07T02:30:00.000Z',
            endsAt: '2026-12-07T03:30:00.000Z',
          },
          {
            providerId: A,
            startsAt: '2026-12-07T02:45:00.000Z',
            endsAt: '2026-12-07T03:45:00.000Z',
          },
        ]}
        providerNames={{ [P]: 'Ploy' }}
      />,
    );
    expect(screen.getByText('Ploy')).toBeTruthy();
    expect(screen.getByText('ผู้ให้บริการ')).toBeTruthy();
    await user.click(screen.getByRole('radio', { name: /09:30–10:30/ }));
    await user.type(screen.getByLabelText('ชื่อลูกค้า'), 'Somchai');
    await user.type(screen.getByLabelText('เบอร์โทร'), '0812345678');
    await user.click(screen.getByLabelText('ยืนยันการจองทันที (ต้องมีข้อมูลลูกค้า)'));
    await user.click(screen.getByRole('button', { name: 'จองเวลานี้' }));
    await screen.findByRole('status');
    expect(seen[0]).toMatchObject({
      serviceId: S,
      areaId: A,
      slot: `${P}|2026-12-07T02:30:00.000Z`,
      name: 'Somchai',
      phone: '0812345678',
      confirmNow: 'on',
    });
  });

  it('shows a slot error', async () => {
    const user = userEvent.setup();
    const { action } = actionReturning({
      status: 'error',
      message: 'กรุณาตรวจสอบข้อมูลที่กรอก',
      fieldErrors: { slot: 'กรุณาเลือกเวลาที่ว่าง' },
    });
    render(
      <NewBookingForm action={action} serviceId={S} areaId={A} slots={[]} providerNames={{}} />,
    );
    await user.click(screen.getByRole('button', { name: 'จองเวลานี้' }));
    expect(await screen.findByText('กรุณาเลือกเวลาที่ว่าง')).toBeTruthy();
  });
});

describe('ConfirmWithCustomerForm and CancelBookingForm', () => {
  it('submits the customer to confirm with', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning(SUCCESS);
    render(<ConfirmWithCustomerForm action={action} idPrefix="c" />);
    await user.type(screen.getByLabelText('ชื่อลูกค้า'), 'A');
    await user.type(screen.getByLabelText('LINE ID'), 'abc');
    await user.type(screen.getByLabelText('ที่อยู่สำหรับ session ที่บ้าน'), '99 Sathorn');
    await user.click(screen.getByRole('button', { name: 'เพิ่มลูกค้าและยืนยัน' }));
    await screen.findByRole('status');
    expect(seen[0]).toEqual({ name: 'A', phone: '', lineId: 'abc', address: '99 Sathorn' });
  });

  it('cancels with the chosen reason', async () => {
    const user = userEvent.setup();
    const { action, seen } = actionReturning(SUCCESS);
    render(<CancelBookingForm action={action} idPrefix="x" />);
    await user.selectOptions(screen.getByLabelText('เหตุผลที่ยกเลิก'), 'emergency');
    await user.click(screen.getByRole('button', { name: 'ยกเลิกการจอง' }));
    await screen.findByRole('status');
    expect(seen[0]).toEqual({ reason: 'emergency' });
  });
});
