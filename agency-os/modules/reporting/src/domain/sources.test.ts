import { describe, expect, it } from 'vitest';
import { METRIC_KEYS } from './catalogue.js';
import type { LocalDate } from './period.js';
import {
  assembleReadings,
  clipRange,
  flowReadings,
  levelWindow,
  observedFlowReadings,
} from './readings.js';
import {
  analyticsReadings,
  combineRatings,
  engineReadings,
  localSearchReadings,
  manualReadings,
  metricsOf,
  providerCoverage,
  type AnalyticsConnection,
} from './sources.js';

const d = (value: string) => value as LocalDate;
const week = { from: d('2026-12-07'), to: d('2026-12-13') };

describe('readings', () => {
  it('clips a range to what a source tracked', () => {
    expect(clipRange(week, null)).toBeNull();
    expect(clipRange(week, { from: d('2026-12-10'), to: d('2027-01-01') })).toEqual({
      from: '2026-12-10',
      to: '2026-12-13',
    });
    expect(clipRange(week, { from: d('2026-12-14'), to: d('2027-01-01') })).toBeNull();
  });

  it('reads a covered day with nothing as zero, and an uncovered one as unknown', () => {
    expect(flowReadings(week, ['new_deals'], null, [])).toEqual([
      { metric: 'new_deals', coveredDays: 0, amounts: [] },
    ]);
    expect(flowReadings(week, ['new_deals'], week, [])).toEqual([
      { metric: 'new_deals', coveredDays: 7, amounts: [{ currency: null, value: 0 }] },
    ]);
  });

  it('sums counts and splits money by currency, dropping zero money', () => {
    const readings = flowReadings(week, ['deals_won', 'won_value'], week, [
      { metric: 'deals_won', currency: 'THB', value: 1 },
      { metric: 'deals_won', currency: null, value: 2 },
      { metric: 'won_value', currency: 'USD', value: 500 },
      { metric: 'won_value', currency: 'THB', value: 100 },
      { metric: 'won_value', currency: 'THB', value: 50 },
      { metric: 'won_value', currency: 'EUR', value: 0 },
      { metric: 'won_value', currency: null, value: 9 },
      { metric: 'new_deals', currency: null, value: 4 },
    ]);
    expect(readings).toEqual([
      { metric: 'deals_won', coveredDays: 7, amounts: [{ currency: null, value: 3 }] },
      {
        metric: 'won_value',
        coveredDays: 7,
        amounts: [
          { currency: 'THB', value: 150 },
          { currency: 'USD', value: 500 },
        ],
      },
    ]);
  });

  it('counts a recorded range only when it lies inside the report range', () => {
    const readings = observedFlowReadings(
      week,
      ['inquiries'],
      [
        { metric: 'inquiries', range: { from: d('2026-12-07'), to: d('2026-12-09') }, value: 4 },
        { metric: 'inquiries', range: { from: d('2026-12-13'), to: d('2026-12-13') }, value: 1 },
        // Spills over the week: spreading it would invent numbers.
        { metric: 'inquiries', range: { from: d('2026-12-01'), to: d('2026-12-08') }, value: 9 },
        { metric: 'line_friends', range: week, value: 100 },
      ],
    );
    expect(readings).toEqual([
      { metric: 'inquiries', coveredDays: 4, amounts: [{ currency: null, value: 5 }] },
    ]);
    expect(observedFlowReadings(week, ['inquiries'], [])).toEqual([
      { metric: 'inquiries', coveredDays: 0, amounts: [] },
    ]);
  });

  it('assembles every catalogue metric in order, unknown when no source read it', () => {
    const readings = assembleReadings(
      week,
      [{ metric: 'new_deals', coveredDays: 7, amounts: [{ currency: null, value: 2 }] }],
      [{ metric: 'line_friends', reading: { value: 10, observedOn: d('2026-12-13') } }],
      METRIC_KEYS,
    );
    expect(readings.days).toBe(7);
    expect(readings.flows.length + readings.levels.length).toBe(METRIC_KEYS.length);
    expect(readings.flows.find((r) => r.metric === 'new_deals')?.coveredDays).toBe(7);
    expect(readings.flows.find((r) => r.metric === 'sessions')?.coveredDays).toBe(0);
    expect(readings.levels.find((r) => r.metric === 'gbp_rating')?.reading).toBeNull();
    expect(readings.levels.find((r) => r.metric === 'line_friends')?.reading?.value).toBe(10);
  });

  it('reads levels from at most 35 days back', () => {
    expect(levelWindow(d('2026-12-31'))).toEqual({ from: '2026-11-26', to: '2026-12-31' });
  });
});

