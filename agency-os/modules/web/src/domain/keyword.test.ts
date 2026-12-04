import type { TenantId } from '@agency-os/kernel';
import { describe, expect, it } from 'vitest';
import type { KeywordId, ResearchProgramId } from './common.js';
import {
  prepareKeyword,
  sortUniverse,
  universeStats,
  withRankings,
  type KeywordInput,
} from './keyword.js';

const NOW = new Date('2026-12-03T03:00:00Z');
const EVIDENCE = '0190a000-0000-7000-8000-0000000000e1';
const context = {
  id: '0190a000-0000-7000-8000-000000000010' as KeywordId,
  tenantId: '0190a000-0000-7000-8000-000000000002' as TenantId,
  programId: '0190a000-0000-7000-8000-000000000001' as ResearchProgramId,
  recordedBy: { type: 'agent' as const, id: 'claude-chat:u-1' },
  now: NOW,
};

const input = (overrides: Partial<KeywordInput> = {}): KeywordInput => ({
  query: '  Sound   Bath  Bangkok ',
  language: 'en',
  intent: 'local',
  cluster: 'Sound Bath',
  source: 'search_console',
  ...overrides,
});

const reasonOf = (result: ReturnType<typeof prepareKeyword>) =>
  result.ok ? undefined : (result.error.details?.['reason'] ?? result.error.details?.['field']);

describe('prepareKeyword', () => {
  it('keys the query lower-cased and the cluster too', () => {
    expect(prepareKeyword(input(), context)).toEqual({
      ok: true,
      value: {
        id: context.id,
        tenantId: context.tenantId,
        programId: context.programId,
        recordedBy: context.recordedBy,
        query: 'sound bath bangkok',
        language: 'en',
        intent: 'local',
        cluster: 'sound bath',
        source: 'search_console',
        volume: null,
        evidenceId: null,
        mentionsHealth: false,
        createdAt: NOW,
        updatedAt: NOW,
      },
    });
  });

  it('keeps a chat-recorded query and volume with the evidence they cite', () => {
    const result = prepareKeyword(
      input({
        query: 'ซาวด์บาธ ราคา',
        language: 'th',
        intent: 'commercial',
        source: 'chat_recorded',
        volume: { min: 100, max: 1000, source: 'chat_recorded' },
        evidenceId: EVIDENCE.toUpperCase(),
      }),
      context,
    );
    expect(result).toMatchObject({
      ok: true,
      value: {
        query: 'ซาวด์บาธ ราคา',
        volume: { min: 100, max: 1000, source: 'chat_recorded' },
        evidenceId: EVIDENCE,
      },
    });
  });

  it('flags demand that names a health condition instead of refusing it', () => {
    expect(prepareKeyword(input({ query: 'ซาวด์บาธ แก้นอนไม่หลับ' }), context)).toMatchObject({
      ok: true,
      value: { mentionsHealth: true },
    });
  });

  it('takes Keyword Planner rows only from the collector', () => {
    expect(reasonOf(prepareKeyword(input({ source: 'keyword_planner' }), context))).toBe(
      'collector_only_source',
    );
    expect(
      reasonOf(
        prepareKeyword(
          input({ volume: { min: 10, max: 100, source: 'keyword_planner' } }),
          context,
        ),
      ),
    ).toBe('collector_only_source');
    expect(
      prepareKeyword(
        input({
          source: 'keyword_planner',
          volume: { min: 10, max: 100, source: 'keyword_planner' },
        }),
        { ...context, fromCollector: true },
      ),
    ).toMatchObject({ ok: true, value: { source: 'keyword_planner' } });
  });

  it('requires evidence for what the chat saw', () => {
    expect(reasonOf(prepareKeyword(input({ source: 'chat_recorded' }), context))).toBe(
      'evidence_required',
    );
    const volume = prepareKeyword(
      input({ volume: { min: 1, max: 2, source: 'chat_recorded' } }),
      context,
    );
    expect(volume).toMatchObject({
      ok: false,
      error: { details: { reason: 'evidence_required', field: 'volume' } },
    });
  });

  it.each([
    ['a blank query', { query: ' ' }, 'query'],
    ['a long query', { query: 'q'.repeat(151) }, 'query'],
    ['another language', { language: 'ja' }, 'language'],
    ['an unknown intent', { intent: 'viral' }, 'intent'],
    ['a blank cluster', { cluster: '' }, 'cluster'],
    ['an unknown source', { source: 'ahrefs' }, 'source'],
    ['an unknown volume source', { volume: { min: 1, max: 2, source: 'semrush' } }, 'volume'],
    [
      'an inverted range',
      { volume: { min: 5, max: 2, source: 'chat_recorded' }, evidenceId: EVIDENCE },
      'volume',
    ],
    [
      'a negative range',
      { volume: { min: -1, max: 2, source: 'chat_recorded' }, evidenceId: EVIDENCE },
      'volume',
    ],
    [
      'a fractional range',
      { volume: { min: 1.5, max: 2, source: 'chat_recorded' }, evidenceId: EVIDENCE },
      'volume',
    ],
    [
      'a huge range',
      { volume: { min: 1, max: 2e10, source: 'chat_recorded' }, evidenceId: EVIDENCE },
      'volume',
    ],
    ['a malformed evidence id', { evidenceId: 'e-1' }, 'evidenceId'],
  ])('refuses %s', (_name, overrides, field) => {
    expect(reasonOf(prepareKeyword(input(overrides as Partial<KeywordInput>), context))).toBe(
      field,
    );
  });
});

describe('universe views', () => {
  const keyword = (query: string, cluster: string, intent = 'local') => {
    const result = prepareKeyword(input({ query, cluster, intent }), context);
    if (!result.ok) throw result.error;
    return result.value;
  };

  it('attaches rankings by query, rounded to one decimal', () => {
    const views = withRankings(
      [keyword('sound bath', 'a'), keyword('gong bath', 'a')],
      [{ query: 'Sound Bath', position: 4.26, clicks: 3, impressions: 90 }],
    );
    expect(views.map((view) => view.ranking)).toEqual([
      { position: 4.3, clicks: 3, impressions: 90 },
      null,
    ]);
  });

  it('sorts by cluster, then impressions, then query', () => {
    const views = withRankings(
      [keyword('c', 'b'), keyword('b', 'a'), keyword('a', 'a'), keyword('d', 'a')],
      [{ query: 'd', position: 3, clicks: 1, impressions: 50 }],
    );
    expect(sortUniverse(views).map((view) => view.query)).toEqual(['d', 'a', 'b', 'c']);
  });

  it('counts the universe by intent, cluster, volume and ranking', () => {
    const views = withRankings(
      [
        keyword('a', 'x', 'informational'),
        keyword('b', 'x'),
        keyword('c', 'y', 'transactional'),
        keyword('นอนไม่หลับ', 'y'),
      ],
      [
        { query: 'a', position: 4, clicks: 1, impressions: 10 },
        { query: 'b', position: 14, clicks: 0, impressions: 10 },
      ],
    );
    expect(universeStats(views)).toEqual({
      total: 4,
      clusters: 2,
      byIntent: { informational: 1, commercial: 0, transactional: 1, navigational: 0, local: 2 },
      withVolume: 0,
      ranking: 2,
      rankingTop10: 1,
      mentionsHealth: 1,
    });
  });
});
