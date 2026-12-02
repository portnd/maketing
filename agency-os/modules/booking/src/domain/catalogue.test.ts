import type { AppError, Result } from '@agency-os/kernel';
import { describe, expect, it } from 'vitest';
import {
  validateArea,
  validateLateCancellationHours,
  validateProvider,
  validateService,
  validateTimeOff,
  validateWeeklyHours,
  type ServiceInput,
} from './catalogue.js';

const service: ServiceInput = {
  name: '  Sound bath at home  ',
  durationMinutes: 90,
  bufferMinutes: 15,
  priceMinor: 350_000,
  currency: 'THB',
  audience: 'b2c',
  active: true,
};

const fieldOf = (result: Result<unknown, AppError>) =>
  result.ok ? undefined : result.error.details?.['field'];

describe('validateService', () => {
  it('accepts a valid service and trims its name', () => {
    expect(validateService(service)).toEqual({
      ok: true,
      value: { ...service, name: 'Sound bath at home' },
    });
  });

  it.each([
    ['name', { name: '   ' }],
    ['name', { name: 'x'.repeat(201) }],
    ['durationMinutes', { durationMinutes: 0 }],
    ['durationMinutes', { durationMinutes: 721 }],
    ['durationMinutes', { durationMinutes: 62 }],
    ['durationMinutes', { durationMinutes: 60.5 }],
    ['bufferMinutes', { bufferMinutes: -5 }],
    ['bufferMinutes', { bufferMinutes: 245 }],
    ['priceMinor', { priceMinor: -1 }],
    ['priceMinor', { priceMinor: 10.5 }],
    ['currency', { currency: 'thb' }],
    ['audience', { audience: 'b2g' }],
  ] as const)('rejects a bad %s', (field, patch) => {
    expect(fieldOf(validateService({ ...service, ...patch } as ServiceInput))).toBe(field);
  });

  it('accepts the bounds', () => {
    expect(
      validateService({ ...service, durationMinutes: 5, bufferMinutes: 0, priceMinor: 0 }).ok,
    ).toBe(true);
    expect(validateService({ ...service, durationMinutes: 720, bufferMinutes: 240 }).ok).toBe(true);
  });
});

describe('validateProvider', () => {
  it('trims the name and de-duplicates and sorts the services', () => {
    expect(
      validateProvider({ displayName: ' Ploy ', active: true, serviceIds: ['b', 'a', 'b'] }),
    ).toEqual({
      ok: true,
      value: { displayName: 'Ploy', active: true, serviceIds: ['a', 'b'] },
    });
  });

  it('rejects a blank name and too many services', () => {
    expect(fieldOf(validateProvider({ displayName: '', active: true, serviceIds: [] }))).toBe(
      'displayName',
    );
    const many = Array.from({ length: 51 }, (_, index) => String(index));
    expect(fieldOf(validateProvider({ displayName: 'P', active: true, serviceIds: many }))).toBe(
      'serviceIds',
    );
  });
});

describe('validateArea', () => {
  it('accepts an area and trims its name', () => {
    expect(validateArea({ name: ' Sathorn ', travelMinutes: 30, active: true })).toEqual({
      ok: true,
      value: { name: 'Sathorn', travelMinutes: 30, active: true },
    });
  });

  it.each([
    ['name', { name: '' }],
    ['travelMinutes', { travelMinutes: 241 }],
    ['travelMinutes', { travelMinutes: 7 }],
  ] as const)('rejects a bad %s', (field, patch) => {
    expect(fieldOf(validateArea({ name: 'A', travelMinutes: 0, active: true, ...patch }))).toBe(
      field,
    );
  });
});