describe('analytics coverage', () => {
  const connection = (over: Partial<AnalyticsConnection>): AnalyticsConnection => ({
    provider: 'ga4',
    status: 'active',
    historyStart: d('2026-01-01'),
    syncedThrough: d('2026-12-10'),
    ...over,
  });

  it('covers from the latest history start to the earliest synced day of active connections', () => {
    expect(
      providerCoverage('ga4', [
        connection({}),
        connection({ historyStart: d('2026-03-01'), syncedThrough: d('2026-12-12') }),
        connection({
          status: 'paused',
          historyStart: d('2026-06-01'),
          syncedThrough: d('2026-07-01'),
        }),
        connection({ provider: 'meta_ads', syncedThrough: d('2026-01-02') }),
      ]),
    ).toEqual({ from: '2026-03-01', to: '2026-12-10' });
  });

  it('covers nothing without an active connection, or while one has not synced', () => {
    expect(providerCoverage('ga4', [])).toBeNull();
    expect(providerCoverage('ga4', [connection({ status: 'revoked' })])).toBeNull();
    expect(
      providerCoverage('ga4', [connection({}), connection({ syncedThrough: null })]),
    ).toBeNull();
    expect(providerCoverage('ga4', [connection({ historyStart: d('2026-12-11') })])).toBeNull();
  });

  it('sums the points inside coverage, per provider', () => {
    const readings = analyticsReadings(
      week,
      [connection({}), connection({ provider: 'meta_ads', syncedThrough: d('2026-12-13') })],
      [
        { metric: 'sessions', date: d('2026-12-07'), value: 10, currency: null },
        { metric: 'sessions', date: d('2026-12-10'), value: 5, currency: null },
        // After GA4 synced through the 10th: not complete, not counted.
        { metric: 'sessions', date: d('2026-12-11'), value: 99, currency: null },
        { metric: 'meta_spend', date: d('2026-12-12'), value: 30_000, currency: 'THB' },
        { metric: 'engaged_sessions', date: d('2026-12-08'), value: 7, currency: null },
      ],
    );
    const of = (metric: string) => readings.find((r) => r.metric === metric);
    expect(of('sessions')).toEqual({
      metric: 'sessions',
      coveredDays: 4,
      amounts: [{ currency: null, value: 15 }],
    });
    expect(of('revenue')).toEqual({ metric: 'revenue', coveredDays: 4, amounts: [] });
    expect(of('meta_spend')?.amounts).toEqual([{ currency: 'THB', value: 30_000 }]);
    expect(of('search_clicks')?.coveredDays).toBe(0);
    expect(readings.map((r) => r.metric)).toEqual([
      ...metricsOf('search_console'),
      ...metricsOf('ga4'),
      ...metricsOf('meta_ads'),
    ]);
  });
});

describe('engine, local search and manual readings', () => {
  it('tracks an engine from its first record through today', () => {
    const today = d('2026-12-10');
    const readings = engineReadings('booking', week, today, {
      trackedFrom: d('2026-12-09'),
      totals: [{ metric: 'bookings_requested', currency: null, value: 3 }],
    });
    expect(readings).toEqual([
      { metric: 'bookings_requested', coveredDays: 2, amounts: [{ currency: null, value: 3 }] },
      { metric: 'bookings_completed', coveredDays: 2, amounts: [{ currency: null, value: 0 }] },
    ]);
    expect(
      engineReadings('content', week, today, { trackedFrom: null, totals: [] })[0]?.coveredDays,
    ).toBe(0);
    expect(
      engineReadings('content', week, today, { trackedFrom: d('2026-12-11'), totals: [] })[0]
        ?.coveredDays,
    ).toBe(0);
  });

  it('tracks reviews from the oldest review to the last import, and combines ratings', () => {
    const local = localSearchReadings(
      week,
      { firstReviewedOn: d('2024-05-01'), lastImportedOn: d('2026-12-11'), reviewsInRange: 2 },
      { ratingX100: 470, reviewCount: 31, observedOn: d('2026-12-01') },
    );
    expect(local.flows).toEqual([
      { metric: 'new_reviews', coveredDays: 5, amounts: [{ currency: null, value: 2 }] },
    ]);
    expect(local.levels).toEqual([
      { metric: 'gbp_rating', reading: { value: 470, observedOn: '2026-12-01' } },
      { metric: 'gbp_reviews', reading: { value: 31, observedOn: '2026-12-01' } },
    ]);
    const none = localSearchReadings(
      week,
      { firstReviewedOn: null, lastImportedOn: null, reviewsInRange: 0 },
      null,
    );
    expect(none.flows[0]?.coveredDays).toBe(0);
    expect(none.levels.every((level) => level.reading === null)).toBe(true);
  });

  it('takes the newest level reading in the window, per metric', () => {
    const manual = manualReadings(
      week,
      d('2026-12-13'),
      [],
      [
        { metric: 'line_friends', observedOn: d('2026-12-01'), value: 100 },
        { metric: 'line_friends', observedOn: d('2026-12-12'), value: 120 },
        { metric: 'line_friends', observedOn: d('2026-12-05'), value: 110 },
        // Outside the window on either side: ignored.
        { metric: 'facebook_followers', observedOn: d('2026-10-01'), value: 900 },
        { metric: 'instagram_followers', observedOn: d('2026-12-14'), value: 50 },
      ],
    );
    const level = (metric: string) => manual.levels.find((l) => l.metric === metric)?.reading;
    expect(level('line_friends')).toEqual({ value: 120, observedOn: '2026-12-12' });
    expect(level('facebook_followers')).toBeNull();
    expect(level('instagram_followers')).toBeNull();
    expect(manual.flows).toEqual([{ metric: 'inquiries', coveredDays: 0, amounts: [] }]);
  });
});

describe('combineRatings', () => {
  it('weights each listing by its reviews and dates the reading by the oldest snapshot', () => {
    expect(combineRatings([])).toBeNull();
    expect(
      combineRatings([
        { capturedOn: d('2026-12-05'), ratingX100: 460, reviewCount: 25 },
        { capturedOn: d('2026-12-01'), ratingX100: 500, reviewCount: 5 },
      ]),
    ).toEqual({ ratingX100: 467, reviewCount: 30, observedOn: '2026-12-01' });
  });
});
