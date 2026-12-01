import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { minorUnitDigits, parseGa4Report, toMinorUnits } from './ga4.js';

const fixture = JSON.parse(
  readFileSync(new URL('../../test/fixtures/ga4-run-report.json', import.meta.url), 'utf8'),
) as {
  rows: { dimensionValues: { value: string }[]; metricValues: { value: string }[] }[];
} & Record<string, unknown>;

const withRow = (dimensions: string[], metrics: string[]) => ({
  ...fixture,
  rows: [
    {
      dimensionValues: dimensions.map((value) => ({ value })),
      metricValues: metrics.map((value) => ({ value })),
    },
  ],
});
const DIMS = ['20261120', 'Direct', '(direct)', '(none)', '(direct)', '/', 'mobile'];
const METRICS = ['1', '1', '1', '1', '0', '0'];

describe('minor units', () => {
  it.each([
    ['THB', 2],
    ['USD', 2],
    ['JPY', 0],
    ['KWD', 3],
  ])('%s has %i minor digits', (currency, digits) => {
    expect(minorUnitDigits(currency)).toBe(digits);
  });

  it.each([
    ['3500', 'THB', 350_000],
    ['1500.5', 'THB', 150_050],
    ['-120.25', 'THB', -12_025],
    ['0.005', 'USD', 1],
    ['-0.005', 'USD', -1],
    ['1200', 'JPY', 1_200],
    ['1.5e2', 'THB', 15_000],
  ])('%s %s is %i minor units', (amount, currency, expected) => {
    expect(toMinorUnits(amount, currency)).toBe(expected);
  });

  it.each([
    '',
    'abc',
    '1,000',
    'NaN',
    '1e400',
    '0x10',
    ' 1',
    '--1',
    '1.2.3',
    'Infinity',
    '9'.repeat(41),
  ])('rejects %j', (amount) => {
    expect(toMinorUnits(amount, 'THB')).toBeUndefined();
  });
});

describe('parseGa4Report', () => {
  it('maps the documented response shape, keeping "(other)" rows and refunds', () => {
    const parsed = parseGa4Report(fixture);
    expect(parsed).toEqual({
      ok: true,
      page: {
        rowCount: 2,
        pageRows: 2,
        facts: [
          {
            date: '2026-11-20',
            channelGroup: 'Organic Search',
            source: 'google',
            medium: 'organic',
            campaign: '(organic)',
            landingPage: '/corporate-sound-bath',
            device: 'desktop',
            sessions: 14,
            totalUsers: 12,
            newUsers: 9,
            engagedSessions: 10,
            keyEvents: 2,
            revenueMinor: 350_000,
            currency: 'THB',
          },
          expect.objectContaining({ landingPage: '(other)', revenueMinor: -12_025 }),
        ],
      },
    });
  });

  it('accepts an empty report (no traffic that week), with or without a row count', () => {
    const empty = { ok: true, page: { facts: [], rowCount: 0, pageRows: 0 } };
    expect(parseGa4Report({ rowCount: 0, metadata: {} })).toEqual(empty);
    expect(parseGa4Report({})).toEqual(empty);
  });

  it('counts the rows on the page when the report omits rowCount', () => {
    const { rowCount: _omitted, ...withoutCount } = fixture;
    const parsed = parseGa4Report(withoutCount);
    expect(parsed.ok && parsed.page.rowCount).toBe(2);
  });

  it.each([
    ['not an object', 'nope', 'body is outside the contract'],
    [
      'reordered dimensions',
      { ...fixture, dimensionHeaders: [...(fixture['dimensionHeaders'] as object[])].reverse() },
      'headers',
    ],
    [
      'a missing metric',
      { ...fixture, metricHeaders: (fixture['metricHeaders'] as object[]).slice(1) },
      'headers',
    ],
    ['no currency', { ...fixture, metadata: {} }, 'no currency'],
    ['a bad date', withRow(['2026-11-20', ...DIMS.slice(1)], METRICS), 'row 0'],
    ['an impossible date', withRow(['20260230', ...DIMS.slice(1)], METRICS), 'row 0'],
    ['a fractional count', withRow(DIMS, ['1.5', '1', '1', '1', '0', '0']), 'row 0'],
    ['unparseable revenue', withRow(DIMS, ['1', '1', '1', '1', '0', 'n/a']), 'row 0'],
    ['an empty label', withRow([...DIMS.slice(0, 6), ''], METRICS), 'row 0'],
    ['too few values', withRow(DIMS.slice(0, 3), METRICS), 'row 0'],
    [
      'more engaged sessions than sessions',
      withRow(DIMS, ['1', '1', '1', '2', '0', '0']),
      'more engaged sessions',
    ],
    [
      'a count beyond safe integers',
      withRow(DIMS, ['99999999999999999999', '1', '1', '1', '0', '0']),
      'row 0',
    ],
    ['too few metric values', withRow(DIMS, ['1', '1', '1', '1', '0']), 'row 0'],
    [
      'an over-long label',
      withRow([...DIMS.slice(0, 5), `/${'a'.repeat(2048)}`, 'mobile'], METRICS),
      'row 0',
    ],
  ])('rejects %s', (_case, body, reason) => {
    const parsed = parseGa4Report(body);
    expect(parsed.ok).toBe(false);
    expect(parsed.ok ? '' : parsed.reason).toContain(reason);
  });
});
