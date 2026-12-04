import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  APPROVAL_KINDS,
  decide,
  ensureEditable,
  markDone,
  MAX_DECISION_NOTE_CHARS,
  submit,
} from './approval.js';

const NOW = new Date('2026-12-04T03:00:00.000Z');
const DECIDER_ID = '0190a1b2-0000-7000-8000-0000000000a1';
const STATUSES = ['draft', 'pending_approval', 'approved', 'rejected', 'posted', 'sent', 'skipped'];

function conflictOf(result: {
  ok: boolean;
  error?: { code: string; message: string; details?: unknown };
}) {
  expect(result.ok).toBe(false);
  return result.error;
}

describe('approval kinds', () => {
  it('names the two kinds this module decides', () => {
    expect(APPROVAL_KINDS).toEqual({
      reply: 'local_search.review_reply',
      request: 'local_search.review_request',
    });
  });
});

describe('ensureEditable', () => {
  it('lets only a draft change', () => {
    expect(ensureEditable({ status: 'draft' })).toEqual({ ok: true, value: undefined });
    const error = conflictOf(ensureEditable({ status: 'approved' }));
    expect(error).toMatchObject({
      code: 'CONFLICT',
      message: 'Cannot edit an item that is approved',
      details: { status: 'approved' },
    });
  });
});

describe('submit', () => {
  it('moves a draft to pending approval and nothing else', () => {
    expect(submit({ status: 'draft' })).toEqual({
      ok: true,
      value: { status: 'pending_approval' },
    });
    expect(conflictOf(submit({ status: 'pending_approval' }))).toMatchObject({
      code: 'CONFLICT',
      message: 'Cannot submit an item that is pending_approval',
      details: { status: 'pending_approval' },
    });
  });
});

describe('decide', () => {
  it('approves or rejects a pending item once, recording who, when and the note', () => {
    expect(
      decide({ status: 'pending_approval' }, { decision: 'approve', by: DECIDER_ID }, NOW),
    ).toEqual({
      ok: true,
      value: { status: 'approved', decidedBy: DECIDER_ID, decidedAt: NOW, decisionNote: null },
    });
    expect(
      decide(
        { status: 'pending_approval' },
        { decision: 'reject', by: DECIDER_ID, note: '  ขอแก้ถ้อยคำ \n' },
        NOW,
      ),
    ).toEqual({
      ok: true,
      value: {
        status: 'rejected',
        decidedBy: DECIDER_ID,
        decidedAt: NOW,
        decisionNote: 'ขอแก้ถ้อยคำ',
      },
    });
  });

  it('refuses anything not pending', () => {
    expect(
      conflictOf(decide({ status: 'draft' }, { decision: 'approve', by: DECIDER_ID }, NOW)),
    ).toMatchObject({
      message: 'Cannot decide an item that is draft',
    });
  });

  it('caps the note', () => {
    const at = 'x'.repeat(MAX_DECISION_NOTE_CHARS);
    expect(
      decide({ status: 'pending_approval' }, { decision: 'reject', by: DECIDER_ID, note: at }, NOW),
    ).toMatchObject({ ok: true });
    const error = conflictOf(
      decide(
        { status: 'pending_approval' },
        { decision: 'reject', by: DECIDER_ID, note: `${at}x` },
        NOW,
      ),
    );
    expect(error).toMatchObject({
      code: 'VALIDATION_FAILED',
      message: 'Invalid decision: note must be at most 2000 characters',
      details: { field: 'note' },
    });
  });
});

describe('markDone', () => {
  it('marks an approved item posted or sent by the person who did it', () => {
    expect(markDone({ status: 'approved' }, 'posted', DECIDER_ID, NOW)).toEqual({
      ok: true,
      value: { status: 'posted', doneBy: DECIDER_ID, doneAt: NOW },
    });
    expect(markDone({ status: 'approved' }, 'sent', DECIDER_ID, NOW)).toMatchObject({
      ok: true,
      value: { status: 'sent' },
    });
    expect(conflictOf(markDone({ status: 'rejected' }, 'sent', DECIDER_ID, NOW))).toMatchObject({
      message: 'Cannot mark as sent an item that is rejected',
    });
  });

  it('only ever moves forward along draft → pending → decided → done', () => {
    fc.assert(
      fc.property(fc.constantFrom(...STATUSES), (status) => {
        const item = { status };
        expect(submit(item).ok).toBe(status === 'draft');
        expect(decide(item, { decision: 'approve', by: DECIDER_ID }, NOW).ok).toBe(
          status === 'pending_approval',
        );
        expect(markDone(item, 'posted', DECIDER_ID, NOW).ok).toBe(status === 'approved');
        expect(ensureEditable(item).ok).toBe(status === 'draft');
      }),
    );
  });
});
