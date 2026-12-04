import type { TenantId } from '@agency-os/kernel';
import { describe, expect, it } from 'vitest';
import type { GeoObservationId, GeoQuestionId, ResearchProgramId } from './common.js';
import {
  compareGeo,
  geoSummary,
  latestAnswers,
  prepareGeoObservation,
  prepareGeoQuestion,
  type GeoObservation,
  type GeoObservationInput,
  type GeoQuestion,
} from './geo.js';

const NOW = new Date('2026-12-03T03:00:00Z');
const base = {
  tenantId: '0190a000-0000-7000-8000-000000000002' as TenantId,
  programId: '0190a000-0000-7000-8000-000000000001' as ResearchProgramId,
  recordedBy: { type: 'agent' as const, id: 'claude-chat:u-1' },
  now: NOW,
};

function question(text = 'ซาวด์บาธ กรุงเทพ ที่ไหนดี', id = 'q-1'): GeoQuestion {
  const result = prepareGeoQuestion(
    { question: text, language: 'th' },
    { ...base, id: id as GeoQuestionId },
  );
  if (!result.ok) throw result.error;
  return result.value;
}

const observationContext = { ...base, id: 'o-1' as GeoObservationId, today: '2026-12-03' };

const input = (overrides: Partial<GeoObservationInput> = {}): GeoObservationInput => ({
  assistant: 'chatgpt',
  observedOn: '2026-12-02',
  brandMentioned: true,
  position: 2,
  citedUrls: ['https://brand.example/a#x', 'https://brand.example/a', 'https://rival.example/'],
  competitorsMentioned: ['Rival Studio', ' rival  studio ', 'Gong House'],
  summary: 'แนะนำ 3 ร้าน แบรนด์อยู่อันดับสอง',
  ...overrides,
});

const fieldOf = (result: ReturnType<typeof prepareGeoObservation>) =>
  result.ok ? undefined : (result.error.details?.['reason'] ?? result.error.details?.['field']);

describe('GEO questions and observations', () => {
  it('keys a question lower-cased and cleaned', () => {
    expect(
      prepareGeoQuestion(
        { question: ' Best  SOUND bath? ', language: 'en' },
        { ...base, id: 'q' as GeoQuestionId },
      ),
    ).toMatchObject({
      ok: true,
      value: { question: 'Best SOUND bath?', questionKey: 'best sound bath?' },
    });
    expect(
      prepareGeoQuestion({ question: ' ', language: 'en' }, { ...base, id: 'q' as GeoQuestionId }),
    ).toMatchObject({ ok: false, error: { details: { field: 'question' } } });
    expect(
      prepareGeoQuestion({ question: 'x', language: 'ja' }, { ...base, id: 'q' as GeoQuestionId }),
    ).toMatchObject({ ok: false, error: { details: { field: 'language' } } });
  });

  it('keeps an answer with its cited pages and competitors, each once', () => {
    expect(prepareGeoObservation(input(), question(), observationContext)).toMatchObject({
      ok: true,
      value: {
        questionId: 'q-1',
        assistant: 'chatgpt',
        position: 2,
        citedUrls: ['https://brand.example/a', 'https://rival.example/'],
        competitorsMentioned: ['Rival Studio', 'Gong House'],
        summary: 'แนะนำ 3 ร้าน แบรนด์อยู่อันดับสอง',
      },
    });
  });

  it('keeps an answer that does not mention the brand, without a position or summary', () => {
    expect(
      prepareGeoObservation(
        input({
          brandMentioned: false,
          position: null,
          citedUrls: undefined,
          competitorsMentioned: undefined,
          summary: ' ',
        }),
        question(),
        observationContext,
      ),
    ).toMatchObject({ ok: true, value: { position: null, citedUrls: [], summary: null } });
  });

  it.each([
    ['an unknown assistant', { assistant: 'bard' }, 'assistant'],
    ['a future day', { observedOn: '2026-12-04' }, 'observedOn'],
    ['an old day', { observedOn: '2026-09-03' }, 'observedOn'],
    ['a malformed day', { observedOn: '2026-02-30' }, 'observedOn'],
    ['a mention without a position', { position: null }, 'position'],
    ['a position without a mention', { brandMentioned: false }, 'position'],
    ['position 0', { position: 0 }, 'position'],
    ['position 51', { position: 51 }, 'position'],
    ['a fractional position', { position: 1.5 }, 'position'],
    ['an http citation', { citedUrls: ['http://a.example/'] }, 'citedUrls'],
    [
      'eleven citations',
      { citedUrls: Array.from({ length: 11 }, (_, i) => `https://a.example/${String(i)}`) },
      'citedUrls',
    ],
    ['a blank competitor', { competitorsMentioned: [''] }, 'competitorsMentioned'],
    [
      '21 competitors',
      { competitorsMentioned: Array.from({ length: 21 }, (_, i) => `C${String(i)}`) },
      'competitorsMentioned',
    ],
    ['a long summary', { summary: 's'.repeat(301) }, 'summary'],
    ['a summary naming a handle', { summary: 'ตอบว่าให้ไปถาม @guru' }, 'personal_data_in_summary'],
  ])('refuses %s', (_name, overrides, field) => {
    expect(fieldOf(prepareGeoObservation(input(overrides), question(), observationContext))).toBe(
      field,
    );
  });

  it('accepts a day 90 days back', () => {
    expect(
      prepareGeoObservation(input({ observedOn: '2026-09-04' }), question(), observationContext).ok,
    ).toBe(true);
  });
});

