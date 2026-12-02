import {
  AppError,
  err,
  expectOk,
  ok,
  type Clock,
  type IdGenerator,
  type Result,
  type TenantId,
} from '@agency-os/kernel';
import { momentum, nextState, TREND_STATE_RULE } from '../domain/lifecycle.js';
import { queryTrend, risingQueries, RISING_RULE } from '../domain/rising-queries.js';
import { addDays, bangkokDate, daysBetween } from '../domain/time.js';
import {
  matchRelations,
  validateSignalInput,
  type Actor,
  type BrandId,
  type SignalInput,
  type TrendSignal,
  type TrendSignalId,
  type TrendStatus,
} from '../domain/trend-signal.js';
import type {
  BrandFacts,
  BrandRef,
  GrowthTransaction,
  GrowthUnitOfWork,
  OwnedData,
  SignalListQuery,
  StoredObservation,
} from './ports.js';

export const MAX_TREND_PAGE = 200;
/** Candidate queries one brand's daily collection reads at most. */
export const MAX_QUERY_CANDIDATES = 500;
/** New rising queries recorded per brand and day at most (the strongest first). */
export const MAX_RISING_PER_DAY = 50;
/** Live signals one brand's daily lifecycle pass updates at most. */
export const MAX_LIVE_SIGNALS = 1_000;

const COLLECTOR: Actor = { type: 'system', id: 'growth-trend-scan' };

