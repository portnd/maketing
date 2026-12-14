import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { METRIC_KEYS } from './catalogue.js';
import type { LocalDate } from './period.js';
import { compare, judge, progressRows } from './progress.js';
import {
  assembleReadings,
  type FlowReading,
  type LevelReading,
  type Readings,
} from './readings.js';

const d = (value: string) => value as LocalDate;

function readings(
  from: string,
  to: string,
  flows: readonly FlowReading[],
  levels: readonly LevelReading[] = [],
): Readings {
  return assembleReadings({ from: d(from), to: d(to) }, flows, levels, METRIC_KEYS);
}
const count = (metric: FlowReading['metric'], coveredDays: number, value: number): FlowReading => ({
  metric,
  coveredDays,
  amounts: [{ currency: null, value }],
});
const level = (
  metric: LevelReading['metric'],
  value: number,
  observedOn = '2026-12-01',
): LevelReading => ({
  metric,
  reading: { value, observedOn: d(observedOn) },
});

describe('compare', () => {
  it('compares flows per day and levels by value', () => {
    expect(
      compare('flow', { status: 'measured', perDay: 3 }, { status: 'measured', perDay: 2 }),
    ).toEqual({
      difference: 1,
      changePct: 50,
    });
    expect(
      compare('level', { status: 'measured', value: 90 }, { status: 'measured', value: 120 }),
    ).toEqual({
      difference: -30,
      changePct: -25,
    });
  });

  it('has no percent from zero, and nothing when a side is unknown', () => {
    expect(
      compare('flow', { status: 'measured', perDay: 2 }, { status: 'measured', perDay: 0 }),
    ).toEqual({
      difference: 2,
    });
    expect(
      compare('flow', { status: 'measured', perDay: 2 }, { status: 'not_tracked' }),
    ).toBeUndefined();
  });
});

describe('judge', () => {
  const volumes = { now: 1_000, then: 1_000 };
  it('calls the direction of a change beyond the steady band', () => {
    expect(judge('sessions', null, { difference: 1, changePct: 10 }, volumes)).toBe('improved');
    expect(judge('sessions', null, { difference: -1, changePct: -10 }, volumes)).toBe('declined');
    expect(judge('sessions', null, { difference: 0.1, changePct: 4.9 }, volumes)).toBe('steady');
    expect(judge('sessions', null, { difference: -0.1, changePct: -4.9 }, volumes)).toBe('steady');
  });

  it('never judges ad spend, tiny volumes or a missing comparison', () => {
    expect(judge('meta_spend', 'THB', { difference: 9, changePct: 90 }, volumes)).toBe('neutral');
    expect(judge('sessions', null, { difference: 1, changePct: 200 }, { now: 3, then: 1 })).toBe(
      'low_volume',
    );
    expect(judge('sessions', null, { difference: 1, changePct: 200 }, { now: 30, then: 1 })).toBe(
      'improved',
    );
    expect(judge('sessions', null, undefined, volumes)).toBe('no_comparison');
  });

  it('judges ratings by a 0.1-star step', () => {
    expect(judge('gbp_rating', null, { difference: 9, changePct: 2 }, volumes)).toBe('steady');
    expect(judge('gbp_rating', null, { difference: 10, changePct: 2.2 }, volumes)).toBe('improved');
    expect(judge('gbp_rating', null, { difference: -20, changePct: -4 }, volumes)).toBe('declined');
  });

  it('calls growth from nothing by its difference', () => {
    expect(judge('new_deals', null, { difference: 2 }, { now: 10, then: 0 })).toBe('improved');
    expect(judge('new_deals', null, { difference: 0 }, { now: 10, then: 10 })).toBe('steady');
  });
});

