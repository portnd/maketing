import { AppError, err, ok, type Result } from '@agency-os/kernel';
import {
  canReach,
  jaccard,
  normalizeQuestion,
  questionFeatures,
  SIMILARITY_THRESHOLD,
} from './similarity.js';

/**
 * The weekly grouping of unanswered questions (ACTION_PLAN §8.12 first cycle). Pure functions.
 *
 * Questions with the same normalised form are one question; distinct forms join when their
 * similarity reaches {@link SIMILARITY_THRESHOLD}, and groups are the connected components of
 * that relation (single linkage). Components depend only on the set of questions, never on the
 * order they arrive in, so the result is deterministic and every question lands in exactly one
 * group.
 */

/** Questions grouped in one week at most; beyond it the week is reported as truncated. */
export const MAX_GROUPED_QUESTIONS = 500;
/** Example wordings shown per group. */
export const GROUP_EXAMPLES = 3;

const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MIN_YEAR = 2000;
const MAX_YEAR = 2100;

export interface GroupableQuestion<T extends string = string> {
  readonly id: string;
  readonly text: string;
  readonly occurredAt: Date;
  readonly topicId: T | null;
}

export interface QuestionGroup<T extends string = string> {
  /** The group's smallest question id: stable for the same questions, whatever their order. */
  readonly key: string;
  /** The wording asked most often (ties: the shortest form, then the earliest question). */
  readonly label: string;
  readonly normalized: string;
  readonly count: number;
  /** Earliest asked first. */
  readonly questionIds: readonly string[];
  readonly examples: readonly string[];
  /** Topics some of the group's questions are already assigned to, sorted. */
  readonly topicIds: readonly T[];
  readonly unassigned: number;
  readonly firstAskedAt: Date;
  readonly lastAskedAt: Date;
}

export interface BangkokWeek {
  /** Monday and Sunday of the week, YYYY-MM-DD, both included. */
  readonly start: string;
  readonly end: string;
  /** The same week as instants: [from, to). */
  readonly from: Date;
  readonly to: Date;
}

/** The Bangkok calendar date of an instant, YYYY-MM-DD (UTC+7 all year, no daylight saving). */
export function bangkokDate(instant: Date): string {
  return new Date(instant.getTime() + BANGKOK_OFFSET_MS).toISOString().slice(0, 10);
}

/** The Monday-to-Sunday week, in Bangkok time, that contains `date` (YYYY-MM-DD). */
export function bangkokWeek(date: string): Result<BangkokWeek, AppError> {
  const invalid = err(
    new AppError('VALIDATION_FAILED', 'Invalid week date', { details: { field: 'week' } }),
  );
  const match = ISO_DATE.exec(date);
  if (match === null) return invalid;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const utc = new Date(Date.UTC(year, month - 1, day));
  if (
    year < MIN_YEAR ||
    year > MAX_YEAR ||
    utc.getUTCMonth() !== month - 1 ||
    utc.getUTCDate() !== day
  ) {
    return invalid;
  }
  const mondayOffset = (utc.getUTCDay() + 6) % 7;
  const from = new Date(Date.UTC(year, month - 1, day - mondayOffset) - BANGKOK_OFFSET_MS);
  const to = new Date(from.getTime() + 7 * DAY_MS);
  return ok({
    start: bangkokDate(from),
    end: bangkokDate(new Date(to.getTime() - DAY_MS)),
    from,
    to,
  });
}

/** Earliest asked first; the id breaks ties, so the order is total. */
/** Code-unit order, the same in every locale. */
const compareText = (a: string, b: string) => Number(a > b) - Number(a < b);

/** The first comparison that tells two items apart (a sort over several keys). */
const byKeys = (...comparisons: readonly number[]) =>
  comparisons.reduce((decided, next) => (decided !== 0 ? decided : next), 0);

function byAsked(a: GroupableQuestion, b: GroupableQuestion): number {
  return byKeys(a.occurredAt.getTime() - b.occurredAt.getTime(), compareText(a.id, b.id));
}

