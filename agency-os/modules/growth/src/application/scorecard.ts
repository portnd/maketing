import { firstNonZero } from '../domain/compare.js';
import { AppError, err, ok, type Clock, type Result } from '@agency-os/kernel';
import { judgeVariantGroup, type AbTestOutcome } from '../domain/ab-test.js';
import { ATTRIBUTION_DAYS, type ItemPerformance, type Revenue } from '../domain/attribution.js';
import { recencyWeight } from '../domain/decay.js';
import {
  decayedQuality,
  MAX_SCORECARD_WEEKS,
  MIN_SCORECARD_WEEKS,
  detectFatigue,
  FATIGUE_RULE,
  RANK_DIMENSIONS,
  rankWhatWorks,
  weeklyTrend,
  type FatigueFlag,
  type QualitySignals,
  type RankedValue,
  type WeekRow,
} from '../domain/scorecard.js';
import { DEFAULT_SETTINGS } from '../domain/settings.js';
import { addDays, ageInDays, bangkokDate, weekStart } from '../domain/time.js';
import type { TrendSignal, TrendState } from '../domain/trend-signal.js';
import { loadPerformance } from './performance.js';
import type { BrandFacts, BrandRef, ContentFacts, GrowthUnitOfWork, OwnedData } from './ports.js';

export const TOP_ITEMS = 20;
export const TOP_PER_DIMENSION = 5;
/** Items still planned that the flags check at most. */
export const MAX_PLANNED_USES = 500;
/** Faded or declining trends listed under "stopped working", most recent change first. */
export const MAX_STOPPED_TRENDS = 20;

const FADING: readonly TrendState[] = ['declining', 'faded'];

export interface ScoredItem {
  readonly itemId: string;
  readonly title: string;
  readonly format: string;
  readonly channel: string;
  readonly hookType: string | null;
  readonly goal: string | null;
  readonly variantGroup: string | null;
  readonly variantLabel: string | null;
  readonly publishedOn: string;
  readonly sessions: number;
  readonly keyEvents: number;
  readonly metaLeads: number;
  readonly leads: number;
  readonly revenue: readonly Revenue[];
  /** Leads × recency weight: what this item says about what works now. */
  readonly score: number;
}

export interface TrendRef {
  readonly signalId: string;
  readonly topic: string;
  readonly state: TrendState;
  readonly since: Date;
  readonly lastObservedOn: string;
}

export interface FlaggedItem {
  readonly itemId: string;
  readonly title: string;
  readonly status: string;
  readonly trends: readonly TrendRef[];
}

export interface GrowthScorecard {
  readonly generatedAt: Date;
  readonly today: string;
  readonly halfLifeWeeks: number;
  readonly attributionDays: number;
  readonly weeks: readonly WeekRow[];
  readonly topItems: readonly ScoredItem[];
  /** Ranked by decayed leads per item, without fatigued values. */
  readonly workingNow: readonly RankedValue[];
  readonly stoppedWorking: {
    readonly fatigued: readonly FatigueFlag[];
    readonly fadingTrends: readonly TrendRef[];
  };
  readonly abTests: readonly AbTestOutcome[];
  /** Planned or recently published items that build on a declining or faded trend. */
  readonly itemsOnFadingTrends: readonly FlaggedItem[];
  /** Quality over the whole span, weighted by recency. */
  readonly quality: QualitySignals;
}

export interface ScorecardDependencies {
  readonly uow: GrowthUnitOfWork;
  readonly brands: BrandFacts;
  readonly content: ContentFacts;
  readonly owned: OwnedData;
  readonly clock: Clock;
}

const trendRef = (signal: TrendSignal): TrendRef => ({
  signalId: signal.id,
  topic: signal.topic,
  state: signal.state,
  since: signal.stateChangedAt,
  lastObservedOn: signal.lastObservedOn,
});

/** The Mondays of the last `weeks` weeks up to the current one, oldest first. */
export function scorecardWeeks(today: string, weeks: number): string[] {
  const current = weekStart(today);
  return Array.from({ length: weeks }, (_, index) => addDays(current, (index - weeks + 1) * 7));
}

