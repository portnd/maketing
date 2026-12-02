import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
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

const S = '01938f3e-0000-7000-8000-000000000003';
const A = '01938f3e-0000-7000-8000-000000000005';
const P = '01938f3e-0000-7000-8000-000000000004';

function form(fields: Record<string, string | readonly string[]>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) {
    for (const item of typeof value === 'string' ? [value] : value) data.append(name, item);
  }
  return data;
}

const issuePaths = (result: { success: boolean; error?: { issues: { path: PropertyKey[] }[] } }) =>
  result.success ? [] : (result.error?.issues ?? []).map((issue) => issue.path.join('.'));

describe('parseServiceForm', () => {
  const valid = {
    name: ' Sound bath ',
    durationMinutes: '90',
    bufferMinutes: '15',
    price: '3,500.5',
    audience: 'b2c',
    active: 'on',
  };

  it('reads baht as satang without floating point, and the checkbox', () => {
    expect(parseServiceForm(form(valid))).toMatchObject({
      success: true,
      data: {
        name: 'Sound bath',
        durationMinutes: 90,
        bufferMinutes: 15,
        priceMinor: 350_050,
        audience: 'b2c',
        active: true,
      },
    });
    const { active: _active, ...unchecked } = valid;
    expect(parseServiceForm(form({ ...unchecked, bufferMinutes: '' }))).toMatchObject({
      success: true,
      data: { bufferMinutes: 0, active: false },
    });
  });

  it('converts any baht amount with up to 2 decimals exactly (property)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 999_999_999 }),
        fc.integer({ min: 0, max: 99 }),
        (baht, satang) => {
          const typed = `${String(baht)}.${String(satang).padStart(2, '0')}`;
          const parsed = parseServiceForm(form({ ...valid, price: typed }));
          expect(parsed.success && parsed.data.priceMinor).toBe(baht * 100 + satang);
        },
      ),
    );
  });

  it.each([
    ['name', { name: ' ' }],
    ['durationMinutes', { durationMinutes: '62' }],
    ['durationMinutes', { durationMinutes: 'abc' }],
    ['bufferMinutes', { bufferMinutes: '300' }],
    ['priceMinor', { price: '12.345' }],
    ['priceMinor', { price: '-5' }],
    ['audience', { audience: 'b2g' }],
  ])('reports a bad %s', (path, patch) => {
    expect(issuePaths(parseServiceForm(form({ ...valid, ...patch })))).toContain(path);
  });
});

describe('parseAreaForm and parseProviderForm', () => {
  it('reads an area', () => {
    expect(
      parseAreaForm(form({ name: 'Sathorn', travelMinutes: '30', active: 'on' })),
    ).toMatchObject({
      success: true,
      data: { name: 'Sathorn', travelMinutes: 30, active: true },
    });
    expect(issuePaths(parseAreaForm(form({ name: '', travelMinutes: '7' })))).toEqual([
      'name',
      'travelMinutes',
    ]);
  });

  it('reads a provider with every ticked service', () => {
    expect(parseProviderForm(form({ displayName: 'Ploy', serviceIds: [S, A] }))).toMatchObject({
      success: true,
      data: { displayName: 'Ploy', active: false, serviceIds: [S, A] },
    });
    expect(issuePaths(parseProviderForm(form({ displayName: 'P', serviceIds: ['x'] })))).toEqual([
      'serviceIds.0',
    ]);
  });
});

describe('parseWeeklyHoursForm', () => {
  it('reads one window per working day and skips blank days', () => {
    expect(
      parseWeeklyHoursForm(
        form({ 'start-1': '09:00', 'end-1': '18:00', 'start-6': '10:00', 'end-6': '14:30' }),
      ),
    ).toEqual({
      success: true,
      data: [
        { weekday: 1, startMinute: 540, endMinute: 1080 },
        { weekday: 6, startMinute: 600, endMinute: 870 },
      ],
    });
    expect(parseWeeklyHoursForm(form({}))).toEqual({ success: true, data: [] });
  });

  it.each([
    [{ 'start-2': '09:00' }],
    [{ 'start-2': '18:00', 'end-2': '09:00' }],
    [{ 'start-2': '09:03', 'end-2': '18:00' }],
    [{ 'start-2': 'nine', 'end-2': '18:00' }],
  ])('refuses a half-filled, backwards or odd day (%#)', (fields) => {
    expect(issuePaths(parseWeeklyHoursForm(form(fields)))).toEqual(['start-2']);
  });
});

