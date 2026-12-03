import type { Embedder } from '@agency-os/agent-runtime';
import {
  CONTENT_AUDIENCES,
  CONTENT_CHANNELS,
  CONTENT_FORMATS,
  CONTENT_GOALS,
  FORMAT_CHANNELS,
  HOOK_TYPES,
  type ContentChannel,
} from '@agency-os/content';
import { AppError, err, ok, type Clock, type Result } from '@agency-os/kernel';
import type { ItemPerformance } from '../domain/attribution.js';
import {
  BANDIT_RULE,
  recommendFamily,
  type ArmPosterior,
  type SlotPick,
  type Trial,
} from '../domain/bandit.js';
import { recencyWeight } from '../domain/decay.js';
import {
  BRIEF_FACETS,
  EXAMPLE_RULE,
  isStale,
  rankExamples,
  staleMarks,
  type BriefFacets,
} from '../domain/examples.js';
import { seededRandom, seedFrom } from '../domain/random.js';
import { detectFatigue, type FatigueFlag } from '../domain/scorecard.js';
import { DEFAULT_SETTINGS } from '../domain/settings.js';
import { ageInDays, bangkokDate, weekStart } from '../domain/time.js';
import type { TrendSignal } from '../domain/trend-signal.js';
import { loadPerformance } from './performance.js';
import type { BrandFacts, BrandRef, ContentFacts, GrowthUnitOfWork, OwnedData } from './ports.js';

/**
 * Level 1 of the learning content creator (ADR 0041 §2, ADR 0043): the brand's winning examples
 * for a brief, and what to test next. Both read the same attributed, recency-weighted results as
 * the scorecard, and both only inform the chat: nothing here writes, plans or approves.
 */
export const EXAMPLE_SEARCH_PURPOSE = 'growth.example_search';

/** Hook types the bandit suggests: `other` says nothing a writer can act on. */
export const BANDIT_HOOK_TYPES = HOOK_TYPES.filter((type) => type !== 'other');

export type ExamplesStatus = 'ok' | 'not_enough_data' | 'embeddings_not_configured';

export interface ExampleBrief {
  readonly topic: string;
  readonly format?: string | undefined;
  readonly channel?: string | undefined;
  readonly audience?: string | undefined;
  readonly goal?: string | undefined;
  readonly limit?: number | undefined;
  /** Include items that teach what stopped working, flagged as comeback examples. */
  readonly includeComebacks?: boolean | undefined;
}

export interface WinningExample {
  readonly itemId: string;
  readonly title: string;
  readonly hook: string | null;
  readonly hookType: string | null;
  readonly format: string;
  readonly channel: string;
  readonly audience: string;
  readonly goal: string | null;
  readonly bodyExcerpt: string;
  readonly bodyTruncated: boolean;
  readonly publishedOn: string;
  readonly similarity: number;
  readonly leads: number;
  readonly sessions: number;
  readonly decayedLeads: number;
  readonly score: number;
  /** True when the item teaches what stopped working; only with `includeComebacks`. */
  readonly comeback: boolean;
  readonly fatigued: readonly { readonly dimension: string; readonly value: string }[];
  readonly fadedTrends: readonly { readonly signalId: string; readonly topic: string }[];
}

export interface WinningExamples {
  readonly status: ExamplesStatus;
  readonly rankedBy: 'similarity_and_leads' | 'similarity';
  readonly note: string;
  readonly generatedAt: Date;
  readonly halfLifeWeeks: number;
  readonly includeComebacks: boolean;
  readonly sample: {
    readonly publishedItems: number;
    readonly embeddedItems: number;
    readonly attributedItems: number;
    readonly minAttributedItems: number;
    readonly candidates: number;
    readonly excludedAsStale: number;
  };
  readonly examples: readonly WinningExample[];
}

export interface RecommendationQuery {
  readonly slots?: number | undefined;
  readonly channel?: string | undefined;
}

export interface FamilyView {
  readonly trials: number;
  readonly effectiveTrials: number;
  readonly arms: readonly ArmPosterior[];
}

export interface NextTests {
  readonly status: 'ok' | 'not_enough_data';
  readonly note: string;
  readonly generatedAt: Date;
  /** The Monday of the week the draws are seeded for. */
  readonly week: string;
  readonly halfLifeWeeks: number;
  readonly channel: ContentChannel | null;
  readonly rule: {
    readonly explorationShare: number;
    readonly lowDataTrials: number;
    readonly minTrials: number;
    readonly maturityDays: number;
  };
  readonly trials: number;
  readonly slots: readonly {
    readonly slot: number;
    readonly format: SlotPick;
    readonly hookType: SlotPick;
  }[];
  readonly families: { readonly format: FamilyView; readonly hookType: FamilyView };
}

