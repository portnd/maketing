import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  expectedCtr,
  isOnPageTwo,
  pageTwoOpportunities,
  TARGET_POSITION,
  type QueryPagePerformance,
} from './seo-opportunities.js';

const row = (overrides: Partial<QueryPagePerformance> = {}): QueryPagePerformance => ({
  query: 'ติดโซล่าเซลล์ ลำปาง',
  page: 'https://je.co.th/areas/lampang/',
  clicks: 2,
  impressions: 400,
  position: 13.2,
  ...overrides,
});

const OPTIONS = { minImpressions: 10, limit: 100 };

describe('page two', () => {
  it.each([
    [10.49, false],
    [10.5, true],
    [15, true],
    [20.49, true],
    [20.5, false],
    [3, false],
  ])('position %d is on page two: %s', (position, expected) => {
    expect(isOnPageTwo(position)).toBe(expected);
  });

  it('expects click-through only on page one, falling with position', () => {
    expect(expectedCtr(1)).toBeGreaterThan(expectedCtr(2));
    expect(expectedCtr(4.6)).toBe(expectedCtr(5));
    expect(expectedCtr(10)).toBeGreaterThan(0);
    expect(expectedCtr(11)).toBe(0);
    expect(expectedCtr(0.2)).toBe(0);
  });
});

describe('pageTwoOpportunities', () => {
  it('estimates the clicks a page-two term would gain at the target position', () => {
    const [only] = pageTwoOpportunities([row()], OPTIONS);
    expect(only).toEqual({
      ...row(),
      ctr: 2 / 400,
      potentialClicks: Math.round(400 * expectedCtr(TARGET_POSITION) - 2),
    });
  });

  it('leaves out page one, page three and terms with too few impressions', () => {
    const rows = [
      row({ query: 'page one', position: 4 }),
      row({ query: 'page three', position: 24 }),
      row({ query: 'too few', impressions: 9 }),
      row({ query: 'kept', impressions: 10 }),
    ];
    expect(pageTwoOpportunities(rows, OPTIONS).map((r) => r.query)).toEqual(['kept']);
  });

  it('ranks by estimated gain, then impressions, then term and page', () => {
    const rows = [
      row({ query: 'b', impressions: 100, clicks: 0 }),
      row({ query: 'big', impressions: 1_000, clicks: 0 }),
      row({ query: 'a', impressions: 100, clicks: 0, page: 'https://je.co.th/z' }),
      row({ query: 'a', impressions: 100, clicks: 0, page: 'https://je.co.th/a' }),
    ];
    expect(pageTwoOpportunities(rows, OPTIONS).map((r) => `${r.query} ${r.page}`)).toEqual([
      'big https://je.co.th/areas/lampang/',
      'a https://je.co.th/a',
      'a https://je.co.th/z',
      'b https://je.co.th/areas/lampang/',
    ]);
  });

  it('never estimates a negative gain for a term already earning many clicks', () => {
    const [only] = pageTwoOpportunities([row({ impressions: 100, clicks: 60 })], OPTIONS);
    expect(only?.potentialClicks).toBe(0);
  });

  it('keeps at most the limit', () => {
    const rows = Array.from({ length: 5 }, (_, i) => row({ query: `q${String(i)}` }));
    expect(pageTwoOpportunities(rows, { ...OPTIONS, limit: 2 })).toHaveLength(2);
  });

  it('handles a term with no impressions without dividing by zero', () => {
    const [only] = pageTwoOpportunities([row({ impressions: 0, clicks: 0 })], {
      ...OPTIONS,
      minImpressions: 0,
    });
    expect(only?.ctr).toBe(0);
  });

  it('only ever returns page-two terms, sorted, within the limit (property)', () => {
    const rowArb = fc.record({
      query: fc.string({ minLength: 1, maxLength: 8 }),
      page: fc.constantFrom('https://a.co/', 'https://a.co/b'),
      impressions: fc.integer({ min: 0, max: 10_000 }),
      position: fc.double({ min: 1, max: 60, noNaN: true }),
    });
    fc.assert(
      fc.property(
        fc.array(
          rowArb.chain((r) =>
            fc.integer({ min: 0, max: r.impressions }).map((clicks) => ({ ...r, clicks })),
          ),
        ),
        fc.integer({ min: 0, max: 50 }),
        fc.integer({ min: 1, max: 20 }),
        (rows, minImpressions, limit) => {
          const result = pageTwoOpportunities(rows, { minImpressions, limit });
          expect(result.length).toBeLessThanOrEqual(limit);
          for (const r of result) {
            expect(isOnPageTwo(r.position)).toBe(true);
            expect(r.impressions).toBeGreaterThanOrEqual(minImpressions);
            expect(r.potentialClicks).toBeGreaterThanOrEqual(0);
          }
          result.reduce(
            (previous, current) => {
              expect(previous.potentialClicks).toBeGreaterThanOrEqual(current.potentialClicks);
              return current;
            },
            result[0] ?? { potentialClicks: Number.POSITIVE_INFINITY },
          );
        },
      ),
    );
  });
});
