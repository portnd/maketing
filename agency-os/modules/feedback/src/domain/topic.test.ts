import type { TenantId } from '@agency-os/kernel';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { BrandId, GapTopicId } from './question.js';
import {
  checkAssignable,
  createGapTopic,
  editGapTopic,
  MAX_TOPIC_NAME_CHARS,
  MAX_TOPIC_NOTES_CHARS,
  moveGapTopic,
  TOPIC_STATUSES,
  TOPIC_TRANSITIONS,
  topicActions,
  type GapTopic,
  type TopicEvent,
  type TopicStatus,
} from './topic.js';

const NOW = new Date('2026-12-02T03:00:00.000Z');
const LATER = new Date('2026-12-03T03:00:00.000Z');
const CONTEXT = {
  id: '01938f3e-0000-7000-8000-0000000000c1' as GapTopicId,
  tenantId: '01938f3e-0000-7000-8000-0000000000a1' as TenantId,
  brandId: '01938f3e-0000-7000-8000-0000000000b1' as BrandId,
  createdBy: { type: 'user' as const, id: 'u-1' },
  now: NOW,
};

function topic(status: TopicStatus = 'open'): GapTopic {
  const created = createGapTopic({ name: 'ที่จอดรถ' }, CONTEXT);
  if (!created.ok) throw created.error;
  return { ...created.value, status };
}

const EVENTS: readonly TopicEvent[] = [
  { event: 'draft_started' },
  { event: 'draft_submitted' },
  { event: 'draft_returned' },
  { event: 'draft_discarded' },
  { event: 'resolved', documentId: 'doc-1' },
  { event: 'dismissed' },
  { event: 'reopened' },
];

describe('createGapTopic', () => {
  it('opens a topic with a single-line name and optional notes', () => {
    const created = createGapTopic({ name: '  ที่จอดรถ \n ใกล้สตูดิโอ ', notes: '  ถามบ่อย  ' }, CONTEXT);
    expect(created).toEqual({
      ok: true,
      value: {
        id: CONTEXT.id,
        tenantId: CONTEXT.tenantId,
        brandId: CONTEXT.brandId,
        name: 'ที่จอดรถ ใกล้สตูดิโอ',
        notes: 'ถามบ่อย',
        status: 'open',
        resolvedDocumentId: null,
        resolvedAt: null,
        createdBy: CONTEXT.createdBy,
        createdAt: NOW,
        updatedAt: NOW,
      },
    });
  });

  it.each([
    ['an empty name', { name: '   ' }, 'name'],
    ['an over-long name', { name: 'ก'.repeat(MAX_TOPIC_NAME_CHARS + 1) }, 'name'],
    ['over-long notes', { name: 'x', notes: 'ก'.repeat(MAX_TOPIC_NOTES_CHARS + 1) }, 'notes'],
  ])('refuses %s', (_name, input, field) => {
    const created = createGapTopic(input, CONTEXT);
    expect(created.ok ? undefined : created.error.details).toEqual({ field });
  });

  it('keeps blank notes as none and accepts names of the full length', () => {
    const created = createGapTopic(
      { name: 'ก'.repeat(MAX_TOPIC_NAME_CHARS), notes: '  ' },
      CONTEXT,
    );
    expect(created.ok && created.value.notes).toBeNull();
  });
});

describe('editGapTopic', () => {
  it('renames, changes or clears the notes, and keeps fields left out', () => {
    const renamed = editGapTopic({ ...topic(), notes: 'n' }, { name: 'การจอดรถ' }, LATER);
    expect(
      renamed.ok && [renamed.value.name, renamed.value.notes, renamed.value.updatedAt],
    ).toEqual(['การจอดรถ', 'n', LATER]);
    const cleared = editGapTopic({ ...topic(), notes: 'n' }, { notes: null }, LATER);
    expect(cleared.ok && [cleared.value.name, cleared.value.notes]).toEqual(['ที่จอดรถ', null]);
  });

  it('refuses invalid fields and a resolved topic', () => {
    expect(editGapTopic(topic(), { name: '' }, LATER).ok).toBe(false);
    expect(editGapTopic(topic(), { notes: 'x'.repeat(MAX_TOPIC_NOTES_CHARS + 1) }, LATER).ok).toBe(
      false,
    );
    const resolved = editGapTopic(topic('resolved'), { name: 'x' }, LATER);
    expect(resolved.ok ? undefined : resolved.error.code).toBe('CONFLICT');
  });

  it('lets a dismissed topic be renamed', () => {
    expect(editGapTopic(topic('dismissed'), { name: 'x' }, LATER).ok).toBe(true);
  });
});

describe('topic lifecycle', () => {
  it('runs open → drafting → in_review → drafting → in_review → resolved', () => {
    let current = topic();
    for (const event of [
      { event: 'draft_started' },
      { event: 'draft_submitted' },
      { event: 'draft_returned' },
      { event: 'draft_submitted' },
    ] as const) {
      const moved = moveGapTopic(current, event, LATER);
      if (!moved.ok) throw moved.error;
      current = moved.value;
    }
    const resolved = moveGapTopic(current, { event: 'resolved', documentId: 'doc-1' }, LATER);
    expect(resolved.ok && resolved.value).toMatchObject({
      status: 'resolved',
      resolvedDocumentId: 'doc-1',
      resolvedAt: LATER,
      updatedAt: LATER,
    });
  });

  it('dismisses an open topic, reopens it and returns a discarded draft to open', () => {
    const dismissed = moveGapTopic(topic(), { event: 'dismissed' }, LATER);
    expect(dismissed.ok && dismissed.value.status).toBe('dismissed');
    const reopened = moveGapTopic(topic('dismissed'), { event: 'reopened' }, LATER);
    expect(reopened.ok && reopened.value.status).toBe('open');
    const discarded = moveGapTopic(topic('drafting'), { event: 'draft_discarded' }, LATER);
    expect(discarded.ok && discarded.value.status).toBe('open');
  });

  it('allows exactly the transitions in the table (every status × every event)', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...TOPIC_STATUSES),
        fc.constantFrom(...EVENTS),
        (status, event) => {
          const moved = moveGapTopic(topic(status), event, LATER);
          const rule = TOPIC_TRANSITIONS[event.event];
          expect(moved).toMatchObject(
            rule.from.includes(status)
              ? { ok: true, value: { status: rule.to } }
              : { ok: false, error: { details: { status, event: event.event } } },
          );
        },
      ),
    );
  });

  it('never leaves resolved, and only resolution sets a document', () => {
    for (const event of EVENTS) {
      expect(moveGapTopic(topic('resolved'), event, LATER).ok).toBe(false);
      const moved = moveGapTopic(topic(TOPIC_TRANSITIONS[event.event].from[0]), event, LATER);
      expect(moved.ok && moved.value.resolvedDocumentId !== null).toBe(event.event === 'resolved');
    }
  });

  it('offers dismiss for open topics and reopen for dismissed ones', () => {
    expect(TOPIC_STATUSES.map((status) => topicActions(status))).toEqual([
      ['dismiss'],
      [],
      [],
      [],
      ['reopen'],
    ]);
  });

  it('takes questions only while the topic is open, drafting or in review', () => {
    expect(TOPIC_STATUSES.map((status) => checkAssignable(topic(status)).ok)).toEqual([
      true,
      true,
      true,
      false,
      false,
    ]);
  });
});
