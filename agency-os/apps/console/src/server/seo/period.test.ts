import { describe, expect, it } from 'vitest';
import { DEFAULT_PERIOD, parseReportPeriod } from './period';

describe('report period', () => {
  it.each([
    ['28', 28],
    ['56', 56],
    ['90', 90],
  ] as const)('accepts %s days', (raw, expected) => {
    expect(parseReportPeriod(raw)).toBe(expected);
  });

  it.each([undefined, '', '7', '1000', 'abc', ' 28', '28.0'])(
    'falls back to the default for %j',
    (raw) => {
      expect(parseReportPeriod(raw)).toBe(DEFAULT_PERIOD);
    },
  );

  it('reads the first value when a parameter repeats', () => {
    expect(parseReportPeriod(['90', '28'])).toBe(90);
  });
});