export interface TrendDependencies {
  readonly uow: GrowthUnitOfWork;
  readonly brands: BrandFacts;
  readonly owned: OwnedData;
  /** True when text holds personal identifiers (email, phone, ID or card number, LINE ID). */
  readonly containsPersonalData: (text: string) => boolean;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

export interface RecordedSignal {
  readonly signal: TrendSignal;
  /** False when the topic was already known: this was a re-observation. */
  readonly created: boolean;
}

export interface TrendScanOutcome {
  readonly brands: number;
  readonly rising: number;
  readonly observed: number;
  readonly stateChanges: number;
}

const notFound = (what: string) => new AppError('NOT_FOUND', `${what} not found`);

function personalData(field: string): AppError {
  return new AppError(
    'VALIDATION_FAILED',
    'Invalid trend signal: it holds personal data (an email, phone, ID or card number or a LINE ID); record what the public page shows in aggregate, never about a person',
    { details: { field, reason: 'personal_data' } },
  );
}

/** The daily lifecycle step of one signal (momentum, state, history), in the caller's transaction. */
export async function refreshSignal(
  tx: GrowthTransaction,
  signal: TrendSignal,
  today: string,
  now: Date,
  isNew: boolean,
): Promise<{ readonly signal: TrendSignal; readonly changed: boolean }> {
  const observations = await tx.signals.observations(
    signal.id,
    addDays(today, -TREND_STATE_RULE.unobservedFadeDays),
  );
  const value = momentum(
    observations.map((observation) => ({
      observedOn: observation.observedOn,
      growthPct: observation.growthPct,
      isNew:
        signal.sourceType === 'search_console_rising' &&
        observation.baselineImpressions === 0 &&
        (observation.recentImpressions ?? 0) > 0,
    })),
    today,
  );
  const outcome = nextState({
    momentum: value,
    previousMomentum: isNew ? null : signal.momentum,
    previousState: isNew ? null : signal.state,
    previousPeak: isNew ? 0 : signal.peakMomentum,
    daysSinceObserved: daysBetween(signal.lastObservedOn, today),
  });
  const changed = isNew || outcome.state !== signal.state;
  if (changed) {
    await tx.signals.recordStateChange({
      signalId: signal.id,
      fromState: isNew ? null : signal.state,
      toState: outcome.state,
      momentum: value,
      changedAt: now,
    });
  }
  if (!changed && value === signal.momentum && outcome.peak === signal.peakMomentum) {
    return { signal, changed: false };
  }
  const updated = await tx.signals.update({
    ...signal,
    momentum: value,
    peakMomentum: outcome.peak,
    state: outcome.state,
    stateChangedAt: changed ? now : signal.stateChangedAt,
  });
  return { signal: updated, changed };
}

export interface TrendOperations {
  listTrends(
    ref: BrandRef,
    query: SignalListQuery,
  ): Promise<Result<readonly TrendSignal[], AppError>>;
  recordSignal(
    ref: BrandRef,
    input: SignalInput,
    actor: Actor,
  ): Promise<Result<RecordedSignal, AppError>>;
  setSignalStatus(
    ref: BrandRef,
    id: TrendSignalId,
    status: TrendStatus,
    actor: Actor,
  ): Promise<Result<TrendSignal, AppError>>;
  unknownSignals(ref: BrandRef, ids: readonly string[]): Promise<string[]>;
  signalsByIds(ref: BrandRef, ids: readonly string[]): Promise<TrendSignal[]>;
  scanTenant(tenantId: TenantId): Promise<TrendScanOutcome>;
}

export function createTrendOperations(deps: TrendDependencies): TrendOperations {
  const scope = (tenantId: TenantId) => ({ tenantId });

  /** Adds an observation to a signal (new or known) and refreshes it. */
  async function observeSignal(
    tx: GrowthTransaction,
    ref: BrandRef,
    draft: Omit<
      TrendSignal,
      | 'id'
      | 'tenantId'
      | 'brandId'
      | 'status'
      | 'state'
      | 'momentum'
      | 'peakMomentum'
      | 'stateChangedAt'
      | 'firstObservedOn'
      | 'lastObservedOn'
      | 'observationCount'
      | 'createdAt'
      | 'updatedAt'
    >,
    observation: StoredObservation,
    today: string,
    now: Date,
  ): Promise<RecordedSignal> {
    const existing = await tx.signals.findByTopic(
      ref.brandId,
      draft.sourceType,
      draft.topicKey,
      true,
    );
    if (existing === undefined) {
      const signal: TrendSignal = {
        ...draft,
        id: deps.ids.next<'TrendSignalId'>(),
        tenantId: ref.tenantId,
        brandId: ref.brandId,
        status: 'new',
        state: 'rising',
        momentum: 0,
        peakMomentum: 0,
        stateChangedAt: now,
        firstObservedOn: observation.observedOn,
        lastObservedOn: observation.observedOn,
        observationCount: 1,
        createdAt: now,
        updatedAt: now,
      };
      await tx.signals.insert(signal);
      await tx.signals.observe(signal, observation);
      const refreshed = await refreshSignal(tx, signal, today, now, true);
      return { signal: refreshed.signal, created: true };
    }
    const sameDay = existing.lastObservedOn === observation.observedOn;
    const merged = await tx.signals.update({
      ...existing,
      summary: draft.summary,
      sourceUrl: draft.sourceUrl ?? existing.sourceUrl,
      relatedOffer: draft.relatedOffer ?? existing.relatedOffer,
      relatedAudience: draft.relatedAudience ?? existing.relatedAudience,
      lastObservedOn:
        observation.observedOn > existing.lastObservedOn
          ? observation.observedOn
          : existing.lastObservedOn,
      firstObservedOn:
        observation.observedOn < existing.firstObservedOn
          ? observation.observedOn
          : existing.firstObservedOn,
      observationCount: existing.observationCount + (sameDay ? 0 : 1),
    });
    await tx.signals.observe(merged, observation);
    const refreshed = await refreshSignal(tx, merged, today, now, false);
    return { signal: refreshed.signal, created: false };
  }

  return {
    async listTrends(
      ref: BrandRef,
      query: SignalListQuery,
    ): Promise<Result<readonly TrendSignal[], AppError>> {
      if (!Number.isInteger(query.limit) || query.limit < 1 || query.limit > MAX_TREND_PAGE) {
        return err(
          new AppError('VALIDATION_FAILED', 'Invalid page size', { details: { field: 'limit' } }),
        );
      }
      const [exists, signals] = await Promise.all([
        deps.brands.brandExists(ref),
        deps.uow.run(scope(ref.tenantId), (tx) => tx.signals.list(ref.brandId, query)),
      ]);
      return exists ? ok(signals) : err(notFound('Brand'));
    },

    /**
     * Records what the chat found on a public page (D13): a new signal, or a fresh observation of
     * a known topic from the same kind of source. Refused when the text holds personal data or
     * points at an offer or audience the approved profile does not have.
     */
    async recordSignal(
      ref: BrandRef,
      input: SignalInput,
      actor: Actor,
    ): Promise<Result<RecordedSignal, AppError>> {
      const now = deps.clock.now();
      const today = bangkokDate(now);
      const valid = validateSignalInput(input, today);
      if (!valid.ok) return valid;
      const fields = ['topic', 'summary', 'metricText', 'sourceUrl'] as const;
      const leaking = fields.find((field) => deps.containsPersonalData(valid.value[field]));
      if (leaking !== undefined) return err(personalData(leaking));
      if (!(await deps.brands.brandExists(ref))) return err(notFound('Brand'));
      const profile = await deps.brands.approvedProfile(ref);
      if (profile === null) {
        return err(
          new AppError('CONFLICT', 'The brand has no approved profile to relate trends to', {
            details: { reason: 'no_approved_profile' },
          }),
        );
      }
      const relations = matchRelations(valid.value, profile);
      if (!relations.ok) return relations;
      const signal = valid.value;
      return deps.uow.run(scope(ref.tenantId), async (tx) => {
        const recorded = await observeSignal(
          tx,
          ref,
          {
            sourceType: signal.sourceType,
            topic: signal.topic,
            topicKey: signal.topicKey,
            summary: signal.summary,
            sourceUrl: signal.sourceUrl,
            relatedOffer: relations.value.relatedOffer,
            relatedAudience: relations.value.relatedAudience,
            createdBy: actor,
          },
          {
            observedOn: signal.observedOn,
            metricText: signal.metricText,
            recentImpressions: null,
            baselineImpressions: null,
            growthPct: signal.growthPct,
            sourceUrl: signal.sourceUrl,
            recordedBy: actor,
          },
          today,
          now,
        );
        expectOk(
          await tx.effects.audit({
            occurredAt: now,
            actor,
            action: recorded.created
              ? 'growth.trend_signal_recorded'
              : 'growth.trend_signal_observed',
            target: { type: 'trend_signal', id: recorded.signal.id },
            metadata: {
              signalId: recorded.signal.id,
              brandId: ref.brandId,
              sourceType: signal.sourceType,
              state: recorded.signal.state,
              momentum: recorded.signal.momentum,
            },
          }),
        );
        return ok(recorded);
      });
    },

    /** Marks a signal used or dismissed (or new again). */
    async setSignalStatus(
      ref: BrandRef,
      id: TrendSignalId,
      status: TrendStatus,
      actor: Actor,
    ): Promise<Result<TrendSignal, AppError>> {
      return deps.uow.run(scope(ref.tenantId), async (tx) => {
        const signal = await tx.signals.find(ref.brandId, id);
        if (signal === undefined) return err(notFound('Trend signal'));
        if (signal.status === status) return ok(signal);
        const updated = await tx.signals.update({ ...signal, status });
        expectOk(
          await tx.effects.audit({
            occurredAt: deps.clock.now(),
            actor,
            action: 'growth.trend_signal_status_set',
            target: { type: 'trend_signal', id },
            metadata: { signalId: id, brandId: ref.brandId, from: signal.status, to: status },
          }),
        );
        return ok(updated);
      });
    },

    /** Which ids are not trend signals of the brand (the content brief's check). */
    unknownSignals: (ref: BrandRef, ids: readonly string[]) =>
      deps.uow.run(scope(ref.tenantId), async (tx) => {
        const known = new Set(await tx.signals.existing(ref.brandId, ids));
        return ids.filter((id) => !known.has(id));
      }),

    /** Signals by id, for the scorecard's flags. */
    signalsByIds: (ref: BrandRef, ids: readonly string[]) =>
      deps.uow.run(scope(ref.tenantId), (tx) => tx.signals.byIds(ref.brandId, ids)),

    /**
     * The daily job for one tenant (ADR 0040 §2): records rising Search Console queries per brand,
     * observes the queries already tracked, then moves every live signal through its lifecycle.
     * Idempotent: one observation per signal and data day.
     */
    async scanTenant(tenantId: TenantId): Promise<TrendScanOutcome> {
      const now = deps.clock.now();
      const today = bangkokDate(now);
      const searchBrands = await deps.owned.searchConsoleBrands(tenantId);
      let rising = 0;
      let observed = 0;
      const refreshedToday = new Set<string>();
      for (const { brandId, syncedThrough } of searchBrands) {
        const ref = { tenantId, brandId };
        const candidates = await deps.owned.searchQueryWindows(ref, {
          end: syncedThrough,
          minRecentImpressions: RISING_RULE.minRecentImpressions,
          limit: MAX_QUERY_CANDIDATES,
        });
        const found = risingQueries(candidates)
          .filter((trend) => !deps.containsPersonalData(trend.query))
          .slice(0, MAX_RISING_PER_DAY);
        const tracked = await deps.uow.run(scope(tenantId), async (tx) =>
          (await tx.signals.live(brandId, MAX_LIVE_SIGNALS)).filter(
            (signal) => signal.sourceType === 'search_console_rising',
          ),
        );
        const foundKeys = new Set(found.map((trend) => trend.topicKey));
        const followUp = tracked.filter((signal) => !foundKeys.has(signal.topicKey));
        const followWindows =
          followUp.length === 0
            ? []
            : await deps.owned.searchQueryWindows(ref, {
                end: syncedThrough,
                minRecentImpressions: 0,
                queries: followUp.map((signal) => signal.topicKey),
                limit: followUp.length,
              });
        const windowByKey = new Map(followWindows.map((window) => [window.query, window]));
        await deps.uow.run(scope(tenantId), async (tx) => {
          const observeTrend = (trend: ReturnType<typeof queryTrend>, summaryTopic: string) =>
            observeSignal(
              tx,
              ref,
              {
                sourceType: 'search_console_rising',
                topic: summaryTopic,
                topicKey: trend.topicKey,
                summary: `Search demand on Google for "${summaryTopic}" from the brand's own Search Console data.`,
                sourceUrl: null,
                relatedOffer: null,
                relatedAudience: null,
                createdBy: COLLECTOR,
              },
              {
                observedOn: syncedThrough,
                metricText: trend.metricText,
                recentImpressions: trend.recentImpressions,
                baselineImpressions: trend.baselineImpressions,
                // No impressions at all any more reads as a full drop, never as unknown.
                growthPct: trend.isNew ? null : (trend.growthPct ?? -100),
                sourceUrl: null,
                recordedBy: COLLECTOR,
              },
              today,
              now,
            );
          for (const trend of found) {
            refreshedToday.add((await observeTrend(trend, trend.query)).signal.id);
            rising += 1;
          }
          for (const signal of followUp) {
            const window = windowByKey.get(signal.topicKey) ?? {
              query: signal.topicKey,
              recentImpressions: 0,
              baselineImpressions: 0,
            };
            refreshedToday.add((await observeTrend(queryTrend(window), signal.topic)).signal.id);
            observed += 1;
          }
          if (found.length > 0) {
            expectOk(
              await tx.effects.audit({
                occurredAt: now,
                actor: COLLECTOR,
                action: 'growth.rising_queries_collected',
                target: { type: 'brand', id: brandId },
                metadata: { brandId, dataDay: syncedThrough, rising: found.length },
              }),
            );
          }
        });
      }
      // The lifecycle of every live signal of the tenant: chat signals decay without fresh sightings.
      const stateChanges = await deps.uow.run(scope(tenantId), async (tx) => {
        let changes = 0;
        for (const brandId of await tx.signals.brandsWithLiveSignals()) {
          for (const signal of await tx.signals.live(brandId, MAX_LIVE_SIGNALS)) {
            if (refreshedToday.has(signal.id)) continue;
            const refreshed = await refreshSignal(tx, signal, today, now, false);
            if (refreshed.changed) changes += 1;
          }
        }
        return changes;
      });
      return { brands: searchBrands.length, rising, observed, stateChanges };
    },
  };
}

export type { BrandId };
