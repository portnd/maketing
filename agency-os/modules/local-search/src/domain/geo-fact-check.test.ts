import type { AppError, Result } from '@agency-os/kernel';
import { describe, expect, it } from 'vitest';
import {
  FACT_TOPICS,
  FIX_TARGETS,
  GEO_ASSISTANTS,
  MAX_ANSWER_AGE_DAYS,
  MAX_ANSWER_EXCERPT_CHARS,
  MAX_FACT_NOTE_CHARS,
  MAX_FIX_CHARS,
  resolveFactCheck,
  validateGeoFactCheck,
  VERDICTS,
  type GeoFactCheckInput,
} from './geo-fact-check.js';

/** The refusal message of a result, or undefined when it succeeded. */
const messageOf = (result: Result<unknown, AppError>): string | undefined =>
  result.ok ? undefined : result.error.message;

const NOW = new Date('2026-12-04T03:00:00.000Z');
const WRONG: GeoFactCheckInput = {
  observationId: '0190a1b2-0000-7000-8000-000000000def',
  assistant: 'chatgpt',
  observedOn: '2026-12-01',
  question: ' ติดตั้งโซลาร์ที่ลำปาง  ร้านไหนดี ',
  answerExcerpt: 'บอกว่าร้านปิดวันอาทิตย์ โทร 0812345678',
  topic: 'hours',
  profileFact: 'เปิดทุกวัน 08:00–17:00',
  verdict: 'outdated',
  proposedFix: ' อัปเดตเวลาเปิดใน Google Business Profile ',
  fixTarget: 'google_business_profile',
};

function refusal(input: GeoFactCheckInput) {
  const result = validateGeoFactCheck(input, NOW);
  if (result.ok) throw new Error('expected a refusal');
  expect(result.error.code).toBe('VALIDATION_FAILED');
  return { message: result.error.message, field: result.error.details?.['field'] };
}

describe('closed lists', () => {
  it('match the database CHECKs', () => {
    expect(GEO_ASSISTANTS).toEqual([
      'chatgpt',
      'gemini',
      'perplexity',
      'google_ai_overviews',
      'copilot',
      'claude',
    ]);
    expect(FACT_TOPICS).toEqual(['price', 'service', 'area', 'hours', 'contact', 'claim', 'other']);
    expect(VERDICTS).toEqual(['accurate', 'inaccurate', 'outdated', 'unsupported_claim']);
    expect(FIX_TARGETS).toHaveLength(6);
  });
});

