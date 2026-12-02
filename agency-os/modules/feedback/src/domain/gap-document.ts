import { MAX_TITLE_LENGTH, type DocumentKind } from '@agency-os/brand-brain/contract';
import {
  AppError,
  err,
  ok,
  type Id,
  type Result,
  type TenantId,
  type UserId,
} from '@agency-os/kernel';
import type { Actor, BrandId, GapTopicId, QuestionId } from './question.js';

export type GapDocumentId = Id<'GapDocumentId'>;

/** The approval kind of a gap document review; only this module decides it (ADR 0038). */
export const GAP_DOCUMENT_REVIEW_KIND = 'feedback.gap_document';

/**
 * Brand Brain's document kinds a drafted document may take. Not `testimonial`: a testimonial is a
 * customer's own words given with consent, so one drafted by AI would be invented.
 */
export const GAP_DOCUMENT_KINDS = [
  'service_doc',
  'website',
  'faq',
  'policy',
  'note',
] as const satisfies readonly DocumentKind[];
export type GapDocumentKind = (typeof GAP_DOCUMENT_KINDS)[number];

export const GAP_DOCUMENT_STATUSES = [
  'draft',
  'in_review',
  'changes_requested',
  'approved',
  'discarded',
] as const;
export type GapDocumentStatus = (typeof GAP_DOCUMENT_STATUSES)[number];

/** Where the words may still change. */
export const EDITABLE_DOCUMENT_STATUSES: readonly GapDocumentStatus[] = [
  'draft',
  'changes_requested',
];

export const MAX_DOCUMENT_TITLE_CHARS = MAX_TITLE_LENGTH;
/** A focused answer to one gap (an FAQ page, a policy), not a whole manual. */
export const MAX_DOCUMENT_BODY_CHARS = 20_000;
/** Questions one draft cites at most. */
export const MAX_SOURCE_QUESTIONS = 50;
export const MAX_DECISION_COMMENT_CHARS = 2_000;

export interface ReviewRecord {
  readonly approvalId: string;
  readonly submittedAt: Date;
  readonly submittedBy: Actor;
}

export interface DecisionRecord {
  readonly outcome: 'approved' | 'changes_requested';
  readonly by: UserId;
  readonly at: Date;
  readonly comment: string | null;
}

export interface GapDocumentFields {
  readonly title: string;
  readonly kind: GapDocumentKind;
  /** Markdown. */
  readonly body: string;
  /** The questions the document answers, sorted and unique. */
  readonly sourceQuestionIds: readonly QuestionId[];
}

