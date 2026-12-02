import type { TenantId } from '@agency-os/kernel';
import { describe, expect, it } from 'vitest';
import {
  CLOCK_SKEW_MS,
  MAX_CONTEXT_CHARS,
  MAX_QUESTION_AGE_DAYS,
  MAX_QUESTION_CHARS,
  prepareQuestion,
  type BrandId,
  type QuestionId,
} from './question.js';

const NOW = new Date('2026-12-02T03:00:00.000Z');
const CONTEXT = {
  id: '01938f3e-0000-7000-8000-000000000001' as QuestionId,
  tenantId: '01938f3e-0000-7000-8000-0000000000a1' as TenantId,
  brandId: '01938f3e-0000-7000-8000-0000000000b1' as BrandId,
  recordedBy: { type: 'agent' as const, id: 'claude-chat:user-1' },
  now: NOW,
};

const DAY_MS = 24 * 60 * 60 * 1000;

function prepared(input: Parameters<typeof prepareQuestion>[0]) {
  const result = prepareQuestion(input, CONTEXT);
  if (!result.ok) throw result.error;
  return result.value;
}

function refusal(input: Parameters<typeof prepareQuestion>[0]) {
  const result = prepareQuestion(input, CONTEXT);
  if (result.ok) throw new Error('expected a refusal');
  return result.error;
}

describe('prepareQuestion', () => {
  it('records a question on one line, unassigned, asked now by default', () => {
    expect(prepared({ channel: 'line', text: '  มีที่จอดรถไหมคะ\n\nแถวสาทร  ' })).toEqual({
      id: CONTEXT.id,
      tenantId: CONTEXT.tenantId,
      brandId: CONTEXT.brandId,
      channel: 'line',
      text: 'มีที่จอดรถไหมคะ แถวสาทร',
      context: null,
      redactedItems: 0,
      occurredAt: NOW,
      topicId: null,
      recordedBy: CONTEXT.recordedBy,
      createdAt: NOW,
    });
  });

  it('removes contact and identity numbers from the text and the context before storing', () => {
    const question = prepared({
      channel: 'claude_chat',
      text: 'ติดต่อ 081-234-5678 หรือ somchai@example.co.th ได้ไหม',
      context: 'ลูกค้าให้เบอร์ 0812345678 มาด้วย',
    });
    expect(question.text).toBe('ติดต่อ [redacted-phone] หรือ [redacted-email] ได้ไหม');
    expect(question.context).toBe('ลูกค้าให้เบอร์ [redacted-phone] มาด้วย');
    expect(question.redactedItems).toBe(3);
    expect(JSON.stringify(question)).not.toContain('5678');
  });

  it('keeps a blank context as none', () => {
    expect(prepared({ channel: 'web', text: 'q', context: ' \n ' }).context).toBeNull();
    expect(prepared({ channel: 'web', text: 'q', context: null }).context).toBeNull();
  });

  it('caps redacted text that grew past the limit, never splitting a character', () => {
    // Ten-digit phone numbers become sixteen-character placeholders.
    const text = Array.from({ length: 66 }, () => 'โทร 0812345678').join(' ');
    expect(Array.from(text).length).toBeLessThanOrEqual(MAX_QUESTION_CHARS);
    const question = prepared({ channel: 'line', text });
    expect(Array.from(question.text).length).toBeLessThanOrEqual(MAX_QUESTION_CHARS);
    expect(question.text).not.toContain('0812345678');
    expect(question.redactedItems).toBe(66);
  });

  it('counts characters as code points, so a Thai question of the full length fits', () => {
    expect(prepared({ channel: 'line', text: 'ก'.repeat(MAX_QUESTION_CHARS) }).text).toHaveLength(
      MAX_QUESTION_CHARS,
    );
  });

  it.each([
    ['an unknown channel', { channel: 'email', text: 'q' }, 'channel'],
    ['an empty text', { channel: 'line', text: ' ​ ' }, 'text'],
    ['an over-long text', { channel: 'line', text: 'a'.repeat(MAX_QUESTION_CHARS + 1) }, 'text'],
    [
      'an over-long context',
      { channel: 'line', text: 'q', context: 'a'.repeat(MAX_CONTEXT_CHARS + 1) },
      'context',
    ],
    ['an invalid time', { channel: 'line', text: 'q', occurredAt: new Date('nope') }, 'occurredAt'],
    [
      'a time in the future',
      { channel: 'line', text: 'q', occurredAt: new Date(NOW.getTime() + CLOCK_SKEW_MS + 1) },
      'occurredAt',
    ],
    [
      'a time older than the limit',
      {
        channel: 'line',
        text: 'q',
        occurredAt: new Date(NOW.getTime() - MAX_QUESTION_AGE_DAYS * DAY_MS - 1),
      },
      'occurredAt',
    ],
  ])('refuses %s', (_name, input, field) => {
    const error = refusal(input);
    expect(error.code).toBe('VALIDATION_FAILED');
    expect(error.details).toEqual({ field });
  });

  it('keeps a past time and reads a slightly fast clock as now', () => {
    const past = new Date(NOW.getTime() - MAX_QUESTION_AGE_DAYS * DAY_MS);
    expect(prepared({ channel: 'line', text: 'q', occurredAt: past }).occurredAt).toEqual(past);
    const fast = new Date(NOW.getTime() + CLOCK_SKEW_MS);
    expect(prepared({ channel: 'line', text: 'q', occurredAt: fast }).occurredAt).toEqual(NOW);
  });
});
