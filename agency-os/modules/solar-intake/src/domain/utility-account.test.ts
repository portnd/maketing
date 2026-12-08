import { describe, expect, it } from 'vitest';
import {
  MAX_USAGE_MONTHS,
  normaliseUsageMonths,
  parsePeaAccount,
  type UsageMonth,
} from './utility-account.js';

describe('parsePeaAccount', () => {
  it('keeps the digits a customer copies from the bill', () => {
    expect(parsePeaAccount({ ca: '0200 1234-5678', peaNo: '12-345678' })).toEqual({
      ok: true,
      value: { ca: '020012345678', peaNo: '12345678' },
    });
  });

  it.each([
    [{ ca: '12345', peaNo: '12345678' }, 'ca'],
    [{ ca: '1234567890123', peaNo: '12345678' }, 'ca'],
    [{ ca: '02001234567A', peaNo: '12345678' }, 'ca'],
    [{ ca: '020012345678', peaNo: '' }, 'peaNo'],
  ])('refuses %o', (input, field) => {
    const parsed = parsePeaAccount(input);
    expect(!parsed.ok && parsed.error.details).toEqual({ field });
  });
});

describe('normaliseUsageMonths', () => {
  const month = (m: string, kwh = 500, amountSatang = 250_000): UsageMonth => ({
    month: m,
    kwh,
    amountSatang,
  });

  it('sorts newest first and keeps the last row seen for a month', () => {
    expect(
      normaliseUsageMonths([month('2026-10'), month('2026-11', 400), month('2026-10', 450)]),
    ).toEqual([month('2026-11', 400), month('2026-10', 450)]);
  });

  it('keeps an empty month', () => {
    expect(normaliseUsageMonths([month('2026-11', 0, 2_634)])).toHaveLength(1);
  });

  it('drops impossible rows', () => {
    expect(
      normaliseUsageMonths([
        month('2026-13'),
        month('26-11'),
        month('2026-11', -1),
        month('2026-11', 1.5),
        month('2026-11', 100_001),
        month('2026-11', 500, -1),
        month('2026-11', 500, 100_000_001),
      ]),
    ).toEqual([]);
  });

  it('keeps at most a year', () => {
    const rows = Array.from({ length: 15 }, (_, i) =>
      month(`2025-${String((i % 12) + 1).padStart(2, '0')}`),
    ).concat(Array.from({ length: 6 }, (_, i) => month(`2026-${String(i + 1).padStart(2, '0')}`)));
    const kept = normaliseUsageMonths(rows);
    expect(kept).toHaveLength(MAX_USAGE_MONTHS);
    expect(kept[0]?.month).toBe('2026-06');
  });
});