export interface LearningDependencies {
  readonly uow: GrowthUnitOfWork;
  readonly brands: BrandFacts;
  readonly content: ContentFacts;
  readonly owned: OwnedData;
  /** Without it (or without a provider key) example search answers "embeddings not configured". */
  readonly embedder?: Embedder | undefined;
  readonly containsPersonalData: (text: string) => boolean;
  readonly clock: Clock;
}

export interface Learning {
  findWinningExamples(
    ref: BrandRef,
    brief: ExampleBrief,
  ): Promise<Result<WinningExamples, AppError>>;
  recommendNextTests(
    ref: BrandRef,
    query: RecommendationQuery,
  ): Promise<Result<NextTests, AppError>>;
}

const invalid = (field: string, message: string, reason?: string) =>
  new AppError('VALIDATION_FAILED', `Invalid request: ${message}`, {
    details: { field, ...(reason !== undefined && { reason }) },
  });

const FACET_VALUES: Readonly<Record<keyof BriefFacets, readonly string[]>> = {
  format: CONTENT_FORMATS,
  channel: CONTENT_CHANNELS,
  audience: CONTENT_AUDIENCES,
  goal: CONTENT_GOALS,
};

function validateBrief(brief: ExampleBrief) {
  const topic = brief.topic.replace(/\s+/g, ' ').trim();
  if (topic === '' || Array.from(topic).length > EXAMPLE_RULE.maxTopicChars) {
    return err(invalid('topic', `the topic is 1–${String(EXAMPLE_RULE.maxTopicChars)} characters`));
  }
  const limit = brief.limit ?? EXAMPLE_RULE.defaultResults;
  if (
    !Number.isInteger(limit) ||
    limit < EXAMPLE_RULE.minResults ||
    limit > EXAMPLE_RULE.maxResults
  ) {
    return err(
      invalid(
        'limit',
        `limit is ${String(EXAMPLE_RULE.minResults)}–${String(EXAMPLE_RULE.maxResults)}`,
      ),
    );
  }
  const facets: Partial<Record<keyof BriefFacets, string>> = {};
  for (const facet of BRIEF_FACETS) {
    const value = brief[facet];
    if (value === undefined) continue;
    if (!FACET_VALUES[facet].includes(value)) return err(invalid(facet, `unknown ${facet}`));
    facets[facet] = value;
  }
  return ok({ topic, limit, facets, includeComebacks: brief.includeComebacks === true });
}

/** The brand's recent results with freshness: attributed items, fatigue and trend states. */
async function loadContext(
  deps: LearningDependencies,
  ref: BrandRef,
  now: Date,
  extraSignalIds: readonly string[],
) {
  const today = bangkokDate(now);
  const [settings, performance] = await Promise.all([
    deps.uow.run({ tenantId: ref.tenantId }, (tx) => tx.settings.find(ref.brandId)),
    loadPerformance(deps, ref, today, EXAMPLE_RULE.lookbackDays),
  ]);
  const items = performance.items;
  const referenced = new Set([...items.flatMap((item) => item.trendSignalIds), ...extraSignalIds]);
  const signals =
    referenced.size === 0
      ? []
      : await deps.uow.run({ tenantId: ref.tenantId }, (tx) =>
          tx.signals.byIds(ref.brandId, [...referenced]),
        );
  const signalById = new Map<string, TrendSignal>(signals.map((signal) => [signal.id, signal]));
  const topicOf = (id: string) => signalById.get(id)?.topicKey ?? null;
  const fatigued: FatigueFlag[] = detectFatigue(items, today, (item) => {
    const first = item.trendSignalIds[0];
    return first === undefined ? null : topicOf(first);
  });
  return {
    today,
    halfLifeWeeks: (settings ?? DEFAULT_SETTINGS).halfLifeWeeks,
    items,
    fatigued,
    signalById,
    topicOf,
  };
}

/** Both families pick for every slot, so a missing pick is a bug. */
function pickAt(picks: readonly SlotPick[], index: number): SlotPick {
  const pick = picks[index];
  /* v8 ignore next -- recommendFamily returns exactly one pick per slot */
  if (pick === undefined) throw new Error('A bandit family returned too few picks');
  return pick;
}

const hasAttribution = (item: ItemPerformance) => item.sessions > 0 || item.leads > 0;

