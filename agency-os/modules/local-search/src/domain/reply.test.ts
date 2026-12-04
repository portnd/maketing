import { describe, expect, it } from 'vitest';
import { MAX_REPLY_CHARS, REPLY_STATUSES, validateReplyBody } from './reply.js';

describe('validateReplyBody', () => {
  it('keeps the statuses of the table CHECK', () => {
    expect(REPLY_STATUSES).toEqual(['draft', 'pending_approval', 'approved', 'rejected', 'posted']);
  });

  it('accepts a reply that keeps the rules, keeping its line breaks', () => {
    expect(validateReplyBody('  ขอบคุณค่ะ\r\nแล้วพบกันใหม่  ', 5, [])).toEqual({
      ok: true,
      value: 'ขอบคุณค่ะ\nแล้วพบกันใหม่',
    });
  });

  it('refuses a blank reply and one over the Google cap', () => {
    expect(validateReplyBody('   ', 5, [])).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', details: { field: 'body' } },
    });
    expect(validateReplyBody('ก'.repeat(MAX_REPLY_CHARS), 5, [])).toMatchObject({ ok: true });
    expect(validateReplyBody('ก'.repeat(MAX_REPLY_CHARS + 1), 5, [])).toMatchObject({ ok: false });
  });

  it('lists every broken rule and its phrases', () => {
    const result = validateReplyBody('ยินดีคืนเงินให้ค่ะ รักษาโรคได้', 2, ['รักษาโรค']);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.message).toBe('Invalid reply: it breaks the reply rules');
    expect(result.error.details).toEqual({
      field: 'body',
      reason: 'reply_rules',
      rules: ['promise', 'prohibited_claim', 'missing_apology', 'missing_offline_contact'],
      phrases: ['คืนเงิน', 'รักษาโรค'],
    });
  });
});
