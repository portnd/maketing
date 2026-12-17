/** Level 1 learning (ADR 0043): winning examples and the bandit, with growth on PostgreSQL. */
import type { EmbedCall, Embedder, EmbedResult } from '@agency-os/agent-runtime';
import { createDatabase, type Database } from '@agency-os/db';
import { AppError, err, ok, uuidV7Generator, type Result, type TenantId } from '@agency-os/kernel';
import { ManualClock, withClient } from '@agency-os/testing';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { createGrowthService, type GrowthService } from '../src/application/growth-service.js';
import { EXAMPLE_SEARCH_PURPOSE } from '../src/application/learning.js';
import type { ContentFacts, OwnedData, SimilarItemFacts } from '../src/application/ports.js';
import type { CampaignDay } from '../src/domain/attribution.js';
import { BANDIT_RULE } from '../src/domain/bandit.js';
import { EXAMPLE_RULE } from '../src/domain/examples.js';
import { bangkokDate } from '../src/domain/time.js';
import { campaignCode } from '../src/domain/tracking-link.js';
import type { BrandId } from '../src/domain/trend-signal.js';
import { createKyselyGrowthUnitOfWork } from '../src/infrastructure/kysely-growth.js';

const { adminUrl, appUrl } = inject('postgres');
const ids = uuidV7Generator;
const NOW = new Date('2026-12-02T03:00:00.000Z');
const DAY = 86_400_000;
const CHAT = { type: 'agent' as const, id: 'claude-chat:user-1' };

const AXES = ['นอน', 'องค์กร', 'ราคา', 'สมาธิ'] as const;
/** One axis per topic word: same topic → similarity 1, unrelated → 0. */
function topicVector(text: string): number[] {
  const vector: number[] = AXES.map((word) => (text.includes(word) ? 1 : 0));
  vector.push(vector.every((value) => value === 0) ? 1 : 0);
  const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
  return vector.map((value) => value / norm);
}
const cosine = (a: readonly number[], b: readonly number[]) =>
  a.reduce((sum, value, index) => sum + value * (b[index] ?? 0), 0);

class FakeEmbedder implements Embedder {
  calls: EmbedCall[] = [];
  failWith: AppError | undefined;
  empty = false;
  embed(call: EmbedCall): Promise<Result<EmbedResult, AppError>> {
    this.calls.push(call);
    if (this.failWith) return Promise.resolve(err(this.failWith));
    return Promise.resolve(
      ok({
        model: 'voyage-4',
        dimensions: AXES.length + 1,
        vectors: this.empty ? [] : call.texts.map(topicVector),
        totalTokens: 1,
        costMicros: 1n,
      }),
    );
  }
}

interface StoredItem extends SimilarItemFacts {
  readonly vector: number[];
  readonly embedded: boolean;
}

interface ItemSpec {
  readonly title: string;
  readonly daysAgo: number;
  readonly leads?: number;
  readonly sessions?: number;
  readonly format?: string;
  readonly channel?: string;
  readonly hookType?: string | null;
  readonly goal?: string | null;
  readonly trendSignalIds?: string[];
  readonly embedded?: boolean;
}

function value<T>(result: { ok: true; value: T } | { ok: false; error: Error }): T {
  if (!result.ok) throw result.error;
  return result.value;
}