const answer = (
  questionId: string,
  assistant: GeoObservation['assistant'],
  observedOn: string,
  position: number | null,
  competitors: string[] = [],
  citedUrls: string[] = [],
): GeoObservation => ({
  id: `${questionId}-${assistant}-${observedOn}` as GeoObservationId,
  ...base,
  questionId: questionId as GeoQuestionId,
  assistant,
  observedOn,
  brandMentioned: position !== null,
  position,
  citedUrls,
  competitorsMentioned: competitors,
  summary: null,
  createdAt: NOW,
});

describe('share of voice', () => {
  const questions = [question('a', 'q-1'), question('b', 'q-2'), question('c', 'q-3')];

  it('keeps the newest answer per question and assistant', () => {
    const latest = latestAnswers([
      answer('q-1', 'gemini', '2026-11-01', null),
      answer('q-1', 'gemini', '2026-12-01', 1),
      answer('q-1', 'gemini', '2026-11-15', null),
      answer('q-1', 'chatgpt', '2026-11-01', null),
    ]);
    expect(latest.map((row) => `${row.assistant}:${row.observedOn}`).sort()).toEqual([
      'chatgpt:2026-11-01',
      'gemini:2026-12-01',
    ]);
  });

  it('summarises mentions, positions, citations, competitors and share of voice', () => {
    const summary = geoSummary(
      questions,
      [
        answer(
          'q-1',
          'chatgpt',
          '2026-12-01',
          1,
          ['Rival', 'Gong House'],
          ['https://www.brand.example/x'],
        ),
        answer('q-2', 'chatgpt', '2026-12-01', null, ['rival']),
        answer('q-1', 'gemini', '2026-12-02', 4, [], ['https://other.example/']),
        answer('q-2', 'gemini', '2026-11-20', null, ['Gong House']),
        answer('q-x', 'gemini', '2026-12-02', 1, ['Ignored']),
      ],
      'brand.example',
    );
    expect(summary).toEqual({
      questions: 3,
      answeredQuestions: 2,
      assistantsCovered: 2,
      answers: 4,
      brandMentions: 2,
      mentionRate: 0.5,
      averagePosition: 2.5,
      brandCitations: 1,
      competitorMentions: [
        { name: 'Gong House', mentions: 2 },
        { name: 'Rival', mentions: 2 },
      ],
      shareOfVoice: 0.3333,
      latestObservedOn: '2026-12-02',
      byAssistant: [
        {
          assistant: 'chatgpt',
          answered: 2,
          mentions: 1,
          mentionRate: 0.5,
          averagePosition: 1,
          citations: 1,
        },
        {
          assistant: 'gemini',
          answered: 2,
          mentions: 1,
          mentionRate: 0.5,
          averagePosition: 4,
          citations: 0,
        },
      ],
    });
  });

  it('is empty without answers and counts no citations without a brand site', () => {
    expect(geoSummary(questions, [], null)).toMatchObject({
      answers: 0,
      mentionRate: null,
      averagePosition: null,
      shareOfVoice: null,
      latestObservedOn: null,
      byAssistant: [],
    });
    expect(
      geoSummary(
        questions,
        [answer('q-1', 'claude', '2026-12-01', 1, [], ['https://brand.example/'])],
        null,
      ).brandCitations,
    ).toBe(0);
  });

  it('compares the current summary with the baseline and says which points are due', () => {
    const then = geoSummary(
      questions,
      [answer('q-1', 'chatgpt', '2026-11-01', null, ['Rival'])],
      null,
    );
    const now = geoSummary(
      questions,
      [
        answer('q-1', 'chatgpt', '2026-12-02', 2, ['Rival']),
        answer('q-1', 'perplexity', '2026-12-02', 1),
      ],
      null,
    );
    expect(compareGeo({ capturedOn: '2026-11-01', summary: then }, now, '2026-12-03')).toEqual({
      baselineCapturedOn: '2026-11-01',
      daysSinceBaseline: 32,
      due: [30],
      mentionRateDelta: 1,
      shareOfVoiceDelta: 0.6667,
      byAssistant: [
        { assistant: 'chatgpt', mentionRateDelta: 1 },
        { assistant: 'perplexity', mentionRateDelta: null },
      ],
    });
    expect(
      compareGeo({ capturedOn: '2026-12-03', summary: then }, then, '2026-12-03'),
    ).toMatchObject({
      due: [],
      shareOfVoiceDelta: 0,
    });
    expect(
      compareGeo(
        { capturedOn: '2026-08-01', summary: geoSummary(questions, [], null) },
        now,
        '2026-12-03',
      ),
    ).toMatchObject({ due: [30, 90], mentionRateDelta: null });
  });
});
