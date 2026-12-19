import { AppError, err, ok, type Id, type Result, type TenantId } from '@agency-os/kernel';
import {
  charLength,
  createContentItem,
  httpsUrl,
  MAX_HOOK_CHARS,
  MAX_MEDIA_LINKS,
  MAX_TITLE_CHARS,
  type Actor,
  type BrandId,
  type ContentAudience,
  type ContentGoal,
  type ContentItem,
  type ContentItemId,
  type HookType,
} from './content-item.js';
import type { ProductionJobId } from './production.js';

/**
 * Content ideas a person picks from (ADR 0062). A worker researches the brand, its results and the
 * web, and proposes ideas for every customer group; nobody types a brief or chooses an audience.
 */

export type IdeaBatchId = Id<'IdeaBatchId'>;
export type IdeaId = Id<'IdeaId'>;

export const MAX_IDEA_GROUPS = 8;
/** One is enough: a quota of three made workers stretch spent facts into repeats (18 Dec 2026). */
export const MIN_GROUP_IDEAS = 1;
export const MAX_GROUP_IDEAS = 6;
export const MAX_BATCH_IDEAS = MAX_IDEA_GROUPS * MAX_GROUP_IDEAS;
export const MAX_LEARNED = 8;
export const MAX_LEARNED_CHARS = 300;
export const MAX_REASON_CHARS = 500;
/** Leaves room for the customer group above it in the item's notes. */
export const MAX_BRIEF_CHARS = 1_700;
export const MAX_IDEA_SOURCES = MAX_MEDIA_LINKS;

/** What the brand's own results say. `gaps` names the data that was missing, never a guess. */
export interface Learned {
  readonly worked: readonly string[];
  readonly notWorked: readonly string[];
  readonly gaps: readonly string[];
}

export interface ContentIdea {
  readonly id: IdeaId;
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
  readonly batchId: IdeaBatchId;
  /** 1-based, over the whole batch; groups follow each other. */
  readonly position: number;
  readonly group: string;
  readonly audience: ContentAudience;
  readonly personaId: string | null;
  readonly title: string;
  readonly hook: string;
  readonly hookType: HookType | null;
  readonly goal: ContentGoal | null;
  /** Why it should work for this group, for the person who picks. */
  readonly reason: string;
  /** What to make, for whoever makes it. */
  readonly brief: string;
  readonly sources: readonly string[];
  /** The item it became, once ordered. */
  readonly itemId: ContentItemId | null;
}

export interface IdeaBatch {
  readonly id: IdeaBatchId;
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
  readonly jobId: ProductionJobId;
  readonly learned: Learned;
  readonly createdBy: Actor;
  readonly createdAt: Date;
  readonly ideas: readonly ContentIdea[];
}

/** Ideas as they arrive from a chat: untrusted. */
export interface IdeaInput {
  readonly title: string;
  readonly hook: string;
  readonly hookType?: string | undefined;
  readonly goal?: string | undefined;
  readonly reason: string;
  readonly brief: string;
  readonly sources?: readonly string[] | undefined;
}
export interface IdeaGroupInput {
  readonly name: string;
  readonly audience: string;
  readonly personaId?: string | undefined;
  readonly ideas: readonly IdeaInput[];
}

/** The customers the brand already knows about: its confirmed personas, else its profile's. */
export interface CustomerGroups {
  readonly personas: readonly {
    readonly id: string;
    readonly name: string;
    readonly audience: ContentAudience;
  }[];
  readonly audiences: readonly string[];
}

const invalid = (field: string, message: string, reason?: string) =>
  new AppError('VALIDATION_FAILED', `Invalid ideas: ${message}`, {
    details: { field, ...(reason !== undefined && { reason }) },
  });

const oneLine = (value: string) => value.replace(/\s+/g, ' ').trim();
const nameKey = (value: string) => oneLine(value).normalize('NFC').toLowerCase();

