import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { FatigueFlag } from './scorecard.js';
import {
  EXAMPLE_RULE,
  facetFit,
  isStale,
  rankExamples,
  staleMarks,
  type ExampleCandidate,
} from './examples.js';

const NOW = new Date('2026-12-02T03:00:00.000Z');
const DAY = 86_400_000;

const candidate = (overrides: Partial<ExampleCandidate> = {}): ExampleCandidate => ({
  id: 'a',
  similarity: 0.8,
  publishedAt: new Date(NOW.getTime() - 7 * DAY),
  leads: 0,
  format: 'caption',
  channel: 'instagram',
  audience: 'b2c',
  goal: 'line_add',
  ...overrides,
});

const options = { facets: {}, now: NOW, halfLifeWeeks: 6, useLeads: true };

describe('facetFit', () => {
  it('is the share of named facets the item matches, 0 when none is named', () => {
    const item = candidate();
    expect(facetFit(item, {})).toBe(0);
    expect(facetFit(item, { format: 'caption', channel: 'tiktok' })).toBe(0.5);
    expect(facetFit(item, { audience: 'b2c', goal: 'line_add' })).toBe(1);
    expect(facetFit(candidate({ goal: null }), { goal: 'line_add' })).toBe(0);
  });
});

describe('rankExamples', () => {
  it('scores 0.5 similarity + 0.4 log-scaled decayed leads + 0.1 fit', () => {
    const [top, second] = rankExamples(
      [
        candidate({ id: 'close', similarity: 0.9, leads: 0 }),
        candidate({ id: 'winner', similarity: 0.6, leads: 8, publishedAt: NOW }),
      ],
      { ...options, facets: { format: 'caption' } },
    );
    expect(top).toMatchObject({ id: 'winner', decayedLeads: 8, leadScore: 1, fit: 1 });
    expect(top?.score).toBeCloseTo(0.5 * 0.6 + 0.4 + 0.1, 4);
    expect(second).toMatchObject({ id: 'close', leadScore: 0 });
    expect(second?.score).toBeCloseTo(0.45 + 0.1, 4);
  });

  it('halves a result every half-life, so an old win counts less than a recent one', () => {
    const ranked = rankExamples(
      [
        candidate({ id: 'old', leads: 4, publishedAt: new Date(NOW.getTime() - 42 * DAY) }),
        candidate({ id: 'new', leads: 4, publishedAt: NOW }),
      ],
      options,
    );
    expect(ranked.map((item) => item.id)).toEqual(['new', 'old']);
    expect(ranked[1]?.decayedLeads).toBe(2);
    expect(ranked[1]?.leadScore).toBeCloseTo(Math.log1p(2) / Math.log1p(4), 4);
  });

  it('ranks by topic and fit only when there is not enough data', () => {
    const ranked = rankExamples(
      [
        candidate({ id: 'winner', similarity: 0.5, leads: 50 }),
        candidate({ id: 'close', similarity: 0.9 }),
      ],
      { ...options, useLeads: false },
    );
    expect(ranked.map((item) => item.id)).toEqual(['close', 'winner']);
    expect(ranked.every((item) => item.leadScore === 0)).toBe(true);
  });

  it('clamps similarity and breaks ties by recency, then id', () => {
    const ranked = rankExamples(
      [
        candidate({ id: 'b', similarity: -0.4 }),
        candidate({ id: 'a', similarity: -0.1 }),
        candidate({ id: 'c', similarity: 1.2, publishedAt: new Date(NOW.getTime() - DAY) }),
        candidate({ id: 'd', similarity: 1, publishedAt: NOW }),
      ],
      options,
    );
    expect(ranked.map((item) => item.id)).toEqual(['d', 'c', 'a', 'b']);
    expect(ranked[1]?.score).toBe(0.5);
  });

  it('keeps every score within [0, 1] and never ranks a lower score first (property)', () => {
    const arb = fc.array(
      fc.record({
        id: fc.uuid(),
        similarity: fc.double({ min: -1, max: 1, noNaN: true }),
        ageDays: fc.integer({ min: 0, max: EXAMPLE_RULE.lookbackDays }),
        leads: fc.nat(500),
      }),
      { maxLength: EXAMPLE_RULE.candidates },
    );
    fc.assert(
      fc.property(arb, fc.boolean(), (rows, useLeads) => {
        const ranked = rankExamples(
          rows.map((row) =>
            candidate({
              ...row,
              publishedAt: new Date(NOW.getTime() - row.ageDays * DAY),
            }),
          ),
          { ...options, useLeads },
        );
        expect(ranked).toHaveLength(rows.length);
        for (const item of ranked) {
          expect(item.score).toBeGreaterThanOrEqual(0);
          expect(item.score).toBeLessThanOrEqual(1);
          expect(item.leadScore).toBeLessThanOrEqual(1);
        }
        const sorted = ranked.every(
          (item, index) => index === 0 || item.score <= (ranked[index - 1]?.score ?? 1),
        );
        expect(sorted).toBe(true);
      }),
    );
  });
});

describe('staleMarks', () => {
  const flag = (dimension: FatigueFlag['dimension'], value: string): FatigueFlag => ({
    dimension,
    value,
    recentItems: 3,
    baselineItems: 3,
    recentLeadsPerItem: 0,
    baselineLeadsPerItem: 2,
    since: '2026-11-01',
  });
  const context = {
    fatigued: [flag('hookType', 'question'), flag('topic', 'sleep'), flag('format', 'story')],
    fadedSignalIds: new Set(['s-faded']),
    topicOf: (id: string) => (id === 's-sleep' ? 'sleep' : null),
  };

  it('flags fatigued hook types, formats and topics and faded trends', () => {
    const marks = staleMarks(
      { hookType: 'question', format: 'caption', trendSignalIds: ['s-sleep', 's-faded'] },
      context,
    );
    expect(marks).toEqual({
      fatigued: [
        { dimension: 'hookType', value: 'question' },
        { dimension: 'topic', value: 'sleep' },
      ],
      fadedTrendIds: ['s-faded'],
    });
    expect(isStale(marks)).toBe(true);
  });

  it('leaves fresh items unflagged', () => {
    const marks = staleMarks(
      { hookType: null, format: 'caption', trendSignalIds: ['s-other'] },
      context,
    );
    expect(marks).toEqual({ fatigued: [], fadedTrendIds: [] });
    expect(isStale(marks)).toBe(false);
    expect(
      isStale(staleMarks({ hookType: 'number', format: 'story', trendSignalIds: [] }, context)),
    ).toBe(true);
  });
});
