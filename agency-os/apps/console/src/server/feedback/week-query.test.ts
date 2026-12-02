import { describe, expect, it } from 'vitest';
import { parseWeekQuery, shiftDate } from './week-query';

describe('week query', () => {
  it('takes a real date and ignores anything else', () => {
    expect(parseWeekQuery({ week: '2026-12-02' })).toBe('2026-12-02');
    for (const week of ['2026-02-30', 'next', ['2026-12-02'], undefined]) {
      expect(parseWeekQuery({ week })).toBeUndefined();
    }
  });

  it('moves a date by whole days across months and years', () => {
    expect(shiftDate('2026-11-30', -7)).toBe('2026-11-23');
    expect(shiftDate('2026-12-28', 7)).toBe('2027-01-04');
  });
});
