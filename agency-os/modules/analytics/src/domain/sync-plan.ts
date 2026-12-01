import {
  addDays,
  dateInZone,
  maxDate,
  minDate,
  subtractMonths,
  type LocalDate,
} from './local-date.js';

/** How a provider's daily data behaves, which decides what a sync fetches (ADR 0028 §2). */
export interface SyncPolicy {
  /** The zone the provider's days are in. */
  readonly timeZone: string;
  /** Days until a day's data is final: today minus this is the last day worth fetching. */
  readonly settleLagDays: number;
  /** Settled days fetched again on every run, because providers revise recent data. */
  readonly repullDays: number;
  /** The longest window one activity fetches. */
  readonly chunkDays: number;
  /** How far back the provider keeps data. */
  readonly historyMonths: number;
}

/** Google Search Console: Pacific days, about 3 days late, 16 months of history. */
export const SEARCH_CONSOLE_POLICY: SyncPolicy = {
  timeZone: 'America/Los_Angeles',
  settleLagDays: 3,
  repullDays: 4,
  chunkDays: 7,
  historyMonths: 16,
};

/**
 * Google Analytics 4: days in the property's own time zone, which is not known before the first
 * report, so planning uses UTC. A 2-day settle lag and a 4-day re-pull cover any zone offset and
 * GA4's processing delay. 14 months matches GA4's longest data-retention setting.
 */
export const GA4_POLICY: SyncPolicy = {
  timeZone: 'UTC',
  settleLagDays: 2,
  repullDays: 4,
  chunkDays: 7,
  historyMonths: 14,
};

export interface DateWindow {
  readonly start: LocalDate;
  readonly end: LocalDate;
}

/** The last day whose data is final at `now`. */
export function settledThrough(policy: SyncPolicy, now: Date): LocalDate {
  return addDays(dateInZone(now, policy.timeZone), -policy.settleLagDays);
}

/** Where a new connection's backfill starts: the oldest day the provider still has. */
export function defaultHistoryStart(policy: SyncPolicy, now: Date): LocalDate {
  return addDays(subtractMonths(settledThrough(policy, now), policy.historyMonths), 1);
}

export interface PlanInput {
  readonly policy: SyncPolicy;
  readonly now: Date;
  readonly historyStart: LocalDate;
  /** The last day fully synced, or null before the first sync (a full backfill). */
  readonly syncedThrough: LocalDate | null;
  /** Windows per run; the rest is picked up by the next run, oldest first. */
  readonly maxWindows: number;
}

/**
 * The date windows a sync run fetches, oldest first: everything after `syncedThrough` up to the
 * settled day, plus the last `repullDays` again, never before the history start, in chunks of at
 * most `chunkDays`. Pure, so the scheduling rules are unit- and property-tested.
 */
export function planWindows(input: PlanInput): readonly DateWindow[] {
  const end = settledThrough(input.policy, input.now);
  const start =
    input.syncedThrough === null
      ? input.historyStart
      : maxDate(input.historyStart, addDays(input.syncedThrough, 1 - input.policy.repullDays));
  const windows: DateWindow[] = [];
  let cursor = start;
  while (cursor <= end && windows.length < input.maxWindows) {
    const windowEnd = minDate(addDays(cursor, input.policy.chunkDays - 1), end);
    windows.push({ start: cursor, end: windowEnd });
    cursor = addDays(windowEnd, 1);
  }
  return windows;
}