describe('validateWeeklyHours', () => {
  it('sorts windows by weekday and start, and allows touching windows', () => {
    const result = validateWeeklyHours([
      { weekday: 2, startMinute: 540, endMinute: 720 },
      { weekday: 1, startMinute: 720, endMinute: 1080 },
      { weekday: 1, startMinute: 540, endMinute: 720 },
    ]);
    expect(result).toEqual({
      ok: true,
      value: [
        { weekday: 1, startMinute: 540, endMinute: 720 },
        { weekday: 1, startMinute: 720, endMinute: 1080 },
        { weekday: 2, startMinute: 540, endMinute: 720 },
      ],
    });
  });

  it('accepts an empty week and a window to midnight', () => {
    expect(validateWeeklyHours([])).toEqual({ ok: true, value: [] });
    expect(validateWeeklyHours([{ weekday: 7, startMinute: 1200, endMinute: 1440 }]).ok).toBe(true);
  });

  it.each([
    ['weekday 0', { weekday: 0, startMinute: 540, endMinute: 600 }],
    ['weekday 8', { weekday: 8, startMinute: 540, endMinute: 600 }],
    ['an empty window', { weekday: 1, startMinute: 600, endMinute: 600 }],
    ['a window past midnight', { weekday: 1, startMinute: 1200, endMinute: 1445 }],
    ['a negative start', { weekday: 1, startMinute: -5, endMinute: 600 }],
    ['an unaligned minute', { weekday: 1, startMinute: 541, endMinute: 600 }],
    ['an unaligned end', { weekday: 1, startMinute: 540, endMinute: 601 }],
  ])('rejects %s', (_case, window) => {
    expect(fieldOf(validateWeeklyHours([window]))).toBe('windows');
  });

  it('rejects overlapping windows on the same day only', () => {
    expect(
      validateWeeklyHours([
        { weekday: 1, startMinute: 540, endMinute: 720 },
        { weekday: 1, startMinute: 700, endMinute: 800 },
      ]).ok,
    ).toBe(false);
    expect(
      validateWeeklyHours([
        { weekday: 1, startMinute: 540, endMinute: 720 },
        { weekday: 2, startMinute: 700, endMinute: 800 },
      ]).ok,
    ).toBe(true);
  });

  it('rejects more than 50 windows', () => {
    const windows = Array.from({ length: 51 }, (_, index) => ({
      weekday: (index % 7) + 1,
      startMinute: Math.floor(index / 7) * 60,
      endMinute: Math.floor(index / 7) * 60 + 30,
    }));
    expect(fieldOf(validateWeeklyHours(windows))).toBe('windows');
  });
});

describe('validateTimeOff', () => {
  const start = new Date('2026-12-24T00:00:00Z');

  it('keeps a trimmed note and drops a blank one', () => {
    const end = new Date('2026-12-25T00:00:00Z');
    expect(validateTimeOff({ startsAt: start, endsAt: end, note: '  Holiday ' })).toEqual({
      ok: true,
      value: { startsAt: start, endsAt: end, note: 'Holiday' },
    });
    expect(validateTimeOff({ startsAt: start, endsAt: end, note: '  ' })).toEqual({
      ok: true,
      value: { startsAt: start, endsAt: end },
    });
  });

  it.each([
    ['an end before the start', new Date('2026-12-23T00:00:00Z'), undefined, 'endsAt'],
    ['an empty period', start, undefined, 'endsAt'],
    ['an invalid date', new Date('nope'), undefined, 'endsAt'],
    ['more than 366 days', new Date('2027-12-26T00:00:00Z'), undefined, 'endsAt'],
    ['a long note', new Date('2026-12-25T00:00:00Z'), 'x'.repeat(201), 'note'],
  ])('rejects %s', (_case, endsAt, note, field) => {
    expect(
      fieldOf(validateTimeOff({ startsAt: start, endsAt, ...(note !== undefined && { note }) })),
    ).toBe(field);
  });
});

describe('validateLateCancellationHours', () => {
  it.each([0, 24, 720])('accepts %i', (hours) => {
    expect(validateLateCancellationHours(hours)).toEqual({ ok: true, value: hours });
  });

  it.each([-1, 721, 1.5])('rejects %d', (hours) => {
    expect(fieldOf(validateLateCancellationHours(hours))).toBe('lateCancellationHours');
  });
});
