import { describe, expect, it } from 'vitest';
import {
  isManualMetric,
  isMetricKey,
  MANUAL_METRICS,
  METRIC_KEYS,
  METRICS,
  minorUnitDigits,
  minVolumeOf,
} from './catalogue.js';

describe('metric catalogue', () => {
  it('defines every key once, under its own key', () => {
    expect(Object.keys(METRICS).sort()).toEqual([...METRIC_KEYS].sort());
    for (const key of METRIC_KEYS) expect(METRICS[key].key).toBe(key);
  });

  it('keeps money and ratings to flows and levels that make sense', () => {
    for (const key of METRIC_KEYS) {
      const metric = METRICS[key];
      expect(metric.unit !== 'money' || metric.kind === 'flow').toBe(true);
      expect(metric.unit !== 'rating' || metric.kind === 'level').toBe(true);
      expect(metric.label.length).toBeGreaterThan(0);
    }
  });

  it('lists the manual metrics, which the database CHECK repeats', () => {
    expect(MANUAL_METRICS).toEqual([
      'inquiries',
      'line_friends',
      'facebook_followers',
      'instagram_followers',
      'tiktok_followers',
      'youtube_subscribers',
    ]);
    expect(MANUAL_METRICS).toEqual(METRIC_KEYS.filter((key) => METRICS[key].source === 'manual'));
    expect(isManualMetric('line_friends')).toBe(true);
    expect(isManualMetric('search_clicks')).toBe(false);
    expect(isManualMetric('nope')).toBe(false);
    expect(isMetricKey('toString')).toBe(false);
  });

  it('converts money floors to minor units by currency', () => {
    expect(minorUnitDigits('THB')).toBe(2);
    expect(minorUnitDigits('JPY')).toBe(0);
    expect(minorUnitDigits('not a code')).toBe(2);
    expect(minVolumeOf('won_value', 'THB')).toBe(100_000);
    expect(minVolumeOf('won_value', 'JPY')).toBe(1_000);
    expect(minVolumeOf('won_value', null)).toBe(1_000);
    expect(minVolumeOf('search_clicks', 'THB')).toBe(20);
  });
});