describe('parseTimeOffForm', () => {
  it('turns Bangkok dates and times into timestamps, midnight when no time', () => {
    expect(
      parseTimeOffForm(
        form({
          startDate: '2026-12-31',
          endDate: '2027-01-02',
          endTime: '12:00',
          note: ' New Year ',
        }),
      ),
    ).toEqual({
      success: true,
      data: {
        startsAt: '2026-12-31T00:00:00+07:00',
        endsAt: '2027-01-02T12:00:00+07:00',
        note: 'New Year',
      },
    });
  });

  it.each([
    ['startDate', { endDate: '2027-01-01' }],
    ['endDate', { startDate: '2027-01-01' }],
    ['endDate', { startDate: '2027-01-02', endDate: '2027-01-01' }],
    ['note', { startDate: '2027-01-01', endDate: '2027-01-02', note: 'x'.repeat(201) }],
  ])('reports a bad %s', (path, fields) => {
    expect(issuePaths(parseTimeOffForm(form(fields)))).toEqual([path]);
  });
});

describe('parseSettingsForm and parseCancelForm', () => {
  it('reads the late-cancellation hours within 0–720', () => {
    expect(parseSettingsForm(form({ lateCancellationHours: '48' }))).toMatchObject({
      success: true,
      data: { lateCancellationHours: 48 },
    });
    expect(parseSettingsForm(form({ lateCancellationHours: '721' })).success).toBe(false);
  });

  it('reads a cancellation reason from the closed list only', () => {
    expect(parseCancelForm(form({ reason: 'emergency' })).success).toBe(true);
    expect(parseCancelForm(form({ reason: 'bored' })).success).toBe(false);
  });
});

describe('parseCustomerForm', () => {
  it('needs a name and a phone or LINE ID', () => {
    expect(parseCustomerForm(form({ name: ' Somchai ', lineId: 'somchai' }))).toEqual({
      success: true,
      data: { name: 'Somchai', lineId: 'somchai' },
    });
    expect(issuePaths(parseCustomerForm(form({ name: '', phone: '0812345678' })))).toEqual([
      'name',
    ]);
    expect(issuePaths(parseCustomerForm(form({ name: 'A' })))).toEqual(['phone']);
    expect(issuePaths(parseCustomerForm(form({ name: 'A', address: 'x'.repeat(1001) })))).toEqual([
      'address',
    ]);
  });
});

describe('parseNewBookingForm', () => {
  const slot = `${P}|2026-12-07T02:30:00.000Z`;

  it('reads the slot, notes and customer', () => {
    expect(
      parseNewBookingForm(
        form({
          serviceId: S,
          areaId: A,
          slot,
          notes: ' quiet ',
          name: 'Somchai',
          phone: '0812345678',
          address: '99',
          confirmNow: 'on',
        }),
      ),
    ).toEqual({
      success: true,
      data: {
        serviceId: S,
        areaId: A,
        providerId: P,
        startsAt: '2026-12-07T02:30:00.000Z',
        notes: 'quiet',
        customer: { name: 'Somchai', phone: '0812345678', address: '99' },
        confirmNow: true,
      },
    });
  });

  it('allows a request without a customer when not confirming now', () => {
    expect(parseNewBookingForm(form({ serviceId: S, areaId: A, slot }))).toEqual({
      success: true,
      data: {
        serviceId: S,
        areaId: A,
        providerId: P,
        startsAt: '2026-12-07T02:30:00.000Z',
        confirmNow: false,
      },
    });
  });

  it.each([
    ['slot', { serviceId: 'x', areaId: A, slot }],
    ['slot', { serviceId: S, areaId: A, slot: 'nonsense' }],
    ['notes', { serviceId: S, areaId: A, slot, notes: 'x'.repeat(2001) }],
    ['phone', { serviceId: S, areaId: A, slot, name: 'No contact' }],
    ['name', { serviceId: S, areaId: A, slot, confirmNow: 'on' }],
    [
      'address',
      { serviceId: S, areaId: A, slot, name: 'A', phone: '1', address: 'x'.repeat(1001) },
    ],
  ])('reports a bad %s', (path, fields) => {
    expect(issuePaths(parseNewBookingForm(form(fields)))).toEqual([path]);
  });
});
