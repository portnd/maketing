import {
  AppError,
  err,
  ok,
  type Id,
  type Result,
  type TenantId,
  type UserId,
} from '@agency-os/kernel';
import { CONVERSIONS, type Conversion } from '@agency-os/onboarding/contract';
import type { GuardrailCheck } from './guardrails.js';

export type ContentItemId = Id<'ContentItemId'>;
export type BrandId = Id<'BrandId'>;

/** The approval kind of a content review; only this module decides it (ADR 0037). */
export const CONTENT_REVIEW_KIND = 'content.review';

export const CONTENT_FORMATS = [
  'carousel',
  'reel_script',
  'caption',
  'story',
  'blog_post',
  'linkedin_post',
  'gbp_post',
  'media_set',
] as const;
export type ContentFormat = (typeof CONTENT_FORMATS)[number];

export const CONTENT_CHANNELS = [
  'instagram',
  'facebook',
  'tiktok',
  'linkedin',
  'google_business',
  'website',
  'line',
  'multi',
] as const;
export type ContentChannel = (typeof CONTENT_CHANNELS)[number];

export const CONTENT_AUDIENCES = ['b2c', 'b2b'] as const;
export type ContentAudience = (typeof CONTENT_AUDIENCES)[number];

export const CONTENT_LANGUAGES = ['th', 'en'] as const;
export type ContentLanguage = (typeof CONTENT_LANGUAGES)[number];

export const CONTENT_STATUSES = [
  'idea',
  'draft',
  'in_review',
  'client_review',
  'approved',
  'changes_requested',
  'scheduled',
  'published',
  'archived',
] as const;
export type ContentStatus = (typeof CONTENT_STATUSES)[number];

/**
 * Which side of the review someone stands on (ADR 0055): the agency's team looks first, the
 * client only at what the team let through.
 */
export const REVIEW_SIDES = ['team', 'client'] as const;
export type ReviewSide = (typeof REVIEW_SIDES)[number];

/** What the client may see. Unfinished, sent back and archived work stays with the team. */
export const CLIENT_VISIBLE_STATUSES = [
  'client_review',
  'approved',
  'scheduled',
  'published',
] as const;

/** Approved for use: the files may be downloaded as a set. */
export const READY_STATUSES = ['approved', 'scheduled', 'published'] as const;

export const isReady = (status: ContentStatus): boolean =>
  (READY_STATUSES as readonly ContentStatus[]).includes(status);

export const isVisibleTo = (side: ReviewSide, status: ContentStatus): boolean =>
  side === 'team' || (CLIENT_VISIBLE_STATUSES as readonly ContentStatus[]).includes(status);

/** Where a person (or the chat, for them) may still change the words. */
export const EDITABLE_STATUSES = ['idea', 'draft', 'changes_requested'] as const;

/**
 * Which channels each format is made for; the database holds the same pairs as a CHECK. A
 * Google Business Profile post only exists on Google, a blog post on the website. A media set is
 * one produced piece (clips, feed images, stories and a caption) for every channel the brand uses.
 */
export const FORMAT_CHANNELS: Readonly<Record<ContentFormat, readonly ContentChannel[]>> = {
  carousel: ['instagram', 'facebook', 'tiktok', 'linkedin'],
  reel_script: ['instagram', 'facebook', 'tiktok'],
  caption: ['instagram', 'facebook', 'tiktok', 'linkedin', 'line'],
  story: ['instagram', 'facebook', 'line'],
  blog_post: ['website'],
  linkedin_post: ['linkedin'],
  gbp_post: ['google_business'],
  media_set: ['multi'],
};

/**
 * Body length caps in characters (code points), from the platforms' own limits: Instagram
 * captions 2,200, LinkedIn posts 3,000, Google Business Profile posts 1,500. Scripts and
 * carousels hold every slide or shot; a blog post is long-form.
 */