/** Union-find over indices with path halving; the smaller root wins, so roots are canonical. */
function createForest(size: number) {
  const parent = Array.from({ length: size }, (_, index) => index);
  /* v8 ignore next -- every index below `size` is set; the fallback only satisfies the type. */
  const up = (node: number): number => parent[node] ?? node;
  const find = (start: number): number => {
    let node = start;
    while (up(node) !== node) {
      parent[node] = up(up(node));
      node = up(node);
    }
    return node;
  };
  const union = (a: number, b: number) => {
    const [rootA, rootB] = [find(a), find(b)];
    if (rootA !== rootB) parent[Math.max(rootA, rootB)] = Math.min(rootA, rootB);
  };
  return { find, union };
}

/** The first element of a list the algorithm guarantees is not empty (a group has members). */
function first<T>(list: readonly T[]): T {
  const [head] = list;
  /* v8 ignore next -- groups are built from their members, so none is empty. */
  if (head === undefined) throw new Error('A question group cannot be empty');
  return head;
}

/** The most frequent normalised form; ties go to the shortest form, then the smallest. */
function dominantForm(members: readonly { readonly normalized: string }[]): string {
  const counts = new Map<string, number>();
  for (const member of members) {
    counts.set(member.normalized, (counts.get(member.normalized) ?? 0) + 1);
  }
  const ranked = [...counts.entries()].sort(([formA, countA], [formB, countB]) =>
    byKeys(countB - countA, formA.length - formB.length, compareText(formA, formB)),
  );
  return first(ranked)[0];
}

type Normalized<T extends string> = GroupableQuestion<T> & { readonly normalized: string };

function toGroup<T extends string>(members: readonly Normalized<T>[]): QuestionGroup<T> {
  const asked = [...members].sort(byAsked);
  const form = dominantForm(asked);
  const labelled = first(asked.filter((member) => member.normalized === form));
  const examples: string[] = [];
  for (const member of asked) {
    if (examples.length === GROUP_EXAMPLES) break;
    if (!examples.includes(member.text)) examples.push(member.text);
  }
  const topics = new Set(
    asked.flatMap((member) => (member.topicId === null ? [] : [member.topicId])),
  );
  return {
    key: first(asked.map((member) => member.id).sort(compareText)),
    label: labelled.text,
    normalized: form,
    count: asked.length,
    questionIds: asked.map((member) => member.id),
    examples,
    topicIds: [...topics].sort(compareText),
    unassigned: asked.filter((member) => member.topicId === null).length,
    firstAskedAt: first(asked).occurredAt,
    lastAskedAt: first([...asked].reverse()).occurredAt,
  };
}

/**
 * Groups near-identical questions. Largest group first; equal sizes go to the most recently
 * asked, then the smallest key. The result is the same for any order of the same questions.
 */
export function groupQuestions<T extends string>(
  questions: readonly GroupableQuestion<T>[],
): QuestionGroup<T>[] {
  // Questions with the same normalised form are compared once, as one entry, in sorted order.
  const byForm = new Map<string, Normalized<T>[]>();
  for (const question of questions) {
    const normalized = normalizeQuestion(question.text);
    const members = byForm.get(normalized);
    if (members === undefined) byForm.set(normalized, [{ ...question, normalized }]);
    else members.push({ ...question, normalized });
  }
  const entries = [...byForm.entries()].sort(([a], [b]) => compareText(a, b));
  const features = entries.map(([form]) => questionFeatures(form));
  const forest = createForest(entries.length);
  features.forEach((a, i) => {
    features.forEach((b, j) => {
      if (j > i && canReach(a, b, SIMILARITY_THRESHOLD) && jaccard(a, b) >= SIMILARITY_THRESHOLD) {
        forest.union(i, j);
      }
    });
  });
  const components = new Map<number, Normalized<T>[]>();
  entries.forEach(([, members], index) => {
    const root = forest.find(index);
    const component = components.get(root);
    if (component === undefined) components.set(root, [...members]);
    else component.push(...members);
  });
  return [...components.values()]
    .map(toGroup)
    .sort((a, b) =>
      byKeys(
        b.count - a.count,
        b.lastAskedAt.getTime() - a.lastAskedAt.getTime(),
        compareText(a.key, b.key),
      ),
    );
}
