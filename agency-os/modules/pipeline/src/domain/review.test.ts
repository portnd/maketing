import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MAX_BODY_CHARS, validateOutreachContent } from './outreach.js';
import { markSent, recordDecision, REVIEW_STATUSES, submitForApproval } from './review.js';
import { bangkokDate, isCalendarDate, labelList, optionalHttpsUrl } from './validation.js';

const NOW = new Date('2026-12-02T03:00:00Z');

describe('review lifecycle', () => {
  it('submits a draft', () => {
    expect(submitForApproval({ status: 'draft' }, NOW)).toEqual({
      ok: true,
      value: { status: 'pending_approval', updatedAt: NOW },
    });
  });

  it('records an approval with the decider and a trimmed note, or none', () => {
    expect(
      recordDecision(
        { status: 'pending_approval' },
        { decision: 'approve', by: 'user-1', note: '  ส่งได้  ' },
        NOW,
      ),
    ).toEqual({
      ok: true,
      value: {
        status: 'approved',
        decidedBy: 'user-1',
        decidedAt: NOW,
        decisionNote: 'ส่งได้',
        updatedAt: NOW,
      },
    });
    expect(
      recordDecision({ status: 'pending_approval' }, { decision: 'reject', by: 'u' }, NOW),
    ).toMatchObject({ ok: true, value: { status: 'rejected', decisionNote: null } });
  });

  it('refuses a decision note over 2,000 characters', () => {
    expect(
      recordDecision(
        { status: 'pending_approval' },
        { decision: 'reject', by: 'u', note: 'x'.repeat(2_001) },
        NOW,
      ),
    ).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', details: { field: 'note' } },
    });
  });

  it('marks an approved item sent by a person', () => {
    expect(markSent({ status: 'approved' }, 'user-2', NOW)).toEqual({
      ok: true,
      value: { status: 'sent', sentBy: 'user-2', sentAt: NOW, updatedAt: NOW },
    });
  });

  it('property: each step runs from exactly one status and refuses every other', () => {
    fc.assert(
      fc.property(fc.constantFrom(...REVIEW_STATUSES, 'accepted', 'declined'), (status) => {
        const outcomes = {
          submit: submitForApproval({ status }, NOW).ok,
          decide: recordDecision({ status }, { decision: 'approve', by: 'u' }, NOW).ok,
          send: markSent({ status }, 'u', NOW).ok,
        };
        expect(outcomes).toEqual({
          submit: status === 'draft',
          decide: status === 'pending_approval',
          send: status === 'approved',
        });
      }),
    );
  });

  it('answers a wrong status with a conflict naming it', () => {
    expect(markSent({ status: 'draft' }, 'u', NOW)).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT', details: { status: 'draft' } },
    });
  });
});

describe('validateOutreachContent', () => {
  it('keeps line breaks in the body and trims around it', () => {
    expect(
      validateOutreachContent({
        channel: 'email',
        subject: ' Sound bath สำหรับทีม ',
        body: '\nเรียน คุณสมหญิง\n\nขอแนะนำ...\n',
      }),
    ).toEqual({
      ok: true,
      value: {
        channel: 'email',
        subject: 'Sound bath สำหรับทีม',
        body: 'เรียน คุณสมหญิง\n\nขอแนะนำ...',
      },
    });
  });

  it('lets LinkedIn and call scripts go without a subject', () => {
    expect(validateOutreachContent({ channel: 'linkedin', body: 'สวัสดีครับ' })).toMatchObject({
      ok: true,
      value: { subject: null },
    });
    expect(
      validateOutreachContent({ channel: 'phone_script', subject: '', body: 'สคริปต์' }),
    ).toMatchObject({ ok: true, value: { subject: null } });
  });

  it.each([
    [{ channel: 'sms', body: 'x' }, 'channel'],
    [{ channel: 'email', body: 'x' }, 'subject'],
    [{ channel: 'email', subject: 'x'.repeat(201), body: 'x' }, 'subject'],
    [{ channel: 'linkedin', body: '   ' }, 'body'],
    [{ channel: 'linkedin', body: 'x'.repeat(MAX_BODY_CHARS.linkedin + 1) }, 'body'],
    [{ channel: 'phone_script', body: 'x'.repeat(MAX_BODY_CHARS.phone_script + 1) }, 'body'],
  ])('refuses %o (%s)', (input, field) => {
    expect(validateOutreachContent(input)).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', details: { field } },
    });
  });
});

describe('validation helpers', () => {
  it('knows real calendar dates', () => {
    expect(['2028-02-29', '2026-12-31'].map(isCalendarDate)).toEqual([true, true]);
    expect(['2027-02-29', '2026-13-01', '2026-1-1', 'x'].map(isCalendarDate)).toEqual([
      false,
      false,
      false,
      false,
    ]);
  });

  it('dates instants on the Bangkok calendar', () => {
    expect(bangkokDate(new Date('2026-12-01T16:59:59Z'))).toBe('2026-12-01');
    expect(bangkokDate(new Date('2026-12-01T17:00:00Z'))).toBe('2026-12-02');
  });

  it('treats a blank link as none', () => {
    expect(optionalHttpsUrl('x', 'link', '  ')).toEqual({ ok: true, value: null });
    expect(optionalHttpsUrl('x', 'link', null)).toEqual({ ok: true, value: null });
  });

  it('drops duplicate labels whatever their case', () => {
    expect(labelList('x', 'tags', ['HR', 'hr', ' Hr '], { maxItems: 1, maxChars: 5 })).toEqual({
      ok: true,
      value: ['HR'],
    });
  });
});