export const BODY_LIMITS: Readonly<Record<ContentFormat, number>> = {
  carousel: 5_000,
  reel_script: 5_000,
  caption: 2_200,
  story: 1_000,
  blog_post: 50_000,
  linkedin_post: 3_000,
  gbp_post: 1_500,
  // The caption that goes with the files; Instagram's limit.
  media_set: 2_200,
};

export const MAX_TITLE_CHARS = 200;
/** Instagram's own limit per post. */
export const MAX_HASHTAGS = 30;
export const MAX_HASHTAG_CHARS = 100;
export const MAX_MEDIA_NOTES_CHARS = 2_000;
export const MAX_MEDIA_LINKS = 10;
export const MAX_URL_LENGTH = 2_048;
export const MAX_COMMENT_CHARS = 2_000;

/**
 * The lead action an item is made to drive (ADR 0040): the closed conversion set (ADR 0049).
 * `awareness` is for reach-only posts. Which of these a brand may use is its playbook's
 * content goals ({@link checkGoalFits}).
 */
export const CONTENT_GOALS = CONVERSIONS;
export type ContentGoal = Conversion;

/**
 * Refuses a goal the brand's playbook does not use (CONFLICT `goal_not_in_playbook`, with the
 * allowed goals). An item without a goal, or one keeping the goal it already had (`before`), is
 * always fine: a brand that changes its business model keeps its existing items editable.
 */
export function checkGoalFits(
  goal: ContentGoal | null,
  allowed: readonly ContentGoal[],
  before?: ContentGoal | null,
): AppError | undefined {
  if (goal === null || goal === before || allowed.includes(goal)) return undefined;
  return new AppError('CONFLICT', "The goal is not one of the brand's playbook goals", {
    details: { reason: 'goal_not_in_playbook', field: 'goal', goal, allowed: [...allowed] },
  });
}

/** How the opening line grabs attention; the scorecard compares leads per hook type. */
export const HOOK_TYPES = [
  'question',
  'number',
  'story',
  'myth',
  'how_to',
  'trend',
  'offer',
  'social_proof',
  'other',
] as const;
export type HookType = (typeof HOOK_TYPES)[number];

export const MAX_HOOK_CHARS = 300;
/** Trend signals one item may build on. */
export const MAX_TREND_SIGNALS = 5;
/** A/B variant group: lower-case letters, digits and hyphens, e.g. `dec-sleep-hook`. */
export const VARIANT_GROUP_PATTERN = /^[a-z0-9][a-z0-9-]{0,59}$/;
/** A/B variant label inside its group, e.g. `a` or `b`. */
export const VARIANT_LABEL_PATTERN = /^[a-z0-9]{1,20}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type ActorType = 'user' | 'agent' | 'system';

export interface Actor {
  readonly type: ActorType;
  readonly id: string;
}

/** The words and plan of an item: everything a writer edits. */
export interface ContentFields {
  readonly format: ContentFormat;
  readonly channel: ContentChannel;
  readonly audience: ContentAudience;
  readonly language: ContentLanguage;
  readonly title: string;
  /** Markdown. Empty while the item is an idea. */
  readonly body: string;
  /** Without `#`, unique ignoring case. */
  readonly hashtags: readonly string[];
  /** Footage and assets to use, for the editor. */
  readonly mediaNotes: string | null;
  readonly mediaLinks: readonly string[];
  /** Planned publish time; the calendar shows items by it. */
  readonly plannedAt: Date | null;
  /** The creator brief (ADR 0040): the lead goal, the hook and the trends it builds on. */
  readonly goal: ContentGoal | null;
  readonly hook: string | null;
  readonly hookType: HookType | null;
  /** growth trend signal ids, lower-case, unique, at most {@link MAX_TREND_SIGNALS}. */
  readonly trendSignalIds: readonly string[];
  /** A/B test: items sharing a group are variants; the label names this one. */
  readonly variantGroup: string | null;
  readonly variantLabel: string | null;
  /** The confirmed insight persona the item is written for (ADR 0035), lower-case, or null. */
  readonly personaId: string | null;
}

