import { DOCUMENT_KINDS, MAX_TITLE_LENGTH } from '@agency-os/brand-brain/contract';
import type { TenantId, UserId } from '@agency-os/kernel';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  checkDecisionComment,
  createGapDocument,
  DOCUMENT_ACTIONS,
  documentActions,
  editGapDocument,
  GAP_DOCUMENT_KINDS,
  GAP_DOCUMENT_STATUSES,
  MAX_DECISION_COMMENT_CHARS,
  MAX_DOCUMENT_BODY_CHARS,
  MAX_DOCUMENT_TITLE_CHARS,
  MAX_SOURCE_QUESTIONS,
  transitionGapDocument,
  type DocumentCommand,
  type GapDocument,
  type GapDocumentId,
  type GapDocumentStatus,
} from './gap-document.js';
import type { BrandId, GapTopicId } from './question.js';

const NOW = new Date('2026-12-02T03:00:00.000Z');
const LATER = new Date('2026-12-03T03:00:00.000Z');
const REVIEWER = '01938f3e-0000-7000-8000-0000000000e1' as UserId;
const CHAT = { type: 'agent' as const, id: 'claude-chat:u-1' };
const CONTEXT = {
  id: '01938f3e-0000-7000-8000-0000000000d1' as GapDocumentId,
  tenantId: '01938f3e-0000-7000-8000-0000000000a1' as TenantId,
  brandId: '01938f3e-0000-7000-8000-0000000000b1' as BrandId,
  topicId: '01938f3e-0000-7000-8000-0000000000c1' as GapTopicId,
  createdBy: CHAT,
  now: NOW,
};
const INPUT = {
  title: 'ที่จอดรถ',
  kind: 'faq',
  body: '## จอดรถได้ที่ไหน\r\n\r\n- ชั้น B1 ของอาคาร\r\n  - ฟรี 2 ชั่วโมง\n',
  sourceQuestionIds: ['q-2', 'q-1', 'q-2'],
};

function draft(status: GapDocumentStatus = 'draft'): GapDocument {
  const created = createGapDocument(INPUT, CONTEXT);
  if (!created.ok) throw created.error;
  return { ...created.value, status };
}

const COMMANDS: readonly DocumentCommand[] = [
  { action: 'submit', approvalId: 'a-1', by: CHAT },
  { action: 'approve', by: REVIEWER, brandDocumentId: 'doc-1' },
  { action: 'request_changes', by: REVIEWER, comment: 'ใส่ราคาจอดรถ' },
  { action: 'discard' },
];

describe('gap document kinds', () => {
  it("are Brand Brain's kinds without testimonial, which a draft would invent", () => {
    expect([...GAP_DOCUMENT_KINDS]).toEqual(
      DOCUMENT_KINDS.filter((kind) => kind !== 'testimonial'),
    );
    expect(MAX_DOCUMENT_TITLE_CHARS).toBe(MAX_TITLE_LENGTH);
  });
});

describe('createGapDocument', () => {
  it('keeps the Markdown structure and cites each question once, sorted', () => {
    expect(createGapDocument(INPUT, CONTEXT)).toEqual({
      ok: true,
      value: {
        id: CONTEXT.id,
        tenantId: CONTEXT.tenantId,
        brandId: CONTEXT.brandId,
        topicId: CONTEXT.topicId,
        title: 'ที่จอดรถ',
        kind: 'faq',
        body: '## จอดรถได้ที่ไหน\n\n- ชั้น B1 ของอาคาร\n  - ฟรี 2 ชั่วโมง',
        sourceQuestionIds: ['q-1', 'q-2'],
        status: 'draft',
        review: null,
        decision: null,
        brandDocumentId: null,
        createdBy: CHAT,
        createdAt: NOW,
        updatedAt: NOW,
      },
    });
  });

  it.each([
    ['an empty title', { ...INPUT, title: ' ' }, 'title'],
    ['an over-long title', { ...INPUT, title: 'a'.repeat(MAX_DOCUMENT_TITLE_CHARS + 1) }, 'title'],
    ['a testimonial', { ...INPUT, kind: 'testimonial' }, 'kind'],
    ['no kind', { ...INPUT, kind: undefined }, 'kind'],
    ['an empty body', { ...INPUT, body: '\n' }, 'body'],
    ['an over-long body', { ...INPUT, body: 'a'.repeat(MAX_DOCUMENT_BODY_CHARS + 1) }, 'body'],
    ['no cited question', { ...INPUT, sourceQuestionIds: [] }, 'sourceQuestionIds'],
    [
      'too many cited questions',
      {
        ...INPUT,
        sourceQuestionIds: Array.from(
          { length: MAX_SOURCE_QUESTIONS + 1 },
          (_, i) => `q-${String(i)}`,
        ),
      },
      'sourceQuestionIds',
    ],
    ['nothing at all', {}, 'title'],
    ['no body', { title: 't', kind: 'faq' }, 'body'],
    ['no cited questions', { title: 't', kind: 'faq', body: 'b' }, 'sourceQuestionIds'],
  ])('refuses %s', (_name, input, field) => {
    const created = createGapDocument(input, CONTEXT);
    expect(created.ok ? undefined : created.error.details).toEqual({ field });
  });
});

