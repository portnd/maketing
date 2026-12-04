import { BASELINE_WINDOWS, baselineRange, baselineWindow, type Baseline } from '../domain/brief.js';
import { addDays, bangkokDate } from '../domain/common.js';
import type { WebDependencies } from './context.js';
import type { BrandRef } from './ports.js';

/** Search Console queries a baseline window reads at most for its page-one count. */
export const BASELINE_QUERIES = 5_000;

/**
 * The deterministic 28/90-day analytics snapshot (D14) taken when a launch brief or a research
 * scope is saved: windows ending yesterday in Bangkok, read outside any transaction.
 */
export async function captureBaseline(deps: WebDependencies, ref: BrandRef): Promise<Baseline> {
  const now = deps.clock.now();
  const through = addDays(bangkokDate(now), -1);
  const windows = [];
  for (const days of BASELINE_WINDOWS) {
    const range = baselineRange(days, through);
    const totals = await deps.analytics.windowTotals(ref, range);
    const positions = await deps.analytics.queryRankings(ref, range, { limit: BASELINE_QUERIES });
    windows.push(baselineWindow(days, through, { ...totals, queryPositions: positions }));
  }
  return {
    capturedAt: now.toISOString(),
    through,
    searchConsoleSyncedThrough: await deps.analytics.searchConsoleSyncedThrough(ref),
    windows,
  };
}
