import { describe, expect, it } from 'vitest';
import {
  formatAmount,
  formatChange,
  formatDateTime,
  formatDay,
  formatNumber,
  formatPrice,
  formatScore,
} from './format';

describe('formatting', () => {
  it('shows API timestamps in Thai time regardless of the server time zone', () => {
    // 17:30 UTC is 00:30 the next day in Bangkok.
    const formatted = formatDateTime('2026-12-01T17:30:00Z');
    expect(formatted).toContain('00:30');
    expect(formatted).toContain('2 ธ.ค.');
  });

  it.each([[undefined], ['not a date']])('shows "-" for %j', (value) => {
    expect(formatDateTime(value)).toBe('-');
  });

  it('groups thousands', () => {
    expect(formatNumber(1234567)).toBe('1,234,567');
  });

  it('formats minor units as a price with its unit', () => {
    expect(formatPrice({ amountMinor: 150_000, currency: 'THB', unit: 'ครั้ง' })).toBe(
      '1,500.00 THB / ครั้ง',
    );
  });

  it.each([
    [0.876, '88%'],
    [1.4, '100%'],
    [-0.2, '0%'],
  ])('shows similarity %f as %s', (score, expected) => {
    expect(formatScore(score)).toBe(expected);
  });

  it.each([
    [1234, undefined, '1,234'],
    [125050, 'THB', '1,250.50 THB'],
    [-5000, 'USD', '-50.00 USD'],
    [1500, 'JPY', '1,500 JPY'],
    [1500, 'XXQ', '15.00 XXQ'],
    [1500, 'X', '15.00 X'],
  ])('shows %d (%s) as %s', (value, currency, expected) => {
    expect(formatAmount(value, currency)).toBe(expected);
  });

  it.each([
    [12.5, '+12.5%'],
    [-40, '-40%'],
    [0, '0%'],
    [1234.56, '+1,234.6%'],
    [undefined, '-'],
  ])('shows a change of %s as %s', (pct, expected) => {
    expect(formatChange(pct)).toBe(expected);
  });

  it('shows a calendar date in Thai without shifting the day', () => {
    expect(formatDay('2026-11-23')).toBe('23 พ.ย. 2569');
    expect(formatDay('not a date')).toBe('not a date');
  });
});