describe('learning: winning examples and next tests', () => {
  let db: Database;
  const clock = new ManualClock(NOW.toISOString());
  const known = new Set<string>();
  const items = new Map<string, StoredItem[]>();
  const ga4 = new Map<string, CampaignDay[]>();
  let embedder: FakeEmbedder;

  const content: ContentFacts = {
    publishedItems: (ref, window) =>
      Promise.resolve(
        (items.get(ref.brandId) ?? []).filter(
          (item) => item.publishedAt >= window.start && item.publishedAt < window.end,
        ),
      ),
    itemsUsingTrends: () => Promise.resolve([]),
    reviewRounds: () => Promise.resolve([]),
    similarPublished: (ref, vector, limit) =>
      Promise.resolve(
        (items.get(ref.brandId) ?? [])
          .filter((item) => item.embedded)
          .map(({ vector: own, embedded: _embedded, ...item }) => ({
            ...item,
            similarity: cosine(own, vector),
          }))
          .sort((a, b) => b.similarity - a.similarity)
          .slice(0, limit),
      ),
    embeddingCoverage: (ref) => {
      const all = items.get(ref.brandId) ?? [];
      return Promise.resolve({
        published: all.length,
        embedded: all.filter((item) => item.embedded).length,
      });
    },
  };
  const owned: OwnedData = {
    searchConsoleBrands: () => Promise.resolve([]),
    searchQueryWindows: () => Promise.resolve([]),
    contentCampaignDays: (ref, range) =>
      Promise.resolve(
        (ga4.get(ref.brandId) ?? []).filter(
          (row) => row.date >= range.from && row.date <= range.to,
        ),
      ),
    metaCampaignDays: () => Promise.resolve([]),
  };

  const service = (withEmbedder = true): GrowthService =>
    createGrowthService({
      uow: createKyselyGrowthUnitOfWork({ db, ids, clock }),
      brands: {
        brandExists: (ref) => Promise.resolve(known.has(ref.brandId)),
        approvedProfile: () =>
          Promise.resolve({
            version: 1,
            offers: ['Sound bath'],
            audiences: [],
            prohibitedClaims: [],
            avoidTerms: [],
            requiredDisclaimers: [],
          }),
      },
      content,
      owned,
      containsPersonalData: (text) => text.includes('@'),
      ...(withEmbedder && { embedder }),
      ids,
      clock,
    });

  beforeAll(() => {
    db = createDatabase({
      connectionString: appUrl,
      applicationName: 'growth-learning-tests',
      maxConnections: 4,
      connectionTimeoutMs: 5_000,
      idleTimeoutMs: 1_000,
      statementTimeoutMs: 10_000,
      lockTimeoutMs: 2_000,
      idleInTransactionTimeoutMs: 10_000,
      tls: 'disabled',
    });
  });

  beforeEach(() => {
    embedder = new FakeEmbedder();
    clock.set(NOW.toISOString());
  });

  afterAll(async () => {
    await db.destroy();
  });

  /** A new brand; the bandit's draws are seeded by these ids, so pass them to fix the draws. */
  async function brand(
    tenantId = ids.next<'TenantId'>(),
    brandId = ids.next<'BrandId'>(),
  ): Promise<{ tenantId: TenantId; brandId: BrandId }> {
    const suffix = randomBytes(5).toString('hex');
    await withClient(adminUrl, async (client) => {
      await client.query('INSERT INTO core.tenants (id, slug, name) VALUES ($1, $2, $2)', [
        tenantId,
        `le-${suffix}`,
      ]);
      await client.query(
        'INSERT INTO brand_brain.brands (id, tenant_id, name) VALUES ($1, $2, $3)',
        [brandId, tenantId, `Brand ${suffix}`],
      );
    });
    known.add(brandId);
    items.set(brandId, []);
    ga4.set(brandId, []);
    return { tenantId, brandId };
  }

  function publish(brandId: BrandId, spec: ItemSpec): StoredItem {
    const id = ids.next<'ContentItemId'>();
    const publishedAt = new Date(NOW.getTime() - spec.daysAgo * DAY);
    const item: StoredItem = {
      id,
      title: spec.title,
      format: spec.format ?? 'caption',
      channel: spec.channel ?? 'instagram',
      audience: 'b2c',
      goal: spec.goal === undefined ? 'line_add' : spec.goal,
      hookType: spec.hookType === undefined ? 'question' : spec.hookType,
      trendSignalIds: spec.trendSignalIds ?? [],
      variantGroup: null,
      variantLabel: null,
      publishedAt,
      hook: `hook of ${spec.title}`,
      bodyExcerpt: `body of ${spec.title}`,
      bodyTruncated: false,
      similarity: 0,
      vector: topicVector(spec.title),
      embedded: spec.embedded ?? true,
    };
    items.get(brandId)?.push(item);
    const leads = spec.leads ?? 0;
    const sessions = spec.sessions ?? (leads > 0 ? leads * 10 : 0);
    if (sessions > 0 || leads > 0) {
      ga4.get(brandId)?.push({
        date: bangkokDate(publishedAt),
        campaign: campaignCode(id),
        sessions,
        keyEvents: leads,
        revenueMinor: 0,
        currency: 'THB',
      });
    }
    return item;
  }

  /** Ten attributed fillers on another topic, so the brand passes the data minimum. */
  function fillers(brandId: BrandId, count = EXAMPLE_RULE.minAttributedItems) {
    for (let index = 0; index < count; index += 1) {
      publish(brandId, {
        title: `ราคา ${String(index)}`,
        daysAgo: 10 + index,
        sessions: 5,
        format: 'carousel',
      });
    }
  }

  describe('findWinningExamples', () => {
    it('answers "embeddings not configured" without a key, and nothing breaks', async () => {
      const ref = await brand();
      publish(ref.brandId, { title: 'นอนไม่หลับ', daysAgo: 10, leads: 2 });
      const none = value(await service(false).findWinningExamples(ref, { topic: 'นอน' }));
      expect(none).toMatchObject({
        status: 'embeddings_not_configured',
        examples: [],
        sample: { publishedItems: 1, embeddedItems: 1, candidates: 0, attributedItems: 1 },
      });
      expect(none.note).toMatch(/not configured/);

      embedder.failWith = new AppError('CONFIG_INVALID', 'No embedding provider is configured');
      const unconfigured = value(await service().findWinningExamples(ref, { topic: 'นอน' }));
      expect(unconfigured.status).toBe('embeddings_not_configured');
    });

    it('says "not enough data yet" and ranks by topic only below the minimum', async () => {
      const ref = await brand();
      const close = publish(ref.brandId, { title: 'นอนหลับลึก', daysAgo: 20 });
      const winner = publish(ref.brandId, { title: 'นอน สมาธิ', daysAgo: 20, leads: 9 });
      publish(ref.brandId, { title: 'องค์กร', daysAgo: 20 });
      const result = value(await service().findWinningExamples(ref, { topic: 'นอน', limit: 3 }));
      expect(result).toMatchObject({
        status: 'not_enough_data',
        rankedBy: 'similarity',
        sample: { attributedItems: 1, minAttributedItems: 10, candidates: 3 },
      });
      expect(result.note).toMatch(/^Not enough data yet: 1 of the 10/);
      expect(result.examples.map((example) => example.itemId)).toEqual([
        close.id,
        winner.id,
        expect.any(String),
      ]);
      expect(embedder.calls[0]).toMatchObject({
        tenantId: ref.tenantId,
        purpose: EXAMPLE_SEARCH_PURPOSE,
        inputType: 'query',
        texts: ['นอน'],
      });
    });

    it('says so when no published item has been embedded yet', async () => {
      const ref = await brand();
      publish(ref.brandId, { title: 'นอน', daysAgo: 3, embedded: false });
      const result = value(await service().findWinningExamples(ref, { topic: 'นอน' }));
      expect(result).toMatchObject({ status: 'not_enough_data', examples: [] });
      expect(result.note).toMatch(/none of the brand's 1 published items has been embedded/);
    });

    it('ranks close items by recency-weighted leads and leaves out what stopped working', async () => {
      const ref = await brand();
      const growth = service();
      fillers(ref.brandId);
      const faded = value(
        await growth.recordSignal(
          ref,
          {
            topic: 'นอนกับเสียงฝน',
            summary: 'เคยฮิตแล้วหมดกระแส',
            sourceType: 'news',
            sourceUrl: 'https://news.example/rain',
            metricText: 'flat',
            observedOn: bangkokDate(NOW),
            growthPct: 0,
            relatedOffer: 'Sound bath',
          },
          CHAT,
        ),
      ).signal;
      expect(faded.state).toBe('faded');
      const recentWinner = publish(ref.brandId, {
        title: 'นอนไม่หลับ ลองซาวด์บาธ',
        daysAgo: 8,
        leads: 6,
      });
      const oldWinner = publish(ref.brandId, { title: 'นอนดีขึ้น', daysAgo: 90, leads: 6 });
      const closeNoLeads = publish(ref.brandId, { title: 'นอนเร็ว', daysAgo: 9 });
      const onFaded = publish(ref.brandId, {
        title: 'นอนกับเสียงฝน',
        daysAgo: 12,
        leads: 20,
        trendSignalIds: [faded.id],
      });
      // `myth` hooks: leads in the baseline, none in the last four weeks → fatigued.
      for (const daysAgo of [50, 60, 70]) {
        publish(ref.brandId, {
          title: 'สมาธิ',
          daysAgo,
          leads: 3,
          hookType: 'myth',
          format: 'story',
        });
      }
      for (const daysAgo of [8, 15, 25]) {
        publish(ref.brandId, {
          title: 'สมาธิ',
          daysAgo,
          hookType: 'myth',
          format: 'story',
          sessions: 2,
        });
      }
      const fatiguedClose = publish(ref.brandId, {
        title: 'นอน สมาธิ',
        // Younger than the fatigue cutoff, so it does not lift the recent window itself.
        daysAgo: 3,
        leads: 30,
        hookType: 'myth',
      });

      const result = value(
        await growth.findWinningExamples(ref, {
          topic: '  นอน   ไม่หลับ ',
          format: 'caption',
          goal: 'line_add',
        }),
      );
      expect(result).toMatchObject({
        status: 'ok',
        rankedBy: 'similarity_and_leads',
        halfLifeWeeks: 6,
        includeComebacks: false,
      });
      // The faded-trend item, the fatigued close one and the `myth`/`story` items on other topics.
      expect(result.sample.excludedAsStale).toBeGreaterThanOrEqual(2);
      const shown = result.examples.map((example) => example.itemId);
      expect(shown).not.toContain(onFaded.id);
      expect(shown).not.toContain(fatiguedClose.id);
      expect(result.examples.map((example) => example.itemId).slice(0, 3)).toEqual([
        recentWinner.id,
        oldWinner.id,
        closeNoLeads.id,
      ]);
      expect(result.examples).toHaveLength(EXAMPLE_RULE.defaultResults);
      expect(result.examples[0]).toMatchObject({
        title: 'นอนไม่หลับ ลองซาวด์บาธ',
        hook: 'hook of นอนไม่หลับ ลองซาวด์บาธ',
        bodyExcerpt: 'body of นอนไม่หลับ ลองซาวด์บาธ',
        leads: 6,
        sessions: 60,
        comeback: false,
        fatigued: [],
        fadedTrends: [],
        publishedOn: bangkokDate(recentWinner.publishedAt),
      });
      expect(result.examples[1]?.decayedLeads).toBeLessThan(result.examples[0]?.decayedLeads ?? 0);
      expect(embedder.calls.at(-1)?.texts).toEqual(['นอน ไม่หลับ']);

      const comebacks = value(
        await growth.findWinningExamples(ref, { topic: 'นอน', includeComebacks: true, limit: 5 }),
      );
      expect(comebacks.sample.excludedAsStale).toBe(0);
      const flagged = comebacks.examples.filter((example) => example.comeback);
      expect(flagged.map((example) => example.itemId)).toEqual(
        expect.arrayContaining([onFaded.id, fatiguedClose.id]),
      );
      expect(flagged.find((example) => example.itemId === onFaded.id)).toMatchObject({
        fadedTrends: [{ signalId: faded.id, topic: 'นอนกับเสียงฝน' }],
      });
      expect(flagged.find((example) => example.itemId === fatiguedClose.id)).toMatchObject({
        fatigued: [{ dimension: 'hookType', value: 'myth' }],
      });
    });

    it('validates the brief and refuses personal data and unknown brands', async () => {
      const ref = await brand();
      const growth = service();
      const cases: [Parameters<GrowthService['findWinningExamples']>[1], string][] = [
        [{ topic: '   ' }, 'topic'],
        [{ topic: 'ก'.repeat(EXAMPLE_RULE.maxTopicChars + 1) }, 'topic'],
        [{ topic: 'นอน', limit: 2 }, 'limit'],
        [{ topic: 'นอน', limit: 6 }, 'limit'],
        [{ topic: 'นอน', limit: 3.5 }, 'limit'],
        [{ topic: 'นอน', format: 'poster' }, 'format'],
        [{ topic: 'นอน', channel: 'myspace' }, 'channel'],
        [{ topic: 'นอน', audience: 'b2g' }, 'audience'],
        [{ topic: 'นอน', goal: 'likes' }, 'goal'],
      ];
      for (const [brief, field] of cases) {
        expect(await growth.findWinningExamples(ref, brief)).toMatchObject({
          ok: false,
          error: { code: 'VALIDATION_FAILED', details: { field } },
        });
      }
      expect(await growth.findWinningExamples(ref, { topic: 'ส่งให้ a@b.co' })).toMatchObject({
        ok: false,
        error: { details: { field: 'topic', reason: 'personal_data' } },
      });
      expect(
        await growth.findWinningExamples(
          { ...ref, brandId: ids.next<'BrandId'>() },
          { topic: 'นอน' },
        ),
      ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
      expect(embedder.calls).toHaveLength(0);
    });

    it('passes provider failures on and refuses an answer without a vector', async () => {
      const ref = await brand();
      embedder.failWith = new AppError('DEPENDENCY_UNAVAILABLE', 'Voyage is down');
      expect(await service().findWinningExamples(ref, { topic: 'นอน' })).toMatchObject({
        ok: false,
        error: { code: 'DEPENDENCY_UNAVAILABLE' },
      });
      embedder.failWith = undefined;
      embedder.empty = true;
      expect(await service().findWinningExamples(ref, { topic: 'นอน' })).toMatchObject({
        ok: false,
        error: { code: 'INTERNAL' },
      });
    });
  });

  describe('recommendNextTests', () => {
    it('with no data, every slot explores and the result says so', async () => {
      const ref = await brand();
      const result = value(await service().recommendNextTests(ref, {}));
      expect(result).toMatchObject({
        status: 'not_enough_data',
        trials: 0,
        week: '2026-11-30',
        channel: null,
        rule: { explorationShare: 0.2, minTrials: 10, lowDataTrials: 3, maturityDays: 7 },
      });
      expect(result.slots).toHaveLength(BANDIT_RULE.defaultSlots);
      for (const slot of result.slots) {
        expect(slot.format.mode).toBe('explore');
        expect(slot.hookType.mode).toBe('explore');
      }
      expect(result.families.hookType.arms.map((arm) => arm.value)).not.toContain('other');
      expect(result.families.format.arms.every((arm) => arm.probabilityBest === 0.125)).toBe(true);
      expect(result.note).toMatch(/^Not enough data yet: 0 of the 10/);
    });

    it('exploits what brings leads, keeps a fifth for exploration and is stable within a week', async () => {
      // Fixed ids: with random ones, a rare draw gives the best format no exploit slot at all.
      const ref = await brand(
        '019ad000-0000-7000-8000-000000000001' as TenantId,
        '019ad000-0000-7000-8000-000000000002' as BrandId,
      );
      for (let index = 0; index < 8; index += 1) {
        publish(ref.brandId, {
          title: 'นอน',
          daysAgo: 8 + index,
          leads: 2,
          format: 'reel_script',
          channel: 'tiktok',
          hookType: 'number',
        });
        publish(ref.brandId, {
          title: 'องค์กร',
          daysAgo: 8 + index,
          format: 'carousel',
          hookType: 'story',
          sessions: 3,
        });
      }
      // Too young to have failed: not a trial yet.
      publish(ref.brandId, { title: 'ใหม่', daysAgo: 2, format: 'story', hookType: 'myth' });
      const growth = service();
      const result = value(await growth.recommendNextTests(ref, { slots: 10 }));
      expect(result.status).toBe('ok');
      expect(result.trials).toBe(16);
      expect(result.slots.filter((slot) => slot.format.mode === 'explore')).toHaveLength(2);
      expect(result.slots.filter((slot) => slot.hookType.mode === 'explore')).toHaveLength(2);
      expect(result.families.format.arms[0]).toMatchObject({
        value: 'reel_script',
        items: 8,
        leadItems: 8,
      });
      expect(result.families.hookType.arms[0]?.value).toBe('number');
      expect(result.families.format.arms.find((arm) => arm.value === 'story')).toMatchObject({
        items: 0,
        lowData: true,
      });
      expect(
        result.slots
          .filter((slot) => slot.format.mode === 'exploit')
          .map((slot) => slot.format.value),
      ).toContain('reel_script');
      expect(result.note).toMatch(/2 slot\(s\) explore/);
      // Same brand, same week, same data: the same suggestion for everyone.
      expect(value(await growth.recommendNextTests(ref, { slots: 10 }))).toEqual(result);

      const tiktok = value(await growth.recommendNextTests(ref, { channel: 'tiktok', slots: 3 }));
      expect(tiktok.channel).toBe('tiktok');
      expect(tiktok.trials).toBe(8);
      expect(tiktok.families.format.arms.map((arm) => arm.value).sort()).toEqual(
        ['caption', 'carousel', 'reel_script'].sort(),
      );
    });

    it('validates slots and channel and refuses unknown brands', async () => {
      const ref = await brand();
      const growth = service();
      for (const slots of [0, 21, 1.5]) {
        expect(await growth.recommendNextTests(ref, { slots })).toMatchObject({
          ok: false,
          error: { code: 'VALIDATION_FAILED', details: { field: 'slots' } },
        });
      }
      expect(await growth.recommendNextTests(ref, { channel: 'myspace' })).toMatchObject({
        ok: false,
        error: { details: { field: 'channel' } },
      });
      expect(
        await growth.recommendNextTests({ ...ref, brandId: ids.next<'BrandId'>() }, {}),
      ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    });
  });
});
