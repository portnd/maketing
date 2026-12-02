import { normalizeText, redactPersonalData } from '@agency-os/brand-brain/contract';
import { AppError, err, ok, type Id, type Result, type TenantId } from '@agency-os/kernel';

export type BrandId = Id<'BrandId'>;
export type QuestionId = Id<'QuestionId'>;
export type GapTopicId = Id<'GapTopicId'>;

/** Where the unanswered question was asked (or where the person who logged it heard it). */
export const QUESTION_CHANNELS = ['claude_chat', 'line', 'web', 'console', 'other'] as const;
export type QuestionChannel = (typeof QUESTION_CHANNELS)[number];

/** One customer question is a sentence or two; anything longer is summarised by the caller. */
export const MAX_QUESTION_CHARS = 1_000;
/** What the agent was doing or searched for, in a line: never a transcript. */
export const MAX_CONTEXT_CHARS = 500;
/** A question logged later than it was asked is fine; one from beyond a quarter is not news. */
export const MAX_QUESTION_AGE_DAYS = 90;
/** Clocks drift: a question "from the future" by less than this is accepted as now. */
export const CLOCK_SKEW_MS = 5 * 60 * 1000;

const DAY_MS = 24 * 60 * 60 * 1000;

export type ActorType = 'user' | 'agent' | 'system';

export interface Actor {
  readonly type: ActorType;
  readonly id: string;
}

/** A question the agent could not answer from Brand Brain, de-identified before it is stored. */
export interface Question {
  readonly id: QuestionId;
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
  readonly channel: QuestionChannel;
  /** Redacted, single-spaced, at most {@link MAX_QUESTION_CHARS} characters. */
  readonly text: string;
  readonly context: string | null;
  /** Identifiers redaction removed from the text and context (a count, never the items). */
  readonly redactedItems: number;
  readonly occurredAt: Date;
  readonly topicId: GapTopicId | null;
  readonly recordedBy: Actor;
  readonly createdAt: Date;
}

export interface QuestionInput {
  readonly channel: string;
  readonly text: string;
  readonly context?: string | null | undefined;
  /** When the customer asked; defaults to now. */
  readonly occurredAt?: Date | undefined;
}

export interface QuestionContext {
  readonly id: QuestionId;
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
  readonly recordedBy: Actor;
  readonly now: Date;
}

function invalid(field: string, message: string): AppError {
  return new AppError('VALIDATION_FAILED', `Invalid question: ${message}`, {
    details: { field },
  });
}

const codePoints = (text: string): number => Array.from(text).length;

/** At most `max` code points, never splitting a surrogate pair. */
function capped(text: string, max: number): string {
  const points = Array.from(text);
  return points.length <= max ? text : points.slice(0, max).join('').trimEnd();
}

/** One line: brand-brain's normalisation (NFC, no invisible characters), then single spaces. */
function oneLine(raw: string): string {
  return normalizeText(raw).split(/\s+/u).join(' ').trim();
}

/**
 * De-identifies and caps one field. Redaction runs on the caller's words before anything is
 * stored; a placeholder is longer than some identifiers, so the result is capped again (cutting a
 * placeholder short still leaves no personal data).
 */
function cleaned(
  raw: string,
  max: number,
  field: string,
): Result<{ readonly text: string; readonly redacted: number }, AppError> {
  const line = oneLine(raw);
  if (line.length === 0) return err(invalid(field, `${field} is empty`));
  if (codePoints(line) > max) {
    return err(invalid(field, `${field} is over ${String(max)} characters`));
  }
  const redaction = redactPersonalData(line);
  const redacted = Object.values(redaction.counts).reduce((sum, count) => sum + count, 0);
  return ok({ text: capped(redaction.text, max), redacted });
}

function isChannel(value: string): value is QuestionChannel {
  return (QUESTION_CHANNELS as readonly string[]).includes(value);
}

/**
 * A validated, de-identified question ready to store. Emails, phone, national ID and card numbers
 * and LINE IDs are replaced by placeholders (brand-brain's ingestion redaction); names are not,
 * which is why the agent is told to log the question, never who asked it.
 */
export function prepareQuestion(
  input: QuestionInput,
  context: QuestionContext,
): Result<Question, AppError> {
  if (!isChannel(input.channel)) return err(invalid('channel', 'unknown channel'));
  const text = cleaned(input.text, MAX_QUESTION_CHARS, 'text');
  if (!text.ok) return text;
  let note: { readonly text: string; readonly redacted: number } | null = null;
  if (input.context !== undefined && input.context !== null && oneLine(input.context) !== '') {
    const prepared = cleaned(input.context, MAX_CONTEXT_CHARS, 'context');
    if (!prepared.ok) return prepared;
    note = prepared.value;
  }
  const occurredAt = input.occurredAt ?? context.now;
  if (Number.isNaN(occurredAt.getTime())) return err(invalid('occurredAt', 'not a time'));
  const age = context.now.getTime() - occurredAt.getTime();
  if (age < -CLOCK_SKEW_MS) return err(invalid('occurredAt', 'in the future'));
  if (age > MAX_QUESTION_AGE_DAYS * DAY_MS) {
    return err(invalid('occurredAt', `older than ${String(MAX_QUESTION_AGE_DAYS)} days`));
  }
  return ok({
    id: context.id,
    tenantId: context.tenantId,
    brandId: context.brandId,
    channel: input.channel,
    text: text.value.text,
    context: note?.text ?? null,
    redactedItems: text.value.redacted + (note?.redacted ?? 0),
    // A slightly fast client clock is read as "now", never as a future time.
    occurredAt: age < 0 ? context.now : occurredAt,
    topicId: null,
    recordedBy: context.recordedBy,
    createdAt: context.now,
  });
}
