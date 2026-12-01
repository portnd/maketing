import { describe, expect, it } from 'vitest';
import { formatDateTime, formatNumber, formatPrice, formatScore } from './format';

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
});
