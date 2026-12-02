import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { firstNonZero } from './compare.js';
import { recencyWeight } from './decay.js';
import {
  growthScore,
  momentum,
  MOMENTUM_RULE,
  nextState,
  TREND_STATE_RULE,
  type MomentumObservation,
} from './lifecycle.js';
import { queryTrend, risingQueries, RISING_RULE } from './rising-queries.js';
import {
  addDays,
  ageInDays,
  bangkokDate,
  bangkokMidnight,
  daysBetween,
  parseDate,
  weekStart,
} from './time.js';
import {
  citedUrl,
  cleanLine,
  matchRelations,
  topicKeyOf,
  validateSignalInput,
  type SignalInput,
} from './trend-signal.js';

const TODAY = '2026-12-02';

describe('time', () => {
  it('works in Bangkok days', () => {
    expect(bangkokDate(new Date('2026-12-01T17:00:00Z'))).toBe('2026-12-02');
    expect(bangkokDate(new Date('2026-12-01T16:59:59Z'))).toBe('2026-12-01');
    expect(bangkokMidnight('2026-12-02').toISOString()).toBe('2026-12-01T17:00:00.000Z');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(daysBetween('2026-12-01', '2026-11-30')).toBe(-1);
    expect(weekStart('2026-12-06')).toBe('2026-11-30');
    expect(weekStart('2026-11-30')).toBe('2026-11-30');
    expect(parseDate('2026-02-30')).toBeUndefined();
    expect(parseDate('2026-2-3')).toBeUndefined();
    expect(parseDate('2026-02-28')).toBe('2026-02-28');
    expect(ageInDays(new Date('2026-12-03'), new Date('2026-12-02'))).toBe(0);
    expect(firstNonZero(0, 0, -2, 5)).toBe(-2);
    expect(firstNonZero()).toBe(0);
  });
});

describe('recency decay', () => {
  it('halves every half-life and never exceeds 1', () => {
    expect(recencyWeight(0, 6)).toBe(1);
    expect(recencyWeight(42, 6)).toBeCloseTo(0.5);
    expect(recencyWeight(84, 6)).toBeCloseTo(0.25);
    expect(recencyWeight(-5, 6)).toBe(1);
  });

  it('never weighs an older result above a newer one (property)', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 1000, noNaN: true }),
        fc.double({ min: 0, max: 1000, noNaN: true }),
        fc.integer({ min: 1, max: 52 }),
        (a, b, halfLife) => {
          const [newer, older] = a <= b ? [a, b] : [b, a];
          expect(recencyWeight(older, halfLife)).toBeLessThanOrEqual(
            recencyWeight(newer, halfLife),
          );
        },
      ),
    );
  });
});

describe('trend signal input', () => {
  const input = (overrides: Partial<SignalInput> = {}): SignalInput => ({
    topic: '  Sound   Bath ช่วงปีใหม่ ',
    summary: 'คลิปซาวด์บาธช่วงปีใหม่มียอดวิวสูงขึ้น',
    sourceType: 'youtube',
    sourceUrl: 'https://www.youtube.com/results?search_query=sound+bath#top',
    metricText: 'top 10 videos: median 120k views',
    observedOn: TODAY,
    relatedOffer: 'Sound bath at home',
    ...overrides,
  });

  it('normalises a valid signal', () => {
    const result = validateSignalInput(input({ growthPct: 40 }), TODAY);
    expect(result).toEqual({
      ok: true,
      value: {
        topic: 'Sound Bath ช่วงปีใหม่',
        topicKey: 'sound bath ช่วงปีใหม่',
        summary: 'คลิปซาวด์บาธช่วงปีใหม่มียอดวิวสูงขึ้น',
        sourceType: 'youtube',
        sourceUrl: 'https://www.youtube.com/results?search_query=sound+bath',
        metricText: 'top 10 videos: median 120k views',
        observedOn: TODAY,
        growthPct: 40,
        relatedOffer: 'Sound bath at home',
        relatedAudience: null,
      },
    });
  });

  it.each([
    [{ topic: '   ' }, 'topic'],
    [{ topic: 'ก'.repeat(201) }, 'topic'],
    [{ summary: '' }, 'summary'],
    [{ summary: 'a'.repeat(1001) }, 'summary'],
    [{ metricText: '' }, 'metricText'],
    [{ sourceType: 'search_console_rising' }, 'sourceType'],
    [{ sourceType: 'twitter' }, 'sourceType'],
    [{ sourceUrl: 'http://example.com' }, 'sourceUrl'],
    [{ sourceUrl: 'https://user:pass@example.com' }, 'sourceUrl'],
    [{ sourceUrl: 'not a url' }, 'sourceUrl'],
    [{ sourceUrl: `https://e.com/${'a'.repeat(2100)}` }, 'sourceUrl'],
    [{ observedOn: '2026-12-03' }, 'observedOn'],
    [{ observedOn: addDays(TODAY, -91) }, 'observedOn'],
    [{ observedOn: 'yesterday' }, 'observedOn'],
    [{ growthPct: -101 }, 'growthPct'],
    [{ growthPct: 1.5 }, 'growthPct'],
    [{ relatedOffer: 'x'.repeat(201) }, 'relatedOffer'],
    [{ relatedAudience: 'x'.repeat(201) }, 'relatedAudience'],
    [{ relatedOffer: undefined }, 'relatedOffer'],
  ] as const)('refuses %o (%s)', (overrides, field) => {
    expect(validateSignalInput(input(overrides), TODAY)).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', details: { field } },
    });
  });

  it('keys topics without case, width, invisible characters or extra spaces', () => {
    expect(topicKeyOf('ＳＯＵＮＤ​  bath')).toBe('sound bath');
    expect(cleanLine(' a\n\tb ')).toBe('a b');
    expect(citedUrl('  ')).toBeUndefined();
    expect(citedUrl('https://a.co/x y')).toBeUndefined();
  });

  it('links to an offer or audience of the approved profile, as it is listed there', () => {
    const profile = { offers: ['Sound Bath at Home'], audiences: ['HR teams'] };
    expect(
      matchRelations({ relatedOffer: 'sound bath  at home', relatedAudience: 'hr TEAMS' }, profile),
    ).toEqual({
      ok: true,
      value: { relatedOffer: 'Sound Bath at Home', relatedAudience: 'HR teams' },
    });
    expect(matchRelations({ relatedOffer: 'Yoga', relatedAudience: null }, profile)).toMatchObject({
      ok: false,
      error: { details: { field: 'relatedOffer' } },
    });
    expect(matchRelations({ relatedOffer: null, relatedAudience: 'CEOs' }, profile)).toMatchObject({
      ok: false,
      error: { details: { field: 'relatedAudience' } },
    });
  });
});