export function createScorecard(deps: ScorecardDependencies) {
  return async function scorecard(
    ref: BrandRef,
    weeks: number,
  ): Promise<Result<GrowthScorecard, AppError>> {
    if (!Number.isInteger(weeks) || weeks < MIN_SCORECARD_WEEKS || weeks > MAX_SCORECARD_WEEKS) {
      return err(
        new AppError('VALIDATION_FAILED', 'Invalid scorecard span', {
          details: { field: 'weeks' },
        }),
      );
    }
    if (!(await deps.brands.brandExists(ref))) {
      return err(new AppError('NOT_FOUND', 'Brand not found'));
    }
    const now = deps.clock.now();
    const today = bangkokDate(now);
    const weekList = scorecardWeeks(today, weeks);
    const fatigueSpan =
      FATIGUE_RULE.maturityDays + FATIGUE_RULE.recentDays + FATIGUE_RULE.baselineDays;
    const lookback = Math.max(weeks * 7, fatigueSpan) + ATTRIBUTION_DAYS;
    const [settings, performance, planned, fadingSignals] = await Promise.all([
      deps.uow.run({ tenantId: ref.tenantId }, (tx) => tx.settings.find(ref.brandId)),
      loadPerformance(deps, ref, today, lookback),
      deps.content.itemsUsingTrends(ref, MAX_PLANNED_USES),
      deps.uow.run({ tenantId: ref.tenantId }, async (tx) => [
        ...(await tx.signals.list(ref.brandId, { state: 'declining', limit: MAX_STOPPED_TRENDS })),
        ...(await tx.signals.list(ref.brandId, { state: 'faded', limit: MAX_STOPPED_TRENDS })),
      ]),
    ]);
    const halfLifeWeeks = (settings ?? DEFAULT_SETTINGS).halfLifeWeeks;
    const items = performance.items;

    const recentFrom = addDays(today, -FATIGUE_RULE.recentDays);
    const referenced = new Set<string>([
      ...items.flatMap((item) => item.trendSignalIds),
      ...planned.flatMap((use) => use.trendSignalIds),
    ]);
    const signals =
      referenced.size === 0
        ? []
        : await deps.uow.run({ tenantId: ref.tenantId }, (tx) =>
            tx.signals.byIds(ref.brandId, [...referenced]),
          );
    const signalById = new Map<string, TrendSignal>(signals.map((signal) => [signal.id, signal]));
    const topicOf = (item: ItemPerformance) => {
      const first = item.trendSignalIds[0];
      return first === undefined ? null : (signalById.get(first)?.topicKey ?? null);
    };

    const fatigued = detectFatigue(items, today, topicOf);
    const fatiguedKeys = new Set(fatigued.map((flag) => `${flag.dimension}:${flag.value}`));
    const workingNow = RANK_DIMENSIONS.flatMap((dimension) =>
      rankWhatWorks(items, dimension, now, halfLifeWeeks)
        .filter((ranked) => ranked.leads > 0 && !fatiguedKeys.has(`${dimension}:${ranked.value}`))
        .slice(0, TOP_PER_DIMENSION),
    );

    const fadingOf = (ids: readonly string[]) =>
      ids.flatMap((id) => {
        const signal = signalById.get(id);
        return signal !== undefined && FADING.includes(signal.state) ? [trendRef(signal)] : [];
      });
    const flagged: FlaggedItem[] = [
      ...planned.map((use) => ({
        itemId: use.id,
        title: use.title,
        status: use.status,
        ids: use.trendSignalIds,
      })),
      ...items
        .filter((item) => item.publishedOn >= recentFrom)
        .map((item) => ({
          itemId: item.id,
          title: item.title,
          status: 'published',
          ids: item.trendSignalIds,
        })),
    ]
      .map(({ ids, ...rest }) => ({ ...rest, trends: fadingOf(ids) }))
      .filter((item) => item.trends.length > 0);

    const groups = [
      ...new Set(items.flatMap((item) => (item.variantGroup === null ? [] : [item.variantGroup]))),
    ].sort();
    const topItems = items
      .map((item) => ({
        itemId: item.id,
        title: item.title,
        format: item.format,
        channel: item.channel,
        hookType: item.hookType,
        goal: item.goal,
        variantGroup: item.variantGroup,
        variantLabel: item.variantLabel,
        publishedOn: item.publishedOn,
        sessions: item.sessions,
        keyEvents: item.keyEvents,
        metaLeads: item.metaLeads,
        leads: item.leads,
        revenue: item.revenue,
        score:
          Math.round(
            recencyWeight(ageInDays(item.publishedAt, now), halfLifeWeeks) * item.leads * 100,
          ) / 100,
        at: item.publishedAt.getTime(),
      }))
      .filter((item) => item.leads > 0 || item.sessions > 0)
      .sort((a, b) => firstNonZero(b.score - a.score, b.at - a.at))
      .slice(0, TOP_ITEMS)
      .map(({ at: _at, ...item }) => item);

    return ok({
      generatedAt: now,
      today,
      halfLifeWeeks,
      attributionDays: ATTRIBUTION_DAYS,
      weeks: weeklyTrend(items, performance.rounds, weekList),
      topItems,
      workingNow,
      stoppedWorking: {
        fatigued,
        fadingTrends: fadingSignals
          .map(trendRef)
          .sort((a, b) => b.since.getTime() - a.since.getTime())
          .slice(0, MAX_STOPPED_TRENDS),
      },
      abTests: groups.map((group) => judgeVariantGroup(group, items, today)),
      itemsOnFadingTrends: flagged,
      quality: decayedQuality(performance.rounds, now, halfLifeWeeks),
    });
  };
}