describe('validateGeoFactCheck', () => {
  it('keeps a wrong answer open with its fix, the excerpt de-identified', () => {
    expect(validateGeoFactCheck(WRONG, NOW)).toEqual({
      ok: true,
      value: {
        observationId: WRONG.observationId,
        assistant: 'chatgpt',
        observedOn: '2026-12-01',
        question: 'ติดตั้งโซลาร์ที่ลำปาง ร้านไหนดี',
        answerExcerpt: 'บอกว่าร้านปิดวันอาทิตย์ โทร [redacted-phone]',
        topic: 'hours',
        profileFact: 'เปิดทุกวัน 08:00–17:00',
        verdict: 'outdated',
        proposedFix: 'อัปเดตเวลาเปิดใน Google Business Profile',
        fixTarget: 'google_business_profile',
        status: 'open',
      },
    });
  });

  it('needs no action and no fix for an accurate answer, and no observation is fine', () => {
    expect(
      validateGeoFactCheck(
        {
          ...WRONG,
          observationId: undefined,
          verdict: 'accurate',
          proposedFix: ' ',
          fixTarget: null,
        },
        NOW,
      ),
    ).toMatchObject({
      ok: true,
      value: { observationId: null, proposedFix: null, fixTarget: null, status: 'no_action' },
    });
  });

  it('refuses a fix on an accurate answer', () => {
    for (const change of [
      { proposedFix: 'x', fixTarget: null },
      { proposedFix: null, fixTarget: 'website' },
    ]) {
      expect(refusal({ ...WRONG, verdict: 'accurate', ...change })).toEqual({
        message: 'Invalid GEO fact check: an accurate answer needs no fix',
        field: 'proposedFix',
      });
    }
  });

  it('needs a fix of the right length and where to make it for a wrong answer', () => {
    expect(refusal({ ...WRONG, proposedFix: '  ' })).toEqual({
      message: 'Invalid GEO fact check: a wrong answer needs a proposed fix of 1–1000 characters',
      field: 'proposedFix',
    });
    expect(refusal({ ...WRONG, proposedFix: undefined }).field).toBe('proposedFix');
    expect(refusal({ ...WRONG, proposedFix: 'x'.repeat(MAX_FIX_CHARS + 1) }).field).toBe(
      'proposedFix',
    );
    expect(validateGeoFactCheck({ ...WRONG, proposedFix: 'x'.repeat(MAX_FIX_CHARS) }, NOW).ok).toBe(
      true,
    );
    expect(refusal({ ...WRONG, fixTarget: undefined }).field).toBe('fixTarget');
    expect(refusal({ ...WRONG, fixTarget: 'the_assistant' }).message).toBe(
      `Invalid GEO fact check: fixTarget must be one of ${FIX_TARGETS.join(', ')}`,
    );
  });

  it('refuses unknown assistants, topics and verdicts', () => {
    expect(refusal({ ...WRONG, assistant: 'bing' })).toEqual({
      message: `Invalid GEO fact check: assistant must be one of ${GEO_ASSISTANTS.join(', ')}`,
      field: 'assistant',
    });
    expect(refusal({ ...WRONG, topic: 'mood' })).toEqual({
      message: `Invalid GEO fact check: topic must be one of ${FACT_TOPICS.join(', ')}`,
      field: 'topic',
    });
    expect(refusal({ ...WRONG, verdict: 'wrong' })).toEqual({
      message: `Invalid GEO fact check: verdict must be one of ${VERDICTS.join(', ')}`,
      field: 'verdict',
    });
  });

  it('refuses stale or future answers, and blank or long text', () => {
    expect(refusal({ ...WRONG, observedOn: '2026-12-05' }).field).toBe('observedOn');
    const stale = new Date(NOW.getTime() - (MAX_ANSWER_AGE_DAYS + 1) * 86_400_000)
      .toISOString()
      .slice(0, 10);
    expect(refusal({ ...WRONG, observedOn: stale }).field).toBe('observedOn');
    expect(refusal({ ...WRONG, question: ' ' }).field).toBe('question');
    expect(refusal({ ...WRONG, profileFact: '' }).field).toBe('profileFact');
    expect(refusal({ ...WRONG, answerExcerpt: ' \n ' })).toEqual({
      message: 'Invalid GEO fact check: answerExcerpt must be 1–1000 characters',
      field: 'answerExcerpt',
    });
    expect(
      refusal({ ...WRONG, answerExcerpt: 'ก'.repeat(MAX_ANSWER_EXCERPT_CHARS + 1) }).field,
    ).toBe('answerExcerpt');
    expect(
      validateGeoFactCheck({ ...WRONG, answerExcerpt: 'ก'.repeat(MAX_ANSWER_EXCERPT_CHARS) }, NOW)
        .ok,
    ).toBe(true);
  });
});

describe('resolveFactCheck', () => {
  it('fixes an open check with a cleaned note, or none', () => {
    expect(resolveFactCheck({ status: 'open' }, ' แก้หน้าเว็บแล้ว ')).toEqual({
      ok: true,
      value: 'แก้หน้าเว็บแล้ว',
    });
    expect(resolveFactCheck({ status: 'open' }, '')).toEqual({ ok: true, value: null });
    expect(resolveFactCheck({ status: 'open' }, 'x'.repeat(MAX_FACT_NOTE_CHARS)).ok).toBe(true);
  });

  it('refuses a check that is not open and a long note', () => {
    for (const status of ['fixed', 'no_action'] as const) {
      const result = resolveFactCheck({ status }, 'x');
      expect(result).toMatchObject({ ok: false, error: { code: 'CONFLICT', details: { status } } });
      expect(messageOf(result)).toBe(`Cannot resolve a fact check that is ${status}`);
    }
    const long = resolveFactCheck({ status: 'open' }, 'x'.repeat(MAX_FACT_NOTE_CHARS + 1));
    expect(long).toMatchObject({ ok: false, error: { details: { field: 'note' } } });
    expect(messageOf(long)).toBe('Invalid GEO fact check: note must be at most 1000 characters');
  });
});
