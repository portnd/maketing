import { describe, expect, it } from 'vitest';
import { MAX_METRIC_VALUE, summaryWindow, validateMetrics } from './metrics.js';

const metrics = { reach: 1_200, engagements: 85, linkClicks: 12, bookings: 2 };

describe('validateMetrics', () => {
  it('accepts whole numbers from 0 to the cap and returns only the four results', () => {
    expect(validateMetrics({ ...metrics, extra: 1 } as typeof metrics)).toEqual({
      ok: true,
      value: metrics,
    });
    expect(
      validateMetrics({ reach: MAX_METRIC_VALUE, engagements: 0, linkClicks: 0, bookings: 0 }).ok,
    ).toBe(true);
  });

  it.each([
    ['reach', -1],
    ['engagements', 1.5],
    ['linkClicks', MAX_METRIC_VALUE + 1],
    ['bookings', Number.NaN],
  ] as const)('refuses %s = %d', (field, value) => {
    expect(validateMetrics({ ...metrics, [field]: value })).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', details: { field } },
    });
  });
});

describe('summaryWindow', () => {
  it('covers whole Bangkok days, both ends included', () => {
    expect(summaryWindow('2026-11-01', '2026-11-30')).toEqual({
      ok: true,
      value: {
        start: new Date('2026-10-31T17:00:00.000Z'),
        end: new Date('2026-11-30T17:00:00.000Z'),
      },
    });
    expect(summaryWindow('2026-12-02', '2026-12-02').ok).toBe(true);
  });

  it.each([
    ['2026-13-01', '2026-12-01', 'from'],
    ['2026-12-01', 'soon', 'to'],
    ['2026-12-02', '2026-12-01', 'to'],
    ['2025-01-01', '2026-12-01', 'to'],
  ])('refuses %s to %s, naming %s', (from, to, field) => {
    expect(summaryWindow(from, to)).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', details: { field } },
    });
  });
});