function examplesNote(
  status: ExamplesStatus,
  sample: WinningExamples['sample'],
  found: number,
): string {
  if (status === 'embeddings_not_configured') {
    return 'Embeddings are not configured on this server (no Voyage key), so examples cannot be retrieved. Write from the playbook and the scorecard instead.';
  }
  if (sample.embeddedItems === 0) {
    return `Not enough data yet: none of the brand's ${String(sample.publishedItems)} published items has been embedded yet, so there are no examples to learn from.`;
  }
  if (status === 'not_enough_data') {
    return `Not enough data yet: ${String(sample.attributedItems)} of the ${String(sample.minAttributedItems)} items with attributed results needed. These are the closest items in topic, not proven winners.`;
  }
  return `${String(found)} examples from ${String(sample.candidates)} items closest in topic, ranked with recency-weighted attributed leads (${String(sample.attributedItems)} items with results). Learn from them; never copy them.`;
}

export function createLearning(deps: LearningDependencies): Learning {
  return {
    async findWinningExamples(ref, brief) {
      const valid = validateBrief(brief);
      if (!valid.ok) return valid;
      const { topic, limit, facets, includeComebacks } = valid.value;
      if (deps.containsPersonalData(topic)) {
        return err(
          invalid(
            'topic',
            'it holds personal data (an email, phone, ID or card number or a LINE ID); describe the topic, never a person',
            'personal_data',
          ),
        );
      }
      if (!(await deps.brands.brandExists(ref))) {
        return err(new AppError('NOT_FOUND', 'Brand not found'));
      }
      const now = deps.clock.now();
      const coverage = await deps.content.embeddingCoverage(ref);

      const embedded = deps.embedder
        ? await deps.embedder.embed({
            tenantId: ref.tenantId,
            purpose: EXAMPLE_SEARCH_PURPOSE,
            inputType: 'query',
            texts: [topic],
          })
        : err(new AppError('CONFIG_INVALID', 'No embedder is configured'));
      const notConfigured = !embedded.ok && embedded.error.code === 'CONFIG_INVALID';
      if (!embedded.ok && !notConfigured) return embedded;
      const vector = embedded.ok ? embedded.value.vectors[0] : undefined;
      if (embedded.ok && vector === undefined) {
        return err(new AppError('INTERNAL', 'Embedder returned no vector for the query'));
      }

      const hits =
        vector === undefined
          ? []
          : await deps.content.similarPublished(ref, vector, EXAMPLE_RULE.candidates);
      const context = await loadContext(
        deps,
        ref,
        now,
        hits.flatMap((hit) => hit.trendSignalIds),
      );
      const performance = new Map(context.items.map((item) => [item.id, item]));
      const fadedSignalIds = new Set(
        [...context.signalById.values()]
          .filter((signal) => signal.state === 'faded')
          .map((signal) => signal.id),
      );
      const attributedItems = context.items.filter(hasAttribution).length;
      const useLeads = attributedItems >= EXAMPLE_RULE.minAttributedItems;

      const candidates = hits.map((hit) => {
        const result = performance.get(hit.id);
        const marks = staleMarks(hit, {
          fatigued: context.fatigued,
          fadedSignalIds,
          topicOf: context.topicOf,
        });
        return {
          ...hit,
          leads: result?.leads ?? 0,
          sessions: result?.sessions ?? 0,
          marks,
          stale: isStale(marks),
        };
      });
      const kept = includeComebacks ? candidates : candidates.filter((item) => !item.stale);
      const ranked = rankExamples(kept, {
        facets,
        now,
        halfLifeWeeks: context.halfLifeWeeks,
        useLeads,
      }).slice(0, limit);

      const sample = {
        publishedItems: coverage.published,
        embeddedItems: coverage.embedded,
        attributedItems,
        minAttributedItems: EXAMPLE_RULE.minAttributedItems,
        candidates: hits.length,
        excludedAsStale: candidates.length - kept.length,
      };
      let status: ExamplesStatus = 'ok';
      if (notConfigured) status = 'embeddings_not_configured';
      else if (!useLeads || ranked.length === 0) status = 'not_enough_data';
      return ok({
        status,
        rankedBy: useLeads ? 'similarity_and_leads' : 'similarity',
        note: examplesNote(status, sample, ranked.length),
        generatedAt: now,
        halfLifeWeeks: context.halfLifeWeeks,
        includeComebacks,
        sample,
        examples: ranked.map((item) => ({
          itemId: item.id,
          title: item.title,
          hook: item.hook,
          hookType: item.hookType,
          format: item.format,
          channel: item.channel,
          audience: item.audience,
          goal: item.goal,
          bodyExcerpt: item.bodyExcerpt,
          bodyTruncated: item.bodyTruncated,
          publishedOn: bangkokDate(item.publishedAt),
          similarity: Math.round(item.similarity * 10_000) / 10_000,
          leads: item.leads,
          sessions: item.sessions,
          decayedLeads: item.decayedLeads,
          score: item.score,
          comeback: item.stale,
          fatigued: item.marks.fatigued,
          fadedTrends: item.marks.fadedTrendIds.map((id) => ({
            signalId: id,
            topic: context.signalById.get(id)?.topic ?? '',
          })),
        })),
      });
    },

    async recommendNextTests(ref, query) {
      const slots = query.slots ?? BANDIT_RULE.defaultSlots;
      if (
        !Number.isInteger(slots) ||
        slots < BANDIT_RULE.minSlots ||
        slots > BANDIT_RULE.maxSlots
      ) {
        return err(
          invalid(
            'slots',
            `slots is ${String(BANDIT_RULE.minSlots)}–${String(BANDIT_RULE.maxSlots)}`,
          ),
        );
      }
      const channel = query.channel ?? null;
      if (channel !== null && !(CONTENT_CHANNELS as readonly string[]).includes(channel)) {
        return err(invalid('channel', 'unknown channel'));
      }
      const onChannel = channel as ContentChannel | null;
      if (!(await deps.brands.brandExists(ref))) {
        return err(new AppError('NOT_FOUND', 'Brand not found'));
      }
      const now = deps.clock.now();
      const context = await loadContext(deps, ref, now, []);

      const matured = context.items.filter(
        (item) =>
          (onChannel === null || item.channel === onChannel) &&
          (ageInDays(item.publishedAt, now) >= BANDIT_RULE.maturityDays || item.leads > 0),
      );
      const trialOf = (item: ItemPerformance, arm: string): Trial => ({
        arm,
        weight: recencyWeight(ageInDays(item.publishedAt, now), context.halfLifeWeeks),
        won: item.leads > 0,
      });
      const formats =
        onChannel === null
          ? CONTENT_FORMATS
          : CONTENT_FORMATS.filter((format) => FORMAT_CHANNELS[format].includes(onChannel));
      const fatiguedIn = (dimension: 'format' | 'hookType') =>
        new Set(
          context.fatigued.filter((flag) => flag.dimension === dimension).map((flag) => flag.value),
        );
      const week = weekStart(context.today);
      const random = seededRandom(
        seedFrom(`${ref.tenantId}:${ref.brandId}:${week}:${channel ?? '*'}:${String(slots)}`),
      );
      const format = recommendFamily({
        family: 'format',
        arms: formats,
        trials: matured.map((item) => trialOf(item, item.format)),
        fatigued: fatiguedIn('format'),
        slots,
        random,
      });
      const hookType = recommendFamily({
        family: 'hookType',
        arms: BANDIT_HOOK_TYPES,
        trials: matured.flatMap((item) =>
          item.hookType === null ? [] : [trialOf(item, item.hookType)],
        ),
        fatigued: fatiguedIn('hookType'),
        slots,
        random,
      });

      const trials = matured.length;
      const status = trials < BANDIT_RULE.minTrials ? 'not_enough_data' : 'ok';
      const explored = format.picks.filter((pick) => pick.mode === 'explore').length;
      return ok({
        status,
        note:
          status === 'not_enough_data'
            ? `Not enough data yet: ${String(trials)} of the ${String(BANDIT_RULE.minTrials)} matured published items needed, so most picks are exploration. Treat them as experiments, not proven winners.`
            : `Suggestions for ${String(slots)} slots from ${String(trials)} published items, recent results weighted more; ${String(explored)} slot(s) explore arms with little data. A suggestion only: the plan is yours and a person approves.`,
        generatedAt: now,
        week,
        halfLifeWeeks: context.halfLifeWeeks,
        channel: onChannel,
        rule: {
          explorationShare: BANDIT_RULE.explorationShare,
          lowDataTrials: BANDIT_RULE.lowDataTrials,
          minTrials: BANDIT_RULE.minTrials,
          maturityDays: BANDIT_RULE.maturityDays,
        },
        trials,
        slots: format.picks.map((pick, index) => ({
          slot: index + 1,
          format: pick,
          hookType: pickAt(hookType.picks, index),
        })),
        families: {
          format: {
            trials: format.trials,
            effectiveTrials: format.effectiveTrials,
            arms: format.arms,
          },
          hookType: {
            trials: hookType.trials,
            effectiveTrials: hookType.effectiveTrials,
            arms: hookType.arms,
          },
        },
      });
    },
  };
}