describe('rising Search Console queries', () => {
  it('flags new queries and those that grew by the rule, strongest first', () => {
    const rows = [
      { query: 'flat', recentImpressions: 100, baselineImpressions: 400 },
      { query: 'grew', recentImpressions: 100, baselineImpressions: 200 },
      { query: 'grew more', recentImpressions: 300, baselineImpressions: 200 },
      { query: 'new', recentImpressions: 30, baselineImpressions: 0 },
      { query: 'too small', recentImpressions: 29, baselineImpressions: 0 },
      { query: 'small step', recentImpressions: 30, baselineImpressions: 80 },
      { query: 'x'.repeat(201), recentImpressions: 500, baselineImpressions: 0 },
    ];
    expect(risingQueries(rows).map((trend) => trend.query)).toEqual(['new', 'grew more', 'grew']);
  });

  it('describes the numbers in its own words', () => {
    expect(queryTrend({ query: 'Q', recentImpressions: 30, baselineImpressions: 0 })).toMatchObject(
      {
        isNew: true,
        growthPct: null,
        topicKey: 'q',
        metricText: 'new query: 30 impressions in 7 days, none in the 4 weeks before',
      },
    );
    expect(
      queryTrend({ query: 'q', recentImpressions: 100, baselineImpressions: 200 }),
    ).toMatchObject({
      isNew: false,
      growthPct: 100,
      rising: true,
      metricText: '100 impressions in 7 days vs 50.0/week over the 4 weeks before (+100%)',
    });
    expect(
      queryTrend({ query: 'q', recentImpressions: 10, baselineImpressions: 200 }),
    ).toMatchObject({
      growthPct: -80,
      rising: false,
      metricText: '10 impressions in 7 days vs 50.0/week over the 4 weeks before (-80%)',
    });
    expect(queryTrend({ query: 'q', recentImpressions: 0, baselineImpressions: 0 })).toMatchObject({
      isNew: false,
      growthPct: null,
      rising: false,
    });
  });

  it('never calls a query rising below the minimum impressions (property)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: RISING_RULE.minRecentImpressions - 1 }),
        fc.integer({ min: 0, max: 10_000 }),
        (recent, baseline) => {
          expect(
            queryTrend({ query: 'q', recentImpressions: recent, baselineImpressions: baseline })
              .rising,
          ).toBe(false);
        },
      ),
    );
  });
});

