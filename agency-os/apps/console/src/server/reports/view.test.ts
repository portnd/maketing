import { describe, expect, it } from 'vitest';
import { nextWeekStart, reportsHref, reportsView } from './view';

// Wednesday 2 December 2026, 09:00 in Bangkok: this week starts Monday 30 November, so the last
// week that has ended starts Monday 23 November.
const NOW = new Date('2026-12-02T02:00:00Z');

describe('reportsView', () => {
  it('asks the API for its default week and open anomalies without a query', () => {
    expect(reportsView({}, NOW)).toEqual({ weekStart: undefined, anomalies: 'open' });
  });

  it('keeps a Monday and turns any other day into the Monday of its week', () => {
    expect(reportsView({ week: '2026-11-16' }, NOW).weekStart).toBe('2026-11-16');
    expect(reportsView({ week: '2026-11-22' }, NOW).weekStart).toBe('2026-11-16');
    expect(reportsView({ week: '2026-11-18' }, NOW).weekStart).toBe('2026-11-16');
  });

  it('allows the week in progress but nothing later', () => {
    expect(reportsView({ week: '2026-12-02' }, NOW).weekStart).toBe('2026-11-30');
    expect(reportsView({ week: '2026-12-07' }, NOW).weekStart).toBeUndefined();
  });

  it('judges "this week" in Bangkok time, not UTC', () => {
    // Sunday 29 November 17:30 UTC is already Monday 30 November, 00:30, in Bangkok.
    const mondayInBangkok = new Date('2026-11-29T17:30:00Z');
    expect(reportsView({ week: '2026-11-30' }, mondayInBangkok).weekStart).toBe('2026-11-30');
  });

  it('ignores a malformed or repeated week', () => {
    for (const week of [
      '',
      'last',
      '2026-02-30',
      '2026-11-16T00:00',
      ['2026-11-16', '2026-11-09'],
    ]) {
      expect(reportsView({ week }, NOW).weekStart).toBeUndefined();
    }
  });

  it('shows every anomaly only when asked for exactly "all"', () => {
    expect(reportsView({ anomalies: 'all' }, NOW).anomalies).toBe('all');
    expect(reportsView({ anomalies: 'ALL' }, NOW).anomalies).toBe('open');
    expect(reportsView({ anomalies: ['all'] }, NOW).anomalies).toBe('open');
  });
});

describe('nextWeekStart', () => {
  it('offers the next week while it has ended', () => {
    expect(nextWeekStart('2026-11-09', NOW)).toBe('2026-11-16');
    expect(nextWeekStart('2026-11-16', NOW)).toBe('2026-11-23');
  });

  it('offers nothing from the last ended week on', () => {
    expect(nextWeekStart('2026-11-23', NOW)).toBeUndefined();
    expect(nextWeekStart('2026-11-30', NOW)).toBeUndefined();
  });
});

describe('reportsHref', () => {
  it('keeps the anomaly filter only when it is not the default', () => {
    expect(reportsHref('/t/a/brands/b/reports', '2026-11-16', 'open')).toBe(
      '/t/a/brands/b/reports?week=2026-11-16',
    );
    expect(reportsHref('/t/a/brands/b/reports', '2026-11-16', 'all')).toBe(
      '/t/a/brands/b/reports?week=2026-11-16&anomalies=all',
    );
  });
});