export interface ReviewRecord {
  readonly approvalId: string;
  readonly submittedAt: Date;
  readonly submittedBy: Actor;
}

/** A person of the team looked at the words and files and let the client see them. */
export interface TeamPass {
  readonly by: UserId;
  readonly at: Date;
}

export interface DecisionRecord {
  readonly outcome: 'approved' | 'changes_requested';
  readonly by: UserId;
  /** Null on decisions taken before ADR 0055. */
  readonly side: ReviewSide | null;
  readonly at: Date;
  readonly comment: string | null;
}

export interface ContentItem extends ContentFields {
  readonly id: ContentItemId;
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
  readonly status: ContentStatus;
  readonly liveUrl: string | null;
  readonly publishedAt: Date | null;
  /** The last guardrail check; cleared whenever the words change. */
  readonly guardrailCheck: GuardrailCheck | null;
  /** The current (or last) review request. */
  readonly review: ReviewRecord | null;
  /** Set while the client looks and after; null when the team decided alone. */
  readonly teamPass: TeamPass | null;
  /** The reviewer's decision on the current review. */
  readonly decision: DecisionRecord | null;
  readonly createdBy: Actor;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** Fields as they arrive from a person or a chat: untrusted. */
export interface ContentFieldsInput {
  readonly format?: string | undefined;
  readonly channel?: string | undefined;
  readonly audience?: string | undefined;
  readonly language?: string | undefined;
  readonly title?: string | undefined;
  readonly body?: string | undefined;
  readonly hashtags?: readonly string[] | undefined;
  /** null clears the notes. */
  readonly mediaNotes?: string | null | undefined;
  readonly mediaLinks?: readonly string[] | undefined;
  /** null clears the plan. */
  readonly plannedAt?: Date | null | undefined;
  /** null clears the brief field. */
  readonly goal?: string | null | undefined;
  readonly hook?: string | null | undefined;
  readonly hookType?: string | null | undefined;
  readonly trendSignalIds?: readonly string[] | undefined;
  /** null leaves the A/B test (and drops the label). */
  readonly variantGroup?: string | null | undefined;
  readonly variantLabel?: string | null | undefined;
  /** null clears the persona. */
  readonly personaId?: string | null | undefined;
}

function invalid(field: string, message: string): AppError {
  return new AppError('VALIDATION_FAILED', `Invalid content item: ${message}`, {
    details: { field },
  });
}

function conflict(status: ContentStatus, action: string): AppError {
  return new AppError('CONFLICT', `A ${status} item cannot ${action.replaceAll('_', ' ')}`, {
    details: { status, action },
  });
}

/** Characters as PostgreSQL counts them (code points, not UTF-16 units). */
export const charLength = (value: string): number => Array.from(value).length;

const oneOf = <T extends string>(values: readonly T[], value: string | undefined): value is T =>
  value !== undefined && (values as readonly string[]).includes(value);

const HASHTAG = /^[\p{L}\p{M}\p{N}_]+$/u;

/** An absolute https URL in canonical form, or undefined when it is not one. */
export function httpsUrl(value: string): string | undefined {
  const trimmed = value.trim();
  if (trimmed === '' || /\s/.test(trimmed)) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== 'https:' || parsed.href.length > MAX_URL_LENGTH) return undefined;
  return parsed.href;
}