function text(field: string, raw: string, max: number): Result<string, AppError> {
  const value = raw.replace(/\r\n?/g, '\n').trim();
  return value === '' || charLength(value) > max
    ? err(invalid(field, `${field} must be 1–${String(max)} characters`))
    : ok(value);
}

function lines(field: keyof Learned, raw: readonly string[]): Result<string[], AppError> {
  if (raw.length > MAX_LEARNED) {
    return err(invalid(field, `at most ${String(MAX_LEARNED)} lines`));
  }
  const values: string[] = [];
  for (const line of raw) {
    const value = text(field, oneLine(line), MAX_LEARNED_CHARS);
    if (!value.ok) return value;
    values.push(value.value);
  }
  return ok(values);
}

function checkLearned(raw: Learned): Result<Learned, AppError> {
  const worked = lines('worked', raw.worked);
  if (!worked.ok) return worked;
  const notWorked = lines('notWorked', raw.notWorked);
  if (!notWorked.ok) return notWorked;
  const gaps = lines('gaps', raw.gaps);
  if (!gaps.ok) return gaps;
  if (worked.value.length + notWorked.value.length + gaps.value.length === 0) {
    return err(invalid('worked', 'say what the results show, or in gaps what data is missing'));
  }
  return ok({ worked: worked.value, notWorked: notWorked.value, gaps: gaps.value });
}

/** Every customer group the brand knows must get its own ideas; none is left out quietly. */
function checkCovered(
  groups: readonly IdeaGroupInput[],
  known: CustomerGroups,
): AppError | undefined {
  const names = groups.map((group) => nameKey(group.name));
  if (new Set(names).size < names.length) return invalid('groups', 'two groups share a name');
  if (known.personas.length > 0) {
    const covered = new Set(groups.map((group) => group.personaId?.toLowerCase()));
    const missed = known.personas.some((persona) => !covered.has(persona.id.toLowerCase()));
    return missed
      ? invalid('groups', 'every confirmed persona needs a group', 'group_missing')
      : undefined;
  }
  return known.audiences.some((name) => !names.includes(nameKey(name)))
    ? invalid('groups', 'every audience of the profile needs a group', 'group_missing')
    : undefined;
}

export interface BatchContext {
  readonly id: IdeaBatchId;
  readonly tenantId: TenantId;
  readonly brandId: BrandId;
  readonly jobId: ProductionJobId;
  readonly createdBy: Actor;
  readonly now: Date;
  readonly nextIdeaId: () => IdeaId;
  readonly customers: CustomerGroups;
}

export function createIdeaBatch(
  input: { readonly learned: Learned; readonly groups: readonly IdeaGroupInput[] },
  context: BatchContext,
): Result<IdeaBatch, AppError> {
  const learned = checkLearned(input.learned);
  if (!learned.ok) return learned;
  if (input.groups.length < 1 || input.groups.length > MAX_IDEA_GROUPS) {
    return err(invalid('groups', `1–${String(MAX_IDEA_GROUPS)} customer groups`));
  }
  const uncovered = checkCovered(input.groups, context.customers);
  if (uncovered !== undefined) return err(uncovered);

  const ideas: ContentIdea[] = [];
  for (const group of input.groups) {
    const name = text('name', oneLine(group.name), MAX_TITLE_CHARS);
    if (!name.ok) return name;
    if (group.ideas.length < MIN_GROUP_IDEAS || group.ideas.length > MAX_GROUP_IDEAS) {
      return err(
        invalid(
          'ideas',
          `${String(MIN_GROUP_IDEAS)}–${String(MAX_GROUP_IDEAS)} ideas for each group`,
        ),
      );
    }
    const personaId = group.personaId?.trim().toLowerCase() ?? null;
    if (personaId !== null) {
      const persona = context.customers.personas.find(({ id }) => id.toLowerCase() === personaId);
      if (persona?.audience !== group.audience) {
        return err(
          invalid('personaId', 'name a confirmed persona of this audience', 'persona_unusable'),
        );
      }
    }
    for (const raw of group.ideas) {
      const idea = toIdea(raw, { ...group, name: name.value, personaId }, context, ideas.length);
      if (!idea.ok) return idea;
      ideas.push(idea.value);
    }
  }
  return ok({
    id: context.id,
    tenantId: context.tenantId,
    brandId: context.brandId,
    jobId: context.jobId,
    learned: learned.value,
    createdBy: context.createdBy,
    createdAt: context.now,
    ideas,
  });
}

