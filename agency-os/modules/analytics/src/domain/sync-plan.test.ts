import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { addDays, daysBetween, type LocalDate } from './local-date.js';
import {
  defaultHistoryStart,
  planWindows,
  SEARCH_CONSOLE_POLICY,
  settledThrough,
  type SyncPolicy,
} from './sync-plan.js';

const d = (value: string) => value as LocalDate;
// 2026-12-10 20:00 in California.
const NOW = new Date('2026-12-11T04:00:00Z');
const policy = SEARCH_CONSOLE_POLICY;

describe('settledThrough', () => {
  it('is today in the provider zone minus the settle lag', () => {
    expect(settledThrough(policy, NOW)).toBe('2026-12-07');
  });
});

describe('defaultHistoryStart', () => {
  it('reaches back the provider history (16 months for Search Console)', () => {
    expect(defaultHistoryStart(policy, NOW)).toBe('2025-08-08');
  });
});

describe('planWindows', () => {
  it('backfills a new connection from its history start, oldest first, in 7-day chunks', () => {
    const windows = planWindows({
      policy,
      now: NOW,
      historyStart: d('2026-11-15'),
      syncedThrough: null,
      maxWindows: 10,
    });
    expect(windows).toEqual([
      { start: '2026-11-15', end: '2026-11-21' },
      { start: '2026-11-22', end: '2026-11-28' },
      { start: '2026-11-29', end: '2026-12-05' },
      { start: '2026-12-06', end: '2026-12-07' },
    ]);
  });

  it('stops after maxWindows; the next run continues', () => {
    const windows = planWindows({
      policy,
      now: NOW,
      historyStart: d('2026-11-15'),
      syncedThrough: null,
      maxWindows: 2,
    });
    expect(windows.at(-1)).toEqual({ start: '2026-11-22', end: '2026-11-28' });
  });

  it('re-pulls the last days on every incremental run', () => {
    const windows = planWindows({
      policy,
      now: NOW,
      historyStart: d('2025-08-08'),
      syncedThrough: d('2026-12-06'),
      maxWindows: 10,
    });
    // Synced through Dec 6: re-pull Dec 3–6 and fetch the new Dec 7.
    expect(windows).toEqual([{ start: '2026-12-03', end: '2026-12-07' }]);
  });

  it('still re-pulls when nothing new has settled', () => {
    const windows = planWindows({
      policy,
      now: NOW,
      historyStart: d('2025-08-08'),
      syncedThrough: d('2026-12-07'),
      maxWindows: 10,
    });
    expect(windows).toEqual([{ start: '2026-12-04', end: '2026-12-07' }]);
  });

  it('never re-pulls before the history start', () => {
    const windows = planWindows({
      policy,
      now: NOW,
      historyStart: d('2026-12-06'),
      syncedThrough: d('2026-12-06'),
      maxWindows: 10,
    });
    expect(windows).toEqual([{ start: '2026-12-06', end: '2026-12-07' }]);
  });

  it('plans nothing when the history starts after the settled day', () => {
    expect(
      planWindows({
        policy,
        now: NOW,
        historyStart: d('2026-12-09'),
        syncedThrough: null,
        maxWindows: 10,
      }),
    ).toEqual([]);
  });

  const policyArb: fc.Arbitrary<SyncPolicy> = fc.record({
    timeZone: fc.constantFrom('America/Los_Angeles', 'Asia/Bangkok', 'UTC'),
    settleLagDays: fc.integer({ min: 0, max: 5 }),
    repullDays: fc.integer({ min: 0, max: 30 }),
    chunkDays: fc.integer({ min: 1, max: 31 }),
    historyMonths: fc.integer({ min: 1, max: 37 }),
  });

  it('always yields ordered, contiguous, bounded windows inside the history and settled range', () => {
    fc.assert(
      fc.property(
        policyArb,
        fc.date({
          min: new Date('2024-01-01T00:00:00Z'),
          max: new Date('2030-01-01T00:00:00Z'),
          noInvalidDate: true,
        }),
        fc.integer({ min: 0, max: 900 }),
        fc.option(fc.integer({ min: -10, max: 900 }), { nil: null }),
        fc.integer({ min: 1, max: 60 }),
        (p, now, historyAgo, syncedAgo, maxWindows) => {
          const settled = settledThrough(p, now);
          const historyStart = addDays(settled, -historyAgo);
          const syncedThrough = syncedAgo === null ? null : addDays(settled, -syncedAgo);
          const windows = planWindows({ policy: p, now, historyStart, syncedThrough, maxWindows });
          expect(windows.length).toBeLessThanOrEqual(maxWindows);
          for (const window of windows) {
            expect(window.start <= window.end).toBe(true);
            expect(daysBetween(window.start, window.end) + 1).toBeLessThanOrEqual(p.chunkDays);
            expect(window.start >= historyStart).toBe(true);
            expect(window.end <= settled).toBe(true);
          }
          // Contiguous: each window starts the day after the previous one ends.
          expect(windows.slice(1).map((window) => window.start)).toEqual(
            windows.slice(0, -1).map((window) => addDays(window.end, 1)),
          );
          // Unless the run was cut short, it reaches the settled day.
          const last = windows.at(-1);
          const reachesSettled =
            windows.length === maxWindows || last === undefined || last.end === settled;
          expect(reachesSettled).toBe(true);
        },
      ),
    );
  });
});
