import type { AppError, Result, TenantId } from '@agency-os/kernel';
import { describe, expect, it } from 'vitest';
import type { CompetitorGapId, CompetitorId, ResearchProgramId } from './common.js';
import {
  coverageOf,
  gapView,
  prepareCompetitor,
  prepareGap,
  type Competitor,
  type GapInput,
} from './competitor.js';
import type { KeywordView } from './keyword.js';

const NOW = new Date('2026-12-03T03:00:00Z');
const EVIDENCE = '0190a000-0000-7000-8000-0000000000e1';
const base = {
  tenantId: '0190a000-0000-7000-8000-000000000002' as TenantId,
  programId: '0190a000-0000-7000-8000-000000000001' as ResearchProgramId,
  recordedBy: { type: 'agent' as const, id: 'claude-chat:u-1' },
  now: NOW,
};
const competitorContext = { ...base, id: '0190a000-0000-7000-8000-0000000000c1' as CompetitorId };
const gapContext = { ...base, id: '0190a000-0000-7000-8000-0000000000a1' as CompetitorGapId };

function competitor(
  name = 'Rival Studio',
  siteUrl = 'https://www.Rival.example/about?x=1',
): Competitor {
  const result = prepareCompetitor({ name, siteUrl }, competitorContext);
  if (!result.ok) throw result.error;
  return result.value;
}

const gapInput = (overrides: Partial<GapInput> = {}): GapInput => ({
  topic: ' ราคาคอร์สองค์กร ',
  cluster: 'Corporate Sound Bath',
  pageUrl: 'https://rival.example/corporate',
  evidenceId: EVIDENCE,
  ...overrides,
});

const reasonOf = (result: Result<unknown, AppError>) =>
  result.ok ? undefined : (result.error.details?.['reason'] ?? result.error.details?.['field']);

describe('prepareCompetitor', () => {
  it('keeps the site as its origin and the host without www', () => {
    expect(competitor()).toMatchObject({
      name: 'Rival Studio',
      siteUrl: 'https://www.rival.example/',
      host: 'rival.example',
      evidenceId: null,
    });
    expect(
      prepareCompetitor(
        { name: 'A', siteUrl: 'https://a.example', evidenceId: EVIDENCE.toUpperCase() },
        competitorContext,
      ),
    ).toMatchObject({ ok: true, value: { evidenceId: EVIDENCE } });
  });

  it.each([
    ['a blank name', { name: ' ', siteUrl: 'https://a.example' }, 'name'],
    ['an http site', { name: 'A', siteUrl: 'http://a.example' }, 'siteUrl'],
    [
      'a malformed evidence id',
      { name: 'A', siteUrl: 'https://a.example', evidenceId: 'x' },
      'evidenceId',
    ],
  ])('refuses %s', (_name, input, field) => {
    expect(reasonOf(prepareCompetitor(input, competitorContext))).toBe(field);
  });
});

describe('prepareGap', () => {
  it('keeps a topic on the competitor’s own page, cluster keyed', () => {
    expect(prepareGap(gapInput({ note: 'มีราคาชัดเจน' }), competitor(), gapContext)).toEqual({
      ok: true,
      value: {
        id: gapContext.id,
        tenantId: base.tenantId,
        programId: base.programId,
        recordedBy: base.recordedBy,
        competitorId: competitorContext.id,
        topic: 'ราคาคอร์สองค์กร',
        cluster: 'corporate sound bath',
        pageUrl: 'https://rival.example/corporate',
        evidenceId: EVIDENCE,
        note: 'มีราคาชัดเจน',
        createdAt: NOW,
      },
    });
  });

  it('accepts a subdomain page and no cluster or note', () => {
    expect(
      prepareGap(
        gapInput({ cluster: ' ', note: null, pageUrl: 'https://blog.rival.example/a' }),
        competitor(),
        gapContext,
      ),
    ).toMatchObject({ ok: true, value: { cluster: null, note: null } });
  });

  it('refuses a page on another site', () => {
    expect(
      reasonOf(
        prepareGap(gapInput({ pageUrl: 'https://other.example/x' }), competitor(), gapContext),
      ),
    ).toBe('page_not_on_competitor_site');
    expect(
      reasonOf(
        prepareGap(gapInput({ pageUrl: 'https://notrival.example/x' }), competitor(), gapContext),
      ),
    ).toBe('page_not_on_competitor_site');
  });

  it('refuses a note that points at a person', () => {
    expect(
      reasonOf(prepareGap(gapInput({ note: 'ดูโพสต์ของ @somchai' }), competitor(), gapContext)),
    ).toBe('personal_data_in_note');
  });

  it.each([
    ['a blank topic', { topic: '' }, 'topic'],
    ['a long cluster', { cluster: 'c'.repeat(81) }, 'cluster'],
    ['an http page', { pageUrl: 'http://rival.example/x' }, 'pageUrl'],
    ['a malformed evidence id', { evidenceId: 'e' }, 'evidenceId'],
    ['a long note', { note: 'n'.repeat(301) }, 'note'],
  ])('refuses %s', (_name, overrides, field) => {
    expect(reasonOf(prepareGap(gapInput(overrides), competitor(), gapContext))).toBe(field);
  });
});