export interface GapDocument extends GapDocumentFields {
  readonly id: GapDocumentId;
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
  readonly topicId: GapTopicId;
  readonly status: GapDocumentStatus;
  readonly review: ReviewRecord | null;
  readonly decision: DecisionRecord | null;
  /** The Brand Brain document the approved draft became. */
  readonly brandDocumentId: string | null;
  readonly createdBy: Actor;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface GapDocumentInput {
  readonly title?: string | undefined;
  readonly kind?: string | undefined;
  readonly body?: string | undefined;
  readonly sourceQuestionIds?: readonly string[] | undefined;
}

export type DocumentCommand =
  | { readonly action: 'submit'; readonly approvalId: string; readonly by: Actor }
  | {
      readonly action: 'approve';
      readonly by: UserId;
      readonly comment?: string | undefined;
      readonly brandDocumentId: string;
    }
  | { readonly action: 'request_changes'; readonly by: UserId; readonly comment: string }
  | { readonly action: 'discard' };

export type DocumentAction = DocumentCommand['action'];
export const DOCUMENT_ACTIONS = ['submit', 'approve', 'request_changes', 'discard'] as const;

const FROM: Readonly<Record<DocumentAction, readonly GapDocumentStatus[]>> = {
  submit: ['draft', 'changes_requested'],
  approve: ['in_review'],
  request_changes: ['in_review'],
  discard: ['draft', 'changes_requested'],
};

/** What may happen next to a draft in this status. */
export function documentActions(status: GapDocumentStatus): DocumentAction[] {
  return DOCUMENT_ACTIONS.filter((action) => FROM[action].includes(status));
}

function invalid(field: string, message: string): AppError {
  return new AppError('VALIDATION_FAILED', `Invalid gap document: ${message}`, {
    details: { field },
  });
}

const codePoints = (text: string) => Array.from(text).length;

function isKind(value: string): value is GapDocumentKind {
  return (GAP_DOCUMENT_KINDS as readonly string[]).includes(value);
}

function validTitle(raw: string): Result<string, AppError> {
  const title = raw.normalize('NFC').split(/\s+/u).join(' ').trim();
  const length = codePoints(title);
  if (length < 1 || length > MAX_DOCUMENT_TITLE_CHARS) {
    return err(invalid('title', `title must be 1–${String(MAX_DOCUMENT_TITLE_CHARS)} characters`));
  }
  return ok(title);
}

/** Markdown keeps its line structure; only line endings and the outer whitespace change. */
function validBody(raw: string): Result<string, AppError> {
  const body = raw.normalize('NFC').split('\r\n').join('\n').trim();
  const length = codePoints(body);
  if (length < 1 || length > MAX_DOCUMENT_BODY_CHARS) {
    return err(invalid('body', `body must be 1–${String(MAX_DOCUMENT_BODY_CHARS)} characters`));
  }
  return ok(body);
}

function validSources(raw: readonly string[]): Result<QuestionId[], AppError> {
  const unique = [...new Set(raw)].sort();
  if (unique.length < 1 || unique.length > MAX_SOURCE_QUESTIONS) {
    return err(
      invalid(
        'sourceQuestionIds',
        `cite 1–${String(MAX_SOURCE_QUESTIONS)} questions the document answers`,
      ),
    );
  }
  return ok(unique as QuestionId[]);
}

function validFields(
  input: GapDocumentInput,
  current: GapDocumentFields | undefined,
): Result<GapDocumentFields, AppError> {
  const title =
    input.title === undefined && current ? ok(current.title) : validTitle(input.title ?? '');
  if (!title.ok) return title;
  const kindValue = input.kind ?? current?.kind ?? '';
  if (!isKind(kindValue)) return err(invalid('kind', 'unknown or disallowed document kind'));
  const body = input.body === undefined && current ? ok(current.body) : validBody(input.body ?? '');
  if (!body.ok) return body;
  const sources =
    input.sourceQuestionIds === undefined && current
      ? ok([...current.sourceQuestionIds])
      : validSources(input.sourceQuestionIds ?? []);
  if (!sources.ok) return sources;
  return ok({
    title: title.value,
    kind: kindValue,
    body: body.value,
    sourceQuestionIds: sources.value,
  });
}

export function createGapDocument(
  input: GapDocumentInput,
  context: {
    readonly id: GapDocumentId;
    readonly tenantId: TenantId;
    readonly brandId: BrandId;
    readonly topicId: GapTopicId;
    readonly createdBy: Actor;
    readonly now: Date;
  },
): Result<GapDocument, AppError> {
  const fields = validFields(input, undefined);
  if (!fields.ok) return fields;
  return ok({
    ...fields.value,
    id: context.id,
    tenantId: context.tenantId,
    brandId: context.brandId,
    topicId: context.topicId,
    status: 'draft',
    review: null,
    decision: null,
    brandDocumentId: null,
    createdBy: context.createdBy,
    createdAt: context.now,
    updatedAt: context.now,
  });
}

function refused(document: GapDocument, action: string): AppError {
  return new AppError('CONFLICT', `A ${document.status} gap document cannot be ${action}`, {
    details: { status: document.status, action },
  });
}

/** Changes the words while the draft is still being written; fields left out stay. */
export function editGapDocument(
  document: GapDocument,
  input: GapDocumentInput,
  now: Date,
): Result<GapDocument, AppError> {
  if (!EDITABLE_DOCUMENT_STATUSES.includes(document.status)) {
    return err(refused(document, 'edited'));
  }
  const fields = validFields(input, document);
  if (!fields.ok) return fields;
  return ok({ ...document, ...fields.value, updatedAt: now });
}

function validComment(raw: string | undefined, required: boolean): Result<string | null, AppError> {
  const comment = raw?.normalize('NFC').trim() ?? '';
  if (comment.length === 0) {
    return required ? err(invalid('comment', 'say what to change')) : ok(null);
  }
  if (codePoints(comment) > MAX_DECISION_COMMENT_CHARS) {
    return err(
      invalid('comment', `comment is over ${String(MAX_DECISION_COMMENT_CHARS)} characters`),
    );
  }
  return ok(comment);
}

/** Whether the draft's status allows the action, checked before any side effect. */
export function checkDocumentAction(
  document: GapDocument,
  action: DocumentAction,
): Result<void, AppError> {
  return FROM[action].includes(document.status) ? ok(undefined) : err(refused(document, action));
}

/** One step of the review lifecycle; a status that does not allow it is a conflict. */
export function transitionGapDocument(
  document: GapDocument,
  command: DocumentCommand,
  now: Date,
): Result<GapDocument, AppError> {
  const allowed = checkDocumentAction(document, command.action);
  if (!allowed.ok) return allowed;
  switch (command.action) {
    case 'submit':
      return ok({
        ...document,
        status: 'in_review',
        review: { approvalId: command.approvalId, submittedAt: now, submittedBy: command.by },
        decision: null,
        updatedAt: now,
      });
    case 'approve': {
      const comment = validComment(command.comment, false);
      if (!comment.ok) return comment;
      return ok({
        ...document,
        status: 'approved',
        decision: { outcome: 'approved', by: command.by, at: now, comment: comment.value },
        brandDocumentId: command.brandDocumentId,
        updatedAt: now,
      });
    }
    case 'request_changes': {
      const comment = validComment(command.comment, true);
      if (!comment.ok) return comment;
      return ok({
        ...document,
        status: 'changes_requested',
        decision: { outcome: 'changes_requested', by: command.by, at: now, comment: comment.value },
        updatedAt: now,
      });
    }
    case 'discard':
      return ok({ ...document, status: 'discarded', updatedAt: now });
  }
}

/** Checks a comment before anything is written (the approval note must match the draft's). */
export function checkDecisionComment(
  comment: string | undefined,
  required: boolean,
): Result<string | null, AppError> {
  return validComment(comment, required);
}