function normalizeHashtags(raw: readonly string[]): Result<string[], AppError> {
  const tags: string[] = [];
  const seen = new Set<string>();
  for (const value of raw) {
    const tag = value.trim().replace(/^#+/, '').normalize('NFC');
    if (charLength(tag) > MAX_HASHTAG_CHARS || !HASHTAG.test(tag)) {
      return err(
        invalid(
          'hashtags',
          `a hashtag is 1–${String(MAX_HASHTAG_CHARS)} letters, digits or underscores`,
        ),
      );
    }
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
  }
  if (tags.length > MAX_HASHTAGS) {
    return err(invalid('hashtags', `at most ${String(MAX_HASHTAGS)} hashtags`));
  }
  return ok(tags);
}

function normalizeLinks(raw: readonly string[]): Result<string[], AppError> {
  const links: string[] = [];
  for (const value of raw) {
    const link = httpsUrl(value);
    if (link === undefined) return err(invalid('mediaLinks', 'media links must be https URLs'));
    if (!links.includes(link)) links.push(link);
  }
  if (links.length > MAX_MEDIA_LINKS) {
    return err(invalid('mediaLinks', `at most ${String(MAX_MEDIA_LINKS)} media links`));
  }
  return ok(links);
}

function normalizeTrendIds(raw: readonly string[]): Result<string[], AppError> {
  const ids: string[] = [];
  for (const value of raw) {
    const id = value.trim().toLowerCase();
    if (!UUID_PATTERN.test(id)) return err(invalid('trendSignalIds', 'trend signal ids are UUIDs'));
    if (!ids.includes(id)) ids.push(id);
  }
  if (ids.length > MAX_TREND_SIGNALS) {
    return err(invalid('trendSignalIds', `at most ${String(MAX_TREND_SIGNALS)} trend signals`));
  }
  return ok(ids);
}

/** Picks the input when it says something (null included), else the base. */
function pick<T>(input: T | null | undefined, base: T | null | undefined): T | null {
  return input === undefined ? (base ?? null) : input;
}

/** null stays null; a listed value is kept; anything else is undefined (refused). */
function closedOrNull<T extends string>(
  values: readonly T[],
  value: string | null,
): T | null | undefined {
  if (value === null) return null;
  return oneOf(values, value) ? value : undefined;
}

interface Brief {
  readonly goal: ContentGoal | null;
  readonly hook: string | null;
  readonly hookType: HookType | null;
  readonly trendSignalIds: readonly string[];
  readonly variantGroup: string | null;
  readonly variantLabel: string | null;
  readonly personaId: string | null;
}

function validateBrief(input: ContentFieldsInput, base?: ContentFields): Result<Brief, AppError> {
  const goal = closedOrNull(CONTENT_GOALS, pick<string>(input.goal, base?.goal));
  if (goal === undefined) return err(invalid('goal', 'unknown goal'));
  const hook = (pick(input.hook, base?.hook) ?? '').replace(/\s+/g, ' ').trim();
  if (charLength(hook) > MAX_HOOK_CHARS) {
    return err(invalid('hook', `a hook is at most ${String(MAX_HOOK_CHARS)} characters`));
  }
  const hookType = closedOrNull(HOOK_TYPES, pick<string>(input.hookType, base?.hookType));
  if (hookType === undefined) return err(invalid('hookType', 'unknown hook type'));
  const trends = normalizeTrendIds(input.trendSignalIds ?? base?.trendSignalIds ?? []);
  if (!trends.ok) return trends;
  const group = pick(input.variantGroup, base?.variantGroup)?.trim().toLowerCase() ?? null;
  if (group !== null && !VARIANT_GROUP_PATTERN.test(group)) {
    return err(invalid('variantGroup', 'a variant group is 1–60 lower-case letters, digits or -'));
  }
  // Leaving the group drops the label with it.
  const rawLabel =
    input.variantGroup === null ? null : pick(input.variantLabel, base?.variantLabel);
  const label = rawLabel?.trim().toLowerCase() ?? null;
  if (label !== null && (group === null || !VARIANT_LABEL_PATTERN.test(label))) {
    return err(
      invalid('variantLabel', 'a variant label is 1–20 lower-case letters or digits, in a group'),
    );
  }
  const personaId = pick(input.personaId, base?.personaId)?.trim().toLowerCase() ?? null;
  if (personaId !== null && UUID_PATTERN.exec(personaId) === null) {
    return err(invalid('personaId', 'a persona id is a UUID'));
  }
  return ok({
    goal,
    hook: hook === '' ? null : hook,
    hookType,
    trendSignalIds: trends.value,
    variantGroup: group,
    variantLabel: label,
    personaId,
  });
}

/**
 * Validates and normalises an item's fields, `base` filled in where the input leaves a field
 * out. Titles are one line; bodies keep their Markdown with LF line endings; blank notes mean
 * none. `VALIDATION_FAILED` names the first failing field, never its value.
 */
export function validateContentFields(
  input: ContentFieldsInput,
  base?: ContentFields,
): Result<ContentFields, AppError> {
  const format = input.format ?? base?.format;
  if (!oneOf(CONTENT_FORMATS, format)) return err(invalid('format', 'unknown format'));
  const channel = input.channel ?? base?.channel;
  if (!oneOf(CONTENT_CHANNELS, channel)) return err(invalid('channel', 'unknown channel'));
  if (!FORMAT_CHANNELS[format].includes(channel)) {
    return err(invalid('channel', `a ${format} is not made for ${channel}`));
  }
  const audience = input.audience ?? base?.audience;
  if (!oneOf(CONTENT_AUDIENCES, audience)) return err(invalid('audience', 'unknown audience'));
  const language = input.language ?? base?.language;
  if (!oneOf(CONTENT_LANGUAGES, language)) return err(invalid('language', 'unknown language'));

  const title = (input.title ?? base?.title ?? '').replace(/\s+/g, ' ').trim();
  if (title === '' || charLength(title) > MAX_TITLE_CHARS) {
    return err(invalid('title', `title must be 1–${String(MAX_TITLE_CHARS)} characters`));
  }
  const body = (input.body ?? base?.body ?? '').replace(/\r\n?/g, '\n').trim();
  if (charLength(body) > BODY_LIMITS[format]) {
    return err(
      invalid('body', `a ${format} body is at most ${String(BODY_LIMITS[format])} characters`),
    );
  }
  const hashtags = normalizeHashtags(input.hashtags ?? base?.hashtags ?? []);
  if (!hashtags.ok) return hashtags;

  const rawNotes = input.mediaNotes === undefined ? base?.mediaNotes : input.mediaNotes;
  const notes = rawNotes?.trim() ?? '';
  if (charLength(notes) > MAX_MEDIA_NOTES_CHARS) {
    return err(
      invalid('mediaNotes', `media notes are at most ${String(MAX_MEDIA_NOTES_CHARS)} characters`),
    );
  }
  const links = normalizeLinks(input.mediaLinks ?? base?.mediaLinks ?? []);
  if (!links.ok) return links;

  const plannedAt = input.plannedAt === undefined ? (base?.plannedAt ?? null) : input.plannedAt;
  if (plannedAt !== null && Number.isNaN(plannedAt.getTime())) {
    return err(invalid('plannedAt', 'planned time is not a valid time'));
  }
  const brief = validateBrief(input, base);
  if (!brief.ok) return brief;
  return ok({
    ...brief.value,
    format,
    channel,
    audience,
    language,
    title,
    body,
    hashtags: hashtags.value,
    mediaNotes: notes === '' ? null : notes,
    mediaLinks: links.value,
    plannedAt,
  });
}

export const isEditable = (status: ContentStatus): boolean =>
  (EDITABLE_STATUSES as readonly ContentStatus[]).includes(status);

export interface NewItemContext {
  readonly id: ContentItemId;
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
  readonly createdBy: Actor;
  readonly now: Date;
  /** Ideas are a title and a note; drafts already carry the words (the chat creates drafts). */
  readonly status: 'idea' | 'draft';
}

export function createContentItem(
  input: ContentFieldsInput,
  context: NewItemContext,
): Result<ContentItem, AppError> {
  const fields = validateContentFields(input);
  if (!fields.ok) return fields;
  return ok({
    ...fields.value,
    id: context.id,
    tenantId: context.tenantId,
    brandId: context.brandId,
    status: context.status,
    liveUrl: null,
    publishedAt: null,
    guardrailCheck: null,
    review: null,
    teamPass: null,
    decision: null,
    createdBy: context.createdBy,
    createdAt: context.now,
    updatedAt: context.now,
  });
}

/**
 * Changes the words or the plan of an item that is still being written. The last guardrail
 * check no longer describes the text, so it is dropped. `CONFLICT` once the item is in review
 * or later: approved words never change without a new review (`revise` first).
 */
export function editContentItem(
  item: ContentItem,
  input: ContentFieldsInput,
  now: Date,
): Result<ContentItem, AppError> {
  const editable = checkEditable(item.status, 'edit');
  if (!editable.ok) return editable;
  const fields = validateContentFields(input, item);
  if (!fields.ok) return fields;
  return ok({ ...item, ...fields.value, guardrailCheck: null, updatedAt: now });
}

/** Stores a fresh guardrail check on an item that is still being written. */
export function recordGuardrailCheck(
  item: ContentItem,
  check: GuardrailCheck,
  now: Date,
): Result<ContentItem, AppError> {
  const editable = checkEditable(item.status, 'check');
  if (!editable.ok) return editable;
  return ok({ ...item, guardrailCheck: check, updatedAt: now });
}

export type ContentCommand =
  | { readonly action: 'start_draft' }
  | {
      readonly action: 'submit';
      readonly check: GuardrailCheck;
      readonly approvalId: string;
      readonly by: Actor;
    }
  | { readonly action: 'pass_to_client'; readonly by: UserId }
  | {
      readonly action: 'approve';
      readonly by: UserId;
      readonly side: ReviewSide;
      readonly comment?: string | undefined;
    }
  | {
      readonly action: 'request_changes';
      readonly by: UserId;
      readonly side: ReviewSide;
      readonly comment: string;
    }
  | { readonly action: 'schedule'; readonly plannedAt: Date }
  | { readonly action: 'unschedule' }
  | { readonly action: 'publish'; readonly liveUrl: string; readonly publishedAt: Date }
  | { readonly action: 'archive' }
  | { readonly action: 'revise' };

export type ContentAction = ContentCommand['action'];

/** The lifecycle as a table: which statuses each action leaves from, and where it goes. */
export const TRANSITIONS: Readonly<
  Record<ContentAction, { readonly from: readonly ContentStatus[]; readonly to: ContentStatus }>
> = {
  start_draft: { from: ['idea'], to: 'draft' },
  submit: { from: ['draft', 'changes_requested'], to: 'in_review' },
  pass_to_client: { from: ['in_review'], to: 'client_review' },
  // The team may approve for a client who answered elsewhere; the side is recorded.
  approve: { from: ['in_review', 'client_review'], to: 'approved' },
  request_changes: { from: ['in_review', 'client_review'], to: 'changes_requested' },
  schedule: { from: ['approved', 'scheduled'], to: 'scheduled' },
  unschedule: { from: ['scheduled'], to: 'approved' },
  publish: { from: ['approved', 'scheduled'], to: 'published' },
  // Not from a review: a person decides first, so no review request is left open.
  archive: {
    from: ['idea', 'draft', 'changes_requested', 'approved', 'scheduled', 'published'],
    to: 'archived',
  },
  revise: { from: ['approved', 'scheduled'], to: 'draft' },
};

export const CONTENT_ACTIONS = Object.keys(TRANSITIONS) as ContentAction[];

const CLIENT_ACTIONS: readonly ContentAction[] = ['approve', 'request_changes'];

/** What can happen next to an item in `status`; the client only answers what it was sent. */
export function allowedActions(status: ContentStatus, side: ReviewSide = 'team'): ContentAction[] {
  return CONTENT_ACTIONS.filter(
    (action) =>
      TRANSITIONS[action].from.includes(status) &&
      (side === 'team' || (status === 'client_review' && CLIENT_ACTIONS.includes(action))),
  );
}

/** `CONFLICT` unless `action` leaves from `status`. */
export function checkAction(status: ContentStatus, action: ContentAction): Result<void, AppError> {
  return TRANSITIONS[action].from.includes(status) ? ok(undefined) : err(conflict(status, action));
}

/** `CONFLICT` unless an item in `status` may still be edited or checked. */
export function checkEditable(
  status: ContentStatus,
  what: 'edit' | 'check',
): Result<void, AppError> {
  return isEditable(status) ? ok(undefined) : err(conflict(status, what));
}

function comment(value: string | undefined, required: boolean): Result<string | null, AppError> {
  const trimmed = value?.trim() ?? '';
  if (required && trimmed === '') {
    return err(invalid('comment', 'say what to change'));
  }
  if (charLength(trimmed) > MAX_COMMENT_CHARS) {
    return err(invalid('comment', `comment is at most ${String(MAX_COMMENT_CHARS)} characters`));
  }
  return ok(trimmed === '' ? null : trimmed);
}

/**
 * Moves an item through its lifecycle (the state machine, ADR 0037):
 * idea → draft → in_review → client_review → approved | changes_requested → scheduled →
 * published → archived (ADR 0055: the team looks first, then the client).
 * - `submit` needs words and a guardrail check (findings do not block: the reviewer sees them)
 * - `request_changes` needs a comment; `approve` may carry one
 * - `schedule` needs a future time; `publish` an https live URL and a time not in the future
 * - `revise` takes approved words back to draft, dropping the approval
 * `CONFLICT` when the action does not leave from the item's status; nothing else is checked then.
 */
export function transition(
  item: ContentItem,
  command: ContentCommand,
  now: Date,
): Result<ContentItem, AppError> {
  const allowed = checkAction(item.status, command.action);
  if (!allowed.ok) return allowed;
  const moved = { ...item, status: TRANSITIONS[command.action].to, updatedAt: now };
  switch (command.action) {
    case 'start_draft':
    case 'unschedule':
    case 'archive':
      return ok(moved);
    case 'submit':
      if (item.body === '') return err(invalid('body', 'write the body before review'));
      return ok({
        ...moved,
        guardrailCheck: command.check,
        review: { approvalId: command.approvalId, submittedAt: now, submittedBy: command.by },
        teamPass: null,
        decision: null,
      });
    case 'pass_to_client':
      return ok({ ...moved, teamPass: { by: command.by, at: now } });
    case 'approve':
    case 'request_changes': {
      // Nothing the team has not passed is the client's to decide.
      if (command.side === 'client' && item.status !== 'client_review') {
        return err(conflict(item.status, command.action));
      }
      const text = comment(command.comment, command.action === 'request_changes');
      if (!text.ok) return text;
      return ok({
        ...moved,
        decision: {
          outcome: command.action === 'approve' ? 'approved' : 'changes_requested',
          by: command.by,
          side: command.side,
          at: now,
          comment: text.value,
        },
      });
    }
    case 'schedule':
      if (Number.isNaN(command.plannedAt.getTime()) || command.plannedAt <= now) {
        return err(invalid('plannedAt', 'schedule a time in the future'));
      }
      return ok({ ...moved, plannedAt: command.plannedAt });
    case 'publish': {
      const liveUrl = httpsUrl(command.liveUrl);
      if (liveUrl === undefined) return err(invalid('liveUrl', 'live URL must be https'));
      if (Number.isNaN(command.publishedAt.getTime()) || command.publishedAt > now) {
        return err(invalid('publishedAt', 'published time cannot be in the future'));
      }
      return ok({ ...moved, liveUrl, publishedAt: command.publishedAt });
    }
    case 'revise':
      return ok({ ...moved, review: null, teamPass: null, decision: null });
  }
}
