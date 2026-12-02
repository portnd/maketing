import { AppError, err, ok, type Result, type TenantId } from '@agency-os/kernel';
import type { Actor, BrandId, GapTopicId } from './question.js';

/**
 * A gap topic: something the brand's documents do not cover, named by a person or the chat from
 * a group of unanswered questions. It moves open → drafting → in_review → resolved, or is
 * dismissed (not a real gap, or out of scope) and may be reopened.
 */

export const TOPIC_STATUSES = ['open', 'drafting', 'in_review', 'resolved', 'dismissed'] as const;
export type TopicStatus = (typeof TOPIC_STATUSES)[number];

/** Topics that still take questions (a resolved or dismissed one is closed). */
export const ASSIGNABLE_TOPIC_STATUSES: readonly TopicStatus[] = ['open', 'drafting', 'in_review'];

export const MAX_TOPIC_NAME_CHARS = 120;
export const MAX_TOPIC_NOTES_CHARS = 1_000;

export interface GapTopic {
  readonly id: GapTopicId;
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
  readonly name: string;
  readonly notes: string | null;
  readonly status: TopicStatus;
  /** The Brand Brain document that closed the topic. */
  readonly resolvedDocumentId: string | null;
  readonly resolvedAt: Date | null;
  readonly createdBy: Actor;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface TopicFieldsInput {
  readonly name?: string | undefined;
  /** null clears the notes. */
  readonly notes?: string | null | undefined;
}

/** What moves a topic: the gap document's own lifecycle, or a person's call. */
export type TopicEvent =
  | { readonly event: 'draft_started' }
  | { readonly event: 'draft_submitted' }
  | { readonly event: 'draft_returned' }
  | { readonly event: 'draft_discarded' }
  | { readonly event: 'resolved'; readonly documentId: string }
  | { readonly event: 'dismissed' }
  | { readonly event: 'reopened' };

export type TopicEventName = TopicEvent['event'];

/** From → to for every event; any other status refuses the event. */
export const TOPIC_TRANSITIONS: Readonly<
  Record<TopicEventName, { readonly from: readonly TopicStatus[]; readonly to: TopicStatus }>
> = {
  draft_started: { from: ['open'], to: 'drafting' },
  draft_submitted: { from: ['drafting'], to: 'in_review' },
  draft_returned: { from: ['in_review'], to: 'drafting' },
  draft_discarded: { from: ['drafting'], to: 'open' },
  resolved: { from: ['in_review'], to: 'resolved' },
  dismissed: { from: ['open'], to: 'dismissed' },
  reopened: { from: ['dismissed'], to: 'open' },
};

/** What a person can do to a topic in this status from the board (dismiss or reopen). */
export function topicActions(status: TopicStatus): ('dismiss' | 'reopen')[] {
  if (TOPIC_TRANSITIONS.dismissed.from.includes(status)) return ['dismiss'];
  if (TOPIC_TRANSITIONS.reopened.from.includes(status)) return ['reopen'];
  return [];
}

function invalid(field: string, message: string): AppError {
  return new AppError('VALIDATION_FAILED', `Invalid gap topic: ${message}`, {
    details: { field },
  });
}

const singleLine = (value: string) => value.split(/\s+/u).join(' ').trim();

function validName(raw: string): Result<string, AppError> {
  const name = singleLine(raw.normalize('NFC'));
  const length = Array.from(name).length;
  if (length < 1 || length > MAX_TOPIC_NAME_CHARS) {
    return err(invalid('name', `name must be 1–${String(MAX_TOPIC_NAME_CHARS)} characters`));
  }
  return ok(name);
}

function validNotes(raw: string | null): Result<string | null, AppError> {
  if (raw === null) return ok(null);
  const notes = raw.normalize('NFC').trim();
  if (notes.length === 0) return ok(null);
  if (Array.from(notes).length > MAX_TOPIC_NOTES_CHARS) {
    return err(invalid('notes', `notes are over ${String(MAX_TOPIC_NOTES_CHARS)} characters`));
  }
  return ok(notes);
}

export function createGapTopic(
  input: { readonly name: string; readonly notes?: string | null | undefined },
  context: {
    readonly id: GapTopicId;
    readonly tenantId: TenantId;
    readonly brandId: BrandId;
    readonly createdBy: Actor;
    readonly now: Date;
  },
): Result<GapTopic, AppError> {
  const name = validName(input.name);
  if (!name.ok) return name;
  const notes = validNotes(input.notes ?? null);
  if (!notes.ok) return notes;
  return ok({
    id: context.id,
    tenantId: context.tenantId,
    brandId: context.brandId,
    name: name.value,
    notes: notes.value,
    status: 'open',
    resolvedDocumentId: null,
    resolvedAt: null,
    createdBy: context.createdBy,
    createdAt: context.now,
    updatedAt: context.now,
  });
}

function closed(topic: GapTopic): AppError {
  return new AppError('CONFLICT', `The gap topic is ${topic.status}`, {
    details: { status: topic.status },
  });
}

/** Renames a topic or changes its notes; a resolved topic is history and stays as it was. */
export function editGapTopic(
  topic: GapTopic,
  input: TopicFieldsInput,
  now: Date,
): Result<GapTopic, AppError> {
  if (topic.status === 'resolved') return err(closed(topic));
  const name = input.name === undefined ? ok(topic.name) : validName(input.name);
  if (!name.ok) return name;
  const notes = input.notes === undefined ? ok(topic.notes) : validNotes(input.notes);
  if (!notes.ok) return notes;
  return ok({ ...topic, name: name.value, notes: notes.value, updatedAt: now });
}

/** Refuses questions for a resolved or dismissed topic. */
export function checkAssignable(topic: GapTopic): Result<void, AppError> {
  return ASSIGNABLE_TOPIC_STATUSES.includes(topic.status) ? ok(undefined) : err(closed(topic));
}

export function moveGapTopic(
  topic: GapTopic,
  event: TopicEvent,
  now: Date,
): Result<GapTopic, AppError> {
  const rule = TOPIC_TRANSITIONS[event.event];
  if (!rule.from.includes(topic.status)) {
    return err(
      new AppError('CONFLICT', `A ${topic.status} gap topic cannot be ${event.event}`, {
        details: { status: topic.status, event: event.event },
      }),
    );
  }
  return ok({
    ...topic,
    status: rule.to,
    ...(event.event === 'resolved' && { resolvedDocumentId: event.documentId, resolvedAt: now }),
    updatedAt: now,
  });
}