describe('editGapDocument', () => {
  it('changes the fields given and keeps the rest while the draft is editable', () => {
    for (const status of ['draft', 'changes_requested'] as const) {
      const edited = editGapDocument(draft(status), { body: 'ชั้น B1', kind: 'policy' }, LATER);
      expect(edited.ok && edited.value).toMatchObject({
        title: 'ที่จอดรถ',
        kind: 'policy',
        body: 'ชั้น B1',
        sourceQuestionIds: ['q-1', 'q-2'],
        updatedAt: LATER,
      });
    }
    const cited = editGapDocument(draft(), { title: 'จอดรถ', sourceQuestionIds: ['q-3'] }, LATER);
    expect(cited.ok && [cited.value.title, cited.value.sourceQuestionIds]).toEqual([
      'จอดรถ',
      ['q-3'],
    ]);
  });

  it('refuses invalid fields and drafts that are no longer being written', () => {
    expect(editGapDocument(draft(), { kind: 'testimonial' }, LATER).ok).toBe(false);
    for (const status of ['in_review', 'approved', 'discarded'] as const) {
      const edited = editGapDocument(draft(status), { body: 'x' }, LATER);
      expect(edited.ok ? undefined : edited.error.details).toEqual({ status, action: 'edited' });
    }
  });
});

describe('gap document lifecycle', () => {
  it('runs draft → in_review → changes_requested → in_review → approved', () => {
    const submitted = transitionGapDocument(
      draft(),
      { action: 'submit', approvalId: 'a-1', by: CHAT },
      NOW,
    );
    if (!submitted.ok) throw submitted.error;
    expect(submitted.value).toMatchObject({
      status: 'in_review',
      review: { approvalId: 'a-1', submittedAt: NOW, submittedBy: CHAT },
      decision: null,
    });
    const returned = transitionGapDocument(
      submitted.value,
      { action: 'request_changes', by: REVIEWER, comment: '  ใส่ราคาจอดรถ ' },
      LATER,
    );
    if (!returned.ok) throw returned.error;
    expect(returned.value.decision).toEqual({
      outcome: 'changes_requested',
      by: REVIEWER,
      at: LATER,
      comment: 'ใส่ราคาจอดรถ',
    });
    const again = transitionGapDocument(
      returned.value,
      { action: 'submit', approvalId: 'a-2', by: CHAT },
      LATER,
    );
    if (!again.ok) throw again.error;
    expect(again.value.decision).toBeNull();
    const approved = transitionGapDocument(
      again.value,
      { action: 'approve', by: REVIEWER, brandDocumentId: 'doc-1' },
      LATER,
    );
    expect(approved.ok && approved.value).toMatchObject({
      status: 'approved',
      brandDocumentId: 'doc-1',
      decision: { outcome: 'approved', by: REVIEWER, at: LATER, comment: null },
    });
  });

  it('discards a draft', () => {
    const discarded = transitionGapDocument(draft(), { action: 'discard' }, LATER);
    expect(discarded.ok && discarded.value.status).toBe('discarded');
  });

  it('requires a comment to send a draft back, and caps comments', () => {
    const blank = transitionGapDocument(
      draft('in_review'),
      { action: 'request_changes', by: REVIEWER, comment: '  ' },
      LATER,
    );
    expect(blank.ok ? undefined : blank.error.details).toEqual({ field: 'comment' });
    const long = transitionGapDocument(
      draft('in_review'),
      {
        action: 'approve',
        by: REVIEWER,
        brandDocumentId: 'doc-1',
        comment: 'ก'.repeat(MAX_DECISION_COMMENT_CHARS + 1),
      },
      LATER,
    );
    expect(long.ok ? undefined : long.error.details).toEqual({ field: 'comment' });
    expect(checkDecisionComment(undefined, false)).toEqual({ ok: true, value: null });
    expect(checkDecisionComment(' ดี ', false)).toEqual({ ok: true, value: 'ดี' });
  });

  it('allows exactly the actions documentActions lists (every status × every action)', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...GAP_DOCUMENT_STATUSES),
        fc.constantFrom(...COMMANDS),
        (status, command) => {
          const moved = transitionGapDocument(draft(status), command, LATER);
          expect(moved).toMatchObject(
            documentActions(status).includes(command.action)
              ? { ok: true }
              : { ok: false, error: { details: { status, action: command.action } } },
          );
        },
      ),
    );
  });

  it('lists what may happen next per status, and approved or discarded drafts are final', () => {
    expect(GAP_DOCUMENT_STATUSES.map((status) => documentActions(status))).toEqual([
      ['submit', 'discard'],
      ['approve', 'request_changes'],
      ['submit', 'discard'],
      [],
      [],
    ]);
    expect(DOCUMENT_ACTIONS).toEqual(['submit', 'approve', 'request_changes', 'discard']);
  });
});