describe('progressRows', () => {
  const baseline = readings(
    '2026-10-04',
    '2026-10-31',
    [count('sessions', 28, 280), count('inquiries', 28, 28)],
    [level('line_friends', 100, '2026-11-01')],
  );

  it('compares the period with the one before and with the baseline pace', () => {
    const current = readings(
      '2026-11-01',
      '2026-11-30',
      [count('sessions', 30, 600), count('inquiries', 30, 60)],
      [level('line_friends', 180, '2026-11-30')],
    );
    const previous = readings(
      '2026-10-01',
      '2026-10-31',
      [count('sessions', 31, 310), count('inquiries', 31, 31)],
      [level('line_friends', 100, '2026-10-31')],
    );
    const report = progressRows(current, previous, baseline, 30);
    const sessions = report.rows.find((row) => row.metric === 'sessions');
    expect(sessions).toMatchObject({
      current: { status: 'measured', value: 600, coveredDays: 30, perDay: 20 },
      previous: { status: 'measured', value: 310, perDay: 10 },
      baseline: { status: 'measured', value: 280, perDay: 10 },
      vsPrevious: { difference: 10, changePct: 100 },
      vsBaseline: { difference: 10, changePct: 100 },
      baselinePace: 300,
      comparedWith: 'baseline',
      verdict: 'improved',
    });
    const friends = report.rows.find((row) => row.metric === 'line_friends');
    expect(friends).toMatchObject({
      current: { status: 'measured', value: 180, observedOn: '2026-11-30' },
      vsBaseline: { difference: 80, changePct: 80 },
      verdict: 'improved',
    });
    expect(friends?.baselinePace).toBeUndefined();
    expect(report.improved).toEqual(['inquiries', 'sessions', 'line_friends']);
    expect(report.declined).toEqual([]);
    expect(report.untracked).toContain('search_clicks');
    expect(report.untracked).not.toContain('sessions');
  });

  it('falls back to the previous period without a baseline, and marks partial coverage', () => {
    const current = readings('2026-12-07', '2026-12-13', [count('new_deals', 3, 30)]);
    const previous = readings('2026-11-30', '2026-12-06', [count('new_deals', 7, 140)]);
    const report = progressRows(current, previous, null, 7);
    const deals = report.rows.find((row) => row.metric === 'new_deals');
    expect(deals).toMatchObject({
      current: { status: 'partial', value: 30, perDay: 10 },
      baseline: null,
      comparedWith: 'previous',
      vsPrevious: { difference: -10, changePct: -50 },
      verdict: 'declined',
    });
    expect(deals?.vsBaseline).toBeUndefined();
    expect(report.declined).toEqual(['new_deals']);
  });

  it('splits money rows by currency and keeps a zero row when nothing was spent', () => {
    const won = (amounts: FlowReading['amounts']): FlowReading => ({
      metric: 'won_value',
      coveredDays: 7,
      amounts,
    });
    const current = readings('2026-12-07', '2026-12-13', [
      won([{ currency: 'THB', value: 5_000_000 }]),
    ]);
    const previous = readings('2026-11-30', '2026-12-06', [
      won([{ currency: 'USD', value: 10_000 }]),
    ]);
    const rows = progressRows(current, previous, null, 7).rows.filter(
      (row) => row.metric === 'won_value',
    );
    expect(rows.map((row) => [row.currency, row.current.value, row.previous.value])).toEqual([
      ['THB', 5_000_000, 0],
      ['USD', 0, 10_000],
    ]);
    const none = progressRows(
      readings('2026-12-07', '2026-12-13', [won([])]),
      readings('2026-11-30', '2026-12-06', []),
      null,
      7,
    ).rows.filter((row) => row.metric === 'won_value');
    expect(none).toMatchObject([
      {
        currency: null,
        current: { value: 0 },
        previous: { status: 'not_tracked' },
        verdict: 'no_comparison',
      },
    ]);
  });

  it('lists every metric as untracked when nothing is measured', () => {
    const empty = readings('2026-12-07', '2026-12-13', []);
    const report = progressRows(empty, empty, empty, 7);
    expect(report.rows).toEqual([]);
    expect(report.untracked).toEqual([...METRIC_KEYS]);
  });

  it('ranks growth from nothing first and keeps at most three highlights', () => {
    const flows = (values: number[]) =>
      (
        [
          'new_deals',
          'deals_won',
          'bookings_requested',
          'bookings_completed',
          'content_published',
        ] as const
      ).map((metric, index) => count(metric, 7, values[index] ?? 0));
    const report = progressRows(
      readings('2026-12-07', '2026-12-13', flows([70, 14, 35, 70, 70])),
      readings('2026-11-30', '2026-12-06', flows([7, 7, 7, 0, 0])),
      null,
      7,
    );
    expect(report.improved).toEqual(['bookings_completed', 'content_published', 'new_deals']);
  });

  it('is total: every metric is a row or untracked, never both', () => {
    const flow = fc.record({
      covered: fc.integer({ min: 0, max: 7 }),
      value: fc.integer({ min: 0, max: 10_000 }),
    });
    fc.assert(
      fc.property(fc.array(flow, { minLength: 3, maxLength: 3 }), (sides) => {
        const [a, b, c] = sides.map((side) =>
          readings('2026-12-07', '2026-12-13', [count('sessions', side.covered, side.value)]),
        );
        if (a === undefined || b === undefined || c === undefined) return;
        const report = progressRows(a, b, c, 7);
        const inRows = report.rows.some((row) => row.metric === 'sessions');
        expect(inRows).not.toBe(report.untracked.includes('sessions'));
        expect(inRows).toBe(sides.some((side) => side.covered > 0));
      }),
    );
  });
});
