import { describe, expect, it } from 'vitest';
import {
  bangkokToday,
  parseCalendarQuery,
  recentWindow,
  shiftCalendarDate,
} from './calendar-query';

const NOW = new Date('2026-12-01T18:00:00.000Z'); // already 2 December in Bangkok

describe('calendar query', () => {
  it('reads today in Bangkok, not in UTC', () => {
    expect(bangkokToday(NOW)).toBe('2026-12-02');
  });

  it('takes a valid period and date, and falls back to this week otherwise', () => {
    expect(parseCalendarQuery({ period: 'month', date: '2027-01-15' }, NOW)).toEqual({
      period: 'month',
      date: '2027-01-15',
    });
    expect(parseCalendarQuery({ period: ['month', 'week'], date: ['2027-01-15'] }, NOW)).toEqual({
      period: 'month',
      date: '2027-01-15',
    });
    for (const params of [{}, { period: 'year', date: '2026-02-30' }, { date: 'soon' }]) {
      expect(parseCalendarQuery(params, NOW)).toEqual({ period: 'week', date: '2026-12-02' });
    }
  });

  it('moves a week or to the first of the neighbouring month', () => {
    expect(shiftCalendarDate({ period: 'week', date: '2026-12-30' }, 1)).toBe('2027-01-06');
    expect(shiftCalendarDate({ period: 'week', date: '2026-12-02' }, -1)).toBe('2026-11-25');
    expect(shiftCalendarDate({ period: 'month', date: '2027-01-31' }, 1)).toBe('2027-02-01');
    expect(shiftCalendarDate({ period: 'month', date: '2027-01-31' }, -1)).toBe('2026-12-01');
  });

  it('gives the last days up to today, both included', () => {
    expect(recentWindow(NOW, 90)).toEqual({ from: '2026-09-04', to: '2026-12-02' });
    expect(recentWindow(NOW, 1)).toEqual({ from: '2026-12-02', to: '2026-12-02' });
  });
});