const view = (query: string, cluster: string, position: number | null): KeywordView => ({
  id: query as KeywordView['id'],
  tenantId: base.tenantId,
  programId: base.programId,
  query,
  language: 'th',
  intent: 'commercial',
  cluster,
  source: 'search_console',
  volume: null,
  evidenceId: null,
  mentionsHealth: false,
  recordedBy: base.recordedBy,
  createdAt: NOW,
  updatedAt: NOW,
  ranking: position === null ? null : { position, clicks: 0, impressions: 10 },
  plannerExport: null,
});

describe('gap view', () => {
  it('rates coverage from the best position of the cluster’s keywords', () => {
    expect(coverageOf([])).toEqual({ coverage: 'absent', bestPosition: null });
    expect(coverageOf([view('a', 'x', null)])).toEqual({
      coverage: 'unranked',
      bestPosition: null,
    });
    expect(coverageOf([view('a', 'x', 14), view('b', 'x', 8)])).toEqual({
      coverage: 'top_10',
      bestPosition: 8,
    });
    expect(coverageOf([view('a', 'x', 14)]).coverage).toBe('page_two');
    expect(coverageOf([view('a', 'x', 33)]).coverage).toBe('beyond');
  });

  it('groups topics by cluster, counts competitors and puts gaps first', () => {
    const a = competitor('A', 'https://a.example');
    const b = { ...competitor('B', 'https://b.example'), id: 'c-b' as CompetitorId };
    const gap = (topic: string, cluster: string | null, owner: Competitor, page: string) => {
      const result = prepareGap(
        { topic, cluster, pageUrl: `https://${owner.host}/${page}`, evidenceId: EVIDENCE },
        owner,
        gapContext,
      );
      if (!result.ok) throw result.error;
      return result.value;
    };
    const rows = gapView(
      [
        gap('Corporate prices', 'corporate', a, 'p'),
        gap('Corporate packages', 'corporate', b, 'q'),
        gap('Gong bath', 'gong', a, 'g'),
        gap('Reviews page', null, b, 'r'),
      ],
      [a, b],
      [view('corporate sound bath', 'corporate', 15), view('gong bath', 'gong', 4)],
    );
    expect(rows).toEqual([
      {
        key: 'corporate',
        topic: 'Corporate prices',
        cluster: 'corporate',
        competitors: [
          { id: a.id, name: 'A' },
          { id: 'c-b', name: 'B' },
        ],
        pages: 2,
        coverage: 'page_two',
        bestPosition: 15,
        brandKeywords: 1,
        isGap: true,
      },
      {
        key: 'reviews page',
        topic: 'Reviews page',
        cluster: null,
        competitors: [{ id: 'c-b', name: 'B' }],
        pages: 1,
        coverage: 'absent',
        bestPosition: null,
        brandKeywords: 0,
        isGap: true,
      },
      {
        key: 'gong',
        topic: 'Gong bath',
        cluster: 'gong',
        competitors: [{ id: a.id, name: 'A' }],
        pages: 1,
        coverage: 'top_10',
        bestPosition: 4,
        brandKeywords: 1,
        isGap: false,
      },
    ]);
  });

  it('names a competitor it no longer knows with an empty name', () => {
    const a = competitor('A', 'https://a.example');
    const result = prepareGap(
      { topic: 'x', pageUrl: 'https://a.example/x', evidenceId: EVIDENCE },
      a,
      gapContext,
    );
    if (!result.ok) throw result.error;
    expect(gapView([result.value], [], [])[0]?.competitors).toEqual([{ id: a.id, name: '' }]);
  });
});
