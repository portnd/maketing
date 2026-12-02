import { firstNonZero } from './compare.js';
import { leadsBetween, sessionsBetween, type ItemPerformance } from './attribution.js';
import { addDays } from './time.js';

/**
 * The A/B winner rule (ADR 0040 §4). Variants of one group are compared only over the same days:
 * from the day the last variant was published, for 28 days (or until yesterday). The leader by
 * lead rate (leads per session) wins when
 * - every variant had at least 100 sessions and the group at least 10 leads in that window,
 * - its rate is at least 20% above the runner-up's, and
 * - a two-proportion z-test against the runner-up gives z ≥ 1.96 (about 95% confidence).
 * Otherwise the test is `insufficient` (not enough data yet) or `inconclusive` (no clear winner).
 */
export const AB_RULE = {
  windowDays: 28,
  minSessionsPerVariant: 100,
  minLeadsTotal: 10,
  minRelativeLift: 0.2,
  minZ: 1.96,
} as const;

export interface VariantResult {
  readonly label: string;
  readonly itemId: string;
  readonly sessions: number;
  readonly leads: number;
  /** Leads per session in the window. */
  readonly rate: number;
}

export interface AbTestOutcome {
  readonly variantGroup: string;
  readonly window: { readonly from: string; readonly to: string } | null;
  readonly variants: readonly VariantResult[];
  readonly status: 'winner' | 'inconclusive' | 'insufficient';
  readonly winner: string | null;
  readonly reason:
    | 'single_variant'
    | 'window_not_started'
    | 'too_few_sessions'
    | 'too_few_leads'
    | 'lift_too_small'
    | 'not_significant'
    | 'clear_winner';
}

/** z of the difference between two proportions (pooled); 0 when it cannot be computed. */
export function twoProportionZ(
  a: { readonly successes: number; readonly trials: number },
  b: { readonly successes: number; readonly trials: number },
): number {
  if (a.trials === 0 || b.trials === 0) return 0;
  const pooled = (a.successes + b.successes) / (a.trials + b.trials);
  const variance = pooled * (1 - pooled) * (1 / a.trials + 1 / b.trials);
  if (variance <= 0) return 0;
  return (a.successes / a.trials - b.successes / b.trials) / Math.sqrt(variance);
}

/**
 * Judges one variant group. When a label appears on several items, the most recently published
 * one stands for it. `today` is the Bangkok date; today's partial day is never counted.
 */
export function judgeVariantGroup(
  variantGroup: string,
  items: readonly ItemPerformance[],
  today: string,
): AbTestOutcome {
  const byLabel = new Map<string, ItemPerformance>();
  for (const item of items) {
    if (item.variantGroup !== variantGroup || item.variantLabel === null) continue;
    const current = byLabel.get(item.variantLabel);
    if (current === undefined || item.publishedAt > current.publishedAt) {
      byLabel.set(item.variantLabel, item);
    }
  }
  const members = [...byLabel.entries()].sort(([a], [b]) => a.localeCompare(b));
  const empty = (reason: AbTestOutcome['reason']): AbTestOutcome => ({
    variantGroup,
    window: null,
    variants: members.map(([label, item]) => ({
      label,
      itemId: item.id,
      sessions: 0,
      leads: 0,
      rate: 0,
    })),
    status: 'insufficient',
    winner: null,
    reason,
  });
  if (members.length < 2) return empty('single_variant');
  const from = members.reduce(
    (latest, [, item]) => (item.publishedOn > latest ? item.publishedOn : latest),
    '',
  );
  const lastFull = addDays(today, -1);
  const end = addDays(from, AB_RULE.windowDays - 1);
  const to = end < lastFull ? end : lastFull;
  if (to < from) return empty('window_not_started');

  const variants = members.map(([label, item]) => {
    const sessions = sessionsBetween(item, from, to);
    const leads = leadsBetween(item, from, to);
    return { label, itemId: item.id, sessions, leads, rate: sessions === 0 ? 0 : leads / sessions };
  });
  const base = { variantGroup, window: { from, to }, variants };
  const totalLeads = variants.reduce((total, variant) => total + variant.leads, 0);
  if (variants.some((variant) => variant.sessions < AB_RULE.minSessionsPerVariant)) {
    return { ...base, status: 'insufficient', winner: null, reason: 'too_few_sessions' };
  }
  if (totalLeads < AB_RULE.minLeadsTotal) {
    return { ...base, status: 'insufficient', winner: null, reason: 'too_few_leads' };
  }
  const ranked = [...variants].sort((a, b) =>
    firstNonZero(b.rate - a.rate, a.label.localeCompare(b.label)),
  );
  const [leader, runnerUp] = ranked;
  /* v8 ignore next 3 -- two members at least, checked above */
  if (leader === undefined || runnerUp === undefined) {
    return { ...base, status: 'insufficient', winner: null, reason: 'single_variant' };
  }
  if (
    leader.rate < runnerUp.rate * (1 + AB_RULE.minRelativeLift) ||
    leader.rate === runnerUp.rate
  ) {
    return { ...base, status: 'inconclusive', winner: null, reason: 'lift_too_small' };
  }
  const z = twoProportionZ(
    { successes: Math.min(leader.leads, leader.sessions), trials: leader.sessions },
    { successes: Math.min(runnerUp.leads, runnerUp.sessions), trials: runnerUp.sessions },
  );
  if (z < AB_RULE.minZ) {
    return { ...base, status: 'inconclusive', winner: null, reason: 'not_significant' };
  }
  return { ...base, status: 'winner', winner: leader.label, reason: 'clear_winner' };
}
