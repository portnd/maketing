import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Booking, MetricSummary } from '../api/client';
import type { Forecast } from '../api/pipeline-client';
import {
  dailyRange,
  goingAhead,
  keyNumbers,
  latestFirst,
  MAX_RANGE_DAYS,
  nextDays,
  pastDays,
  pipelineHeadline,
  soonestFirst,
} from './view';

// 2026-12-02 10:00 in Bangkok.
const NOW = new Date('2026-12-02T03:00:00Z');

function metric(name: MetricSummary['metric'], currency?: string): MetricSummary {
  return {
    metric: name,
    thisWeek: 1,
    lastWeek: 1,
    fourWeekAverage: 1,
    ...(currency === undefined ? {} : { currency }),
  };
}

function booking(id: string, startsAt: string, status: Booking['status']): Booking {
  return { id, startsAt, status } as Booking;
}

describe('keyNumbers', () => {
  it('orders the week as a client reads it, keeping both currencies of one metric', () => {
    const ordered = keyNumbers([
      metric('meta_spend', 'THB'),
      metric('search_impressions'),
      metric('revenue', 'THB'),
      metric('search_clicks'),
      metric('revenue', 'USD'),
      metric('sessions'),
    ]);
    expect(ordered.map((row) => `${row.metric}${row.currency ?? ''}`)).toEqual([
      'search_clicks',
      'sessions',
      'revenueTHB',
      'revenueUSD',
      'meta_spendTHB',
      'search_impressions',
    ]);
  });

  it('shows nothing when nothing is connected', () => {
    expect(keyNumbers([])).toEqual([]);
  });
});

describe('pipelineHeadline', () => {
  it('takes open value and won this year per currency, unchanged', () => {
    const forecast = {
      asOf: '2026-12-02',
      currencies: [
        {
          currency: 'THB',
          months: [],
          openTotalMinor: 4_500_000,
          unscheduled: { dealCount: 0, openMinor: 0, weightedMinor: 0 },
          weightedTotalMinor: 1_000_000,
          wonCount: 2,
          wonToDateMinor: 3_000_000,
        },
      ],
    } satisfies Forecast;
    expect(pipelineHeadline(forecast)).toEqual([
      { currency: 'THB', openMinor: 4_500_000, wonToDateMinor: 3_000_000, wonCount: 2 },
    ]);
    expect(pipelineHeadline({ asOf: '2026-12-02', currencies: [] })).toEqual([]);
  });
});

describe('booking windows and order', () => {
  it('covers the next and the past days from now', () => {
    expect(nextDays(NOW, 7)).toEqual({
      from: '2026-12-02T03:00:00.000Z',
      to: '2026-12-09T03:00:00.000Z',
    });
    expect(pastDays(NOW, 30)).toEqual({
      from: '2026-11-02T03:00:00.000Z',
      to: '2026-12-02T03:00:00.000Z',
    });
  });

  it('counts only requested and confirmed bookings as going ahead', () => {
    const list = [
      booking('a', '2026-12-03T03:00:00Z', 'requested'),
      booking('b', '2026-12-03T04:00:00Z', 'confirmed'),
      booking('c', '2026-12-03T05:00:00Z', 'cancelled'),
      booking('d', '2026-12-03T06:00:00Z', 'completed'),
      booking('e', '2026-12-03T07:00:00Z', 'no_show'),
    ];
    expect(goingAhead(list).map((item) => item.id)).toEqual(['a', 'b']);
  });

  it('sorts soonest and latest first without changing the input', () => {
    const list = [
      booking('later', '2026-12-05T03:00:00Z', 'confirmed'),
      booking('sooner', '2026-12-03T03:00:00+07:00', 'confirmed'),
    ];
    expect(soonestFirst(list).map((item) => item.id)).toEqual(['sooner', 'later']);
    expect(latestFirst(list).map((item) => item.id)).toEqual(['later', 'sooner']);
    expect(list[0]?.id).toBe('later');
  });
});

describe('dailyRange', () => {
  it('defaults to the 28 days up to yesterday in Bangkok', () => {
    expect(dailyRange({}, NOW)).toEqual({ from: '2026-11-04', to: '2026-12-01' });
    // 23:30 on 1 Dec UTC is already 2 Dec in Bangkok.
    expect(dailyRange({}, new Date('2026-12-01T23:30:00Z')).to).toBe('2026-12-01');
  });

  it('keeps a valid range as typed', () => {
    expect(dailyRange({ from: '2026-10-01', to: '2026-10-31' }, NOW)).toEqual({
      from: '2026-10-01',
      to: '2026-10-31',
    });
    expect(dailyRange({ from: '2026-10-01', to: '2026-10-01' }, NOW)).toEqual({
      from: '2026-10-01',
      to: '2026-10-01',
    });
  });

  it('ends a range that runs into the future today', () => {
    expect(dailyRange({ from: '2026-11-20', to: '2027-01-31' }, NOW)).toEqual({
      from: '2026-11-20',
      to: '2026-12-02',
    });
  });

  it.each([
    [{ from: '2026-13-01', to: '2026-12-01' }],
    [{ from: '2026-11-31', to: '2026-12-01' }],
    [{ from: '2026-12-01', to: '2026-11-01' }],
    [{ from: '2026-11-01' }],
    [{ from: ['2026-11-01', '2026-11-02'], to: '2026-11-30' }],
    [{ from: '2027-01-05', to: '2027-01-10' }],
  ])('falls back to the default for %j', (query) => {
    expect(dailyRange(query, NOW)).toEqual({ from: '2026-11-04', to: '2026-12-01' });
  });

  it('shortens a range over 366 days from its start, keeping its end', () => {
    expect(dailyRange({ from: '2024-01-01', to: '2026-06-30' }, NOW)).toEqual({
      from: '2025-06-30',
      to: '2026-06-30',
    });
  });

  it('always returns an ordered range of at most 366 days that ends by today (property)', () => {
    const date = fc
      .date({
        min: new Date('2020-01-01T00:00:00Z'),
        max: new Date('2030-12-31T00:00:00Z'),
        noInvalidDate: true,
      })
      .map((value) => value.toISOString().slice(0, 10));
    fc.assert(
      fc.property(date, date, (from, to) => {
        const range = dailyRange({ from, to }, NOW);
        const span =
          (Date.parse(`${range.to}T00:00:00Z`) - Date.parse(`${range.from}T00:00:00Z`)) /
          86_400_000;
        expect(range.from <= range.to).toBe(true);
        expect(span).toBeLessThan(MAX_RANGE_DAYS);
        expect(range.to <= '2026-12-02').toBe(true);
      }),
    );
  });
});