function toIdea(
  raw: IdeaInput,
  group: { readonly name: string; readonly audience: string; readonly personaId: string | null },
  context: BatchContext,
  before: number,
): Result<ContentIdea, AppError> {
  const hook = text('hook', raw.hook, MAX_HOOK_CHARS);
  if (!hook.ok) return hook;
  const reason = text('reason', raw.reason, MAX_REASON_CHARS);
  if (!reason.ok) return reason;
  const brief = text('brief', raw.brief, MAX_BRIEF_CHARS);
  if (!brief.ok) return brief;
  const sources = [...new Set((raw.sources ?? []).map(httpsUrl))];
  if (sources.length > MAX_IDEA_SOURCES || sources.includes(undefined)) {
    return err(invalid('sources', `at most ${String(MAX_IDEA_SOURCES)} https links`));
  }
  // The item it would become decides about the rest, so an idea on offer can always be ordered.
  const item = createContentItem(
    {
      ...ITEM_SHAPE,
      audience: group.audience,
      title: raw.title,
      hook: hook.value,
      hookType: raw.hookType,
      goal: raw.goal,
      personaId: group.personaId,
    },
    {
      id: '' as ContentItemId,
      tenantId: context.tenantId,
      brandId: context.brandId,
      createdBy: context.createdBy,
      now: context.now,
      status: 'idea',
    },
  );
  if (!item.ok) return item;
  return ok({
    id: context.nextIdeaId(),
    tenantId: context.tenantId,
    brandId: context.brandId,
    batchId: context.id,
    position: before + 1,
    group: group.name,
    audience: item.value.audience,
    personaId: item.value.personaId,
    title: item.value.title,
    hook: item.value.hook ?? hook.value,
    hookType: item.value.hookType,
    goal: item.value.goal,
    reason: reason.value,
    brief: brief.value,
    sources: sources.filter((url) => url !== undefined),
    itemId: null,
  });
}

/** Every idea becomes one media set: the clip, feed images, stories and caption together. */
const ITEM_SHAPE = { format: 'media_set', channel: 'multi', language: 'th' } as const;

/** The item an ordered idea becomes; `personas` are the ones still confirmed now. */
export function itemFromIdea(
  idea: ContentIdea,
  order: {
    readonly id: ContentItemId;
    readonly by: Actor;
    readonly now: Date;
    readonly personas: CustomerGroups['personas'];
  },
): Result<ContentItem, AppError> {
  const confirmed = order.personas.some(
    ({ id, audience }) => id.toLowerCase() === idea.personaId && audience === idea.audience,
  );
  return createContentItem(
    {
      ...ITEM_SHAPE,
      audience: idea.audience,
      title: idea.title,
      hook: idea.hook,
      hookType: idea.hookType,
      goal: idea.goal,
      // A persona retired since the research is not named on new work (ADR 0035).
      personaId: confirmed ? idea.personaId : null,
      mediaNotes: `กลุ่มลูกค้า: ${idea.group}\n\n${idea.brief}`,
    },
    {
      id: order.id,
      tenantId: idea.tenantId,
      brandId: idea.brandId,
      createdBy: order.by,
      now: order.now,
      // Ordered means someone is making it now: a draft, which the worker can hand in for review.
      status: 'draft',
    },
  );
}