describe('momentum', () => {
  const obs = (
    observedOn: string,
    growthPct: number | null,
    isNew = false,
  ): MomentumObservation => ({
    observedOn,
    growthPct,
    isNew,
  });

  it('scores growth on a log scale', () => {
    expect(growthScore({ growthPct: null, isNew: true })).toBe(1);
    expect(growthScore({ growthPct: null, isNew: false })).toBe(MOMENTUM_RULE.unknownGrowth);
    expect(growthScore({ growthPct: 0, isNew: false })).toBe(0);
    expect(growthScore({ growthPct: -50, isNew: false })).toBe(0);
    expect(growthScore({ growthPct: -200, isNew: false })).toBe(0);
    expect(growthScore({ growthPct: 100, isNew: false })).toBeCloseTo(1 / 3);
    expect(growthScore({ growthPct: 700, isNew: false })).toBe(1);
    expect(growthScore({ growthPct: 5000, isNew: false })).toBe(1);
  });

  it('combines growth, freshness and support', () => {
    expect(momentum([], TODAY)).toBe(0);
    expect(momentum([obs(addDays(TODAY, 1), 700)], TODAY)).toBe(0);
    expect(momentum([obs(TODAY, 700)], TODAY)).toBe(70);
    expect(
      momentum(
        [
          obs(TODAY, 700),
          obs(addDays(TODAY, -1), 10),
          obs(addDays(TODAY, -2), null),
          obs(addDays(TODAY, -3), null, true),
        ],
        TODAY,
      ),
    ).toBe(100);
    expect(momentum([obs(addDays(TODAY, -7), 700)], TODAY)).toBe(35);
    // Sightings that no longer show growth are no support.
    expect(
      momentum([obs(TODAY, -10), obs(addDays(TODAY, -1), -20), obs(addDays(TODAY, -2), 0)], TODAY),
    ).toBe(0);
    // Support only counts the last 14 days.
    expect(
      momentum(
        [obs(TODAY, null), obs(addDays(TODAY, -14), null), obs(addDays(TODAY, -20), null)],
        TODAY,
      ),
    ).toBe(35);
  });

  it('stays within 0–100 and never rises as the last sighting ages (property)', () => {
    const observation = fc.record({
      offset: fc.integer({ min: 0, max: 60 }),
      growthPct: fc.option(fc.integer({ min: -100, max: 100_000 })),
      isNew: fc.boolean(),
    });
    fc.assert(
      fc.property(
        fc.array(observation, { maxLength: 12 }),
        fc.integer({ min: 1, max: 30 }),
        (rows, later) => {
          const list = rows.map((row) =>
            obs(addDays(TODAY, -row.offset), row.growthPct, row.isNew),
          );
          const now = momentum(list, TODAY);
          expect(now).toBeGreaterThanOrEqual(0);
          expect(now).toBeLessThanOrEqual(100);
          expect(momentum(list, addDays(TODAY, later))).toBeLessThanOrEqual(now);
        },
      ),
    );
  });
});

describe('trend lifecycle', () => {
  const state = (overrides: Partial<Parameters<typeof nextState>[0]>) =>
    nextState({
      momentum: 50,
      previousMomentum: null,
      previousState: null,
      previousPeak: 0,
      daysSinceObserved: 0,
      ...overrides,
    });

  it('moves rising → peak → declining → faded and starts afresh after fading', () => {
    expect(state({})).toEqual({ state: 'rising', peak: 50 });
    expect(
      state({ momentum: 60, previousMomentum: 50, previousState: 'rising', previousPeak: 50 }),
    ).toEqual({
      state: 'rising',
      peak: 60,
    });
    expect(
      state({ momentum: 57, previousMomentum: 60, previousState: 'rising', previousPeak: 60 }),
    ).toEqual({
      state: 'peak',
      peak: 60,
    });
    expect(
      state({ momentum: 57, previousMomentum: 57, previousState: 'peak', previousPeak: 60 }),
    ).toEqual({
      state: 'peak',
      peak: 60,
    });
    expect(
      state({ momentum: 57, previousMomentum: 57, previousState: 'rising', previousPeak: 60 }),
    ).toEqual({
      state: 'rising',
      peak: 60,
    });
    expect(
      state({ momentum: 40, previousMomentum: 57, previousState: 'peak', previousPeak: 60 }),
    ).toEqual({
      state: 'declining',
      peak: 60,
    });
    expect(
      state({ momentum: 55, previousMomentum: 40, previousState: 'declining', previousPeak: 60 }),
    ).toEqual({
      state: 'rising',
      peak: 60,
    });
    expect(
      state({ momentum: 9, previousMomentum: 40, previousState: 'declining', previousPeak: 60 }),
    ).toEqual({
      state: 'faded',
      peak: 60,
    });
    expect(
      state({ momentum: 40, daysSinceObserved: TREND_STATE_RULE.unobservedFadeDays }),
    ).toMatchObject({
      state: 'faded',
    });
    expect(
      state({ momentum: 30, previousMomentum: 5, previousState: 'faded', previousPeak: 90 }),
    ).toEqual({
      state: 'rising',
      peak: 30,
    });
  });

  it('fades below the threshold and never reports a peak below its momentum (property)', () => {
    const states = fc.constantFrom('rising', 'peak', 'declining', 'faded', null);
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 100 }),
        fc.option(fc.integer({ min: 0, max: 100 })),
        states,
        fc.integer({ min: 0, max: 100 }),
        fc.integer({ min: 0, max: 60 }),
        (value, previous, previousState, peak, days) => {
          const outcome = nextState({
            momentum: value,
            previousMomentum: previous,
            previousState,
            previousPeak: peak,
            daysSinceObserved: days,
          });
          expect(outcome.peak).toBeGreaterThanOrEqual(value);
          expect(value >= TREND_STATE_RULE.fadedBelow || outcome.state === 'faded').toBe(true);
        },
      ),
    );
  });
});
