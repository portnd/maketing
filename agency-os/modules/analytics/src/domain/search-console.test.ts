import { describe, expect, it } from 'vitest';
import {
  parseSearchConsoleRows,
  parseSearchConsoleTotals,
  SEARCH_CONSOLE_TOTAL_DIMENSIONS,
} from './search-console.js';

const row = (overrides: Record<string, unknown> = {}) => ({
  keys: ['2026-11-20', 'https://example.com/คอร์ส', 'sound healing กรุงเทพ', 'tha', 'MOBILE'],
  clicks: 3,
  impressions: 40,
  ctr: 0.075,
  position: 4.2,
  ...overrides,
});

describe('parseSearchConsoleRows', () => {
  it('maps rows grouped by date, page, query, country and device', () => {
    expect(parseSearchConsoleRows([row()])).toEqual({
      facts: [
        {
          date: '2026-11-20',
          page: 'https://example.com/คอร์ส',
          query: 'sound healing กรุงเทพ',
          country: 'tha',
          device: 'MOBILE',
          clicks: 3,
          impressions: 40,
          position: 4.2,
        },
      ],
      rejected: [],
    });
  });

  it.each([
    ['a bad date', row({ keys: ['2026-02-30', 'p', 'q', 'tha', 'MOBILE'] }), 'date'],
    ['too few keys', row({ keys: ['2026-11-20', 'p'] }), ''],
    ['an unknown device', row({ keys: ['2026-11-20', 'p', 'q', 'tha', 'WATCH'] }), ''],
    ['an upper-case country', row({ keys: ['2026-11-20', 'p', 'q', 'THA', 'MOBILE'] }), ''],
    ['fractional clicks', row({ clicks: 1.5 }), 'whole number'],
    ['negative impressions', row({ impressions: -1 }), ''],
    ['a position below 1', row({ position: 0.5 }), ''],
    ['more clicks than impressions', row({ clicks: 50 }), 'clicks exceed impressions'],
    ['not an object', 'oops', ''],
  ])('reports a row with %s instead of dropping it', (_case, raw, reason) => {
    const result = parseSearchConsoleRows([row(), raw]);
    expect(result.facts).toHaveLength(1);
    expect(result.rejected).toHaveLength(1);
    expect(result.rejected[0]?.index).toBe(1);
    expect(result.rejected[0]?.reason).toContain(reason);
  });
});

const total = (overrides: Record<string, unknown> = {}) => ({
  keys: ['2026-11-20'],
  clicks: 3,
  impressions: 443,
  ctr: 0.0068,
  position: 12.3,
  ...overrides,
});

describe('parseSearchConsoleTotals', () => {
  it('asks Google to group by date alone, the only grouping that keeps anonymised queries', () => {
    expect(SEARCH_CONSOLE_TOTAL_DIMENSIONS).toEqual(['date']);
  });

  it('maps one total per day', () => {
    expect(
      parseSearchConsoleTotals([
        total(),
        total({ keys: ['2026-11-21'], clicks: 0, impressions: 7 }),
      ]),
    ).toEqual({
      totals: [
        { date: '2026-11-20', clicks: 3, impressions: 443, position: 12.3 },
        { date: '2026-11-21', clicks: 0, impressions: 7, position: 12.3 },
      ],
      rejected: [],
    });
  });

  it.each([
    ['a row grouped by more than the date', { keys: ['2026-11-20', 'https://example.com/'] }, ''],
    ['a date that is not a day', { keys: ['2026-02-30'] }, 'YYYY-MM-DD'],
    ['a fractional count', { clicks: 1.5 }, 'whole number'],
    ['a negative count', { impressions: -1 }, ''],
    ['more clicks than impressions', { clicks: 9, impressions: 2 }, 'clicks exceed impressions'],
    ['a position above the top', { position: 0.5 }, ''],
  ])('reports %s instead of dropping it', (_label, overrides, reason) => {
    const result = parseSearchConsoleTotals([total({ keys: ['2026-11-19'] }), total(overrides)]);
    expect(result.totals).toHaveLength(1);
    expect(result.rejected).toHaveLength(1);
    expect(result.rejected[0]?.index).toBe(1);
    expect(result.rejected[0]?.reason).toContain(reason);
  });

  it('reports a second total for the same day', () => {
    const result = parseSearchConsoleTotals([total(), total({ clicks: 1 })]);
    expect(result.totals).toHaveLength(1);
    expect(result.rejected).toEqual([{ index: 1, reason: 'more than one total for the day' }]);
  });

  it('accepts an empty answer (a day without impressions has no row)', () => {
    expect(parseSearchConsoleTotals([])).toEqual({ totals: [], rejected: [] });
  });
});
