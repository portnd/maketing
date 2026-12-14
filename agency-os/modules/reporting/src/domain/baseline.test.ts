import { describe, expect, it } from 'vitest';
import {
  baselineWindow,
  fromBaselineMetrics,
  toBaselineMetrics,
  validateBaselineRequest,
  type BaselineMetric,
} from './baseline.js';
import { METRIC_KEYS } from './catalogue.js';
import type { LocalDate } from './period.js';
import { assembleReadings } from './readings.js';

const d = (value: string) => value as LocalDate;
const today = d('2026-12-14');

const field = (result: ReturnType<typeof validateBaselineRequest>) =>
  result.ok ? undefined : result.error.details?.['field'];

describe('validateBaselineRequest', () => {
  it('takes the window from the days before the marketing start, 28 by default', () => {
    const result = validateBaselineRequest(
      { marketingStart: '2026-12-14', note: '  first month  ' },
      today,
    );
    expect(result).toEqual({
      ok: true,
      value: {
        marketingStart: '2026-12-14',
        windowDays: 28,
        window: { from: '2026-11-16', to: '2026-12-13' },
        note: 'first month',
        replaceReason: null,
      },
    });
    expect(baselineWindow(d('2026-12-14'), 90)).toEqual({ from: '2026-09-15', to: '2026-12-13' });
  });

  it('refuses a start that is not a date, in the future or over a year back', () => {
    expect(field(validateBaselineRequest({ marketingStart: '14/12/2026' }, today))).toBe(
      'marketingStart',
    );
    expect(field(validateBaselineRequest({ marketingStart: '2026-12-15' }, today))).toBe(
      'marketingStart',
    );
    expect(field(validateBaselineRequest({ marketingStart: '2025-12-13' }, today))).toBe(
      'marketingStart',
    );
    expect(validateBaselineRequest({ marketingStart: '2025-12-14' }, today).ok).toBe(true);
  });

  it('accepts only the fixed windows and bounded texts', () => {
    expect(
      field(validateBaselineRequest({ marketingStart: '2026-12-01', windowDays: 30 }, today)),
    ).toBe('windowDays');
    expect(
      validateBaselineRequest({ marketingStart: '2026-12-01', windowDays: 56 }, today).ok,
    ).toBe(true);
    expect(
      field(
        validateBaselineRequest({ marketingStart: '2026-12-01', note: 'x'.repeat(1_001) }, today),
      ),
    ).toBe('note');
    expect(
      field(
        validateBaselineRequest(
          { marketingStart: '2026-12-01', replaceReason: 'y'.repeat(501) },
          today,
        ),
      ),
    ).toBe('replaceReason');
    const blank = validateBaselineRequest(
      { marketingStart: '2026-12-01', note: '   ', replaceReason: '' },
      today,
    );
    expect(blank.ok && [blank.value.note, blank.value.replaceReason]).toEqual([null, null]);
  });
});

describe('baseline metrics', () => {
  const window = { from: d('2026-11-16'), to: d('2026-12-13') };
  const readings = assembleReadings(
    window,
    [
      { metric: 'sessions', coveredDays: 28, amounts: [{ currency: null, value: 900 }] },
      { metric: 'new_deals', coveredDays: 10, amounts: [{ currency: null, value: 2 }] },
      { metric: 'won_value', coveredDays: 10, amounts: [] },
      {
        metric: 'revenue',
        coveredDays: 28,
        amounts: [
          { currency: 'THB', value: 120_000 },
          { currency: 'USD', value: 5_000 },
        ],
      },
    ],
    [{ metric: 'line_friends', reading: { value: 240, observedOn: d('2026-12-13') } }],
    METRIC_KEYS,
  );

  it('flattens readings into one stored row per metric and currency', () => {
    const rows = toBaselineMetrics(readings);
    const of = (metric: string) => rows.filter((row) => row.metric === metric);
    expect(of('sessions')).toEqual([
      {
        metric: 'sessions',
        currency: null,
        status: 'measured',
        value: 900,
        coveredDays: 28,
        observedOn: null,
      },
    ]);
    expect(of('new_deals')[0]).toMatchObject({ status: 'partial', value: 2, coveredDays: 10 });
    expect(of('won_value')).toEqual([
      {
        metric: 'won_value',
        currency: null,
        status: 'partial',
        value: 0,
        coveredDays: 10,
        observedOn: null,
      },
    ]);
    expect(of('revenue').map((row) => row.currency)).toEqual(['THB', 'USD']);
    expect(of('search_clicks')).toEqual([
      {
        metric: 'search_clicks',
        currency: null,
        status: 'not_tracked',
        value: null,
        coveredDays: null,
        observedOn: null,
      },
    ]);
    expect(of('line_friends')).toEqual([
      {
        metric: 'line_friends',
        currency: null,
        status: 'measured',
        value: 240,
        coveredDays: null,
        observedOn: '2026-12-13',
      },
    ]);
    expect(of('gbp_rating')[0]?.status).toBe('not_tracked');
    expect(new Set(rows.map((row) => row.metric))).toEqual(new Set(METRIC_KEYS));
  });

  it('rebuilds the same readings from the stored rows', () => {
    const rebuilt = fromBaselineMetrics(window, toBaselineMetrics(readings));
    expect(rebuilt.days).toBe(28);
    for (const reading of readings.flows) {
      expect(rebuilt.flows.find((flow) => flow.metric === reading.metric)).toEqual(reading);
    }
    for (const reading of readings.levels) {
      expect(rebuilt.levels.find((item) => item.metric === reading.metric)).toEqual(reading);
    }
  });

  it('ignores rows of metrics the catalogue no longer has', () => {
    const rows: BaselineMetric[] = [
      {
        metric: 'retired_metric' as never,
        currency: null,
        status: 'measured',
        value: 1,
        coveredDays: 28,
        observedOn: null,
      },
    ];
    const rebuilt = fromBaselineMetrics(window, rows);
    expect(rebuilt.flows).toEqual([]);
    expect(rebuilt.levels).toEqual([]);
  });
});
