/** Item embeddings for winning-example retrieval (ADR 0043) against PostgreSQL 17 + pgvector. */
import type { EmbedCall, Embedder, EmbedResult } from '@agency-os/agent-runtime';
import { createDatabase, type Database } from '@agency-os/db';
import {
  AppError,
  err,
  ok,
  uuidV7Generator,
  type Result,
  type TenantId,
  type UserId,
} from '@agency-os/kernel';
import { ManualClock, withClient } from '@agency-os/testing';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { createContentService, type ContentService } from '../src/application/content-service.js';
import {
  createItemEmbeddingService,
  ITEM_EMBED_PURPOSE,
  MAX_PENDING_BATCH,
  type ItemEmbeddingService,
} from '../src/application/item-embeddings.js';
import type { BrandId, ContentFieldsInput, ContentItem } from '../src/domain/content-item.js';
import { createKyselyContentUnitOfWork } from '../src/infrastructure/kysely-content.js';
import { createPublishedTenantDirectory } from '../src/infrastructure/kysely-item-embeddings.js';
import { createContentInsightsReader } from '../src/infrastructure/kysely-content-insights.js';

const { adminUrl, appUrl, relayUrl } = inject('postgres');
const ids = uuidV7Generator;
const WRITER = { type: 'agent' as const, id: 'claude-chat:user-1' };
const DIMENSIONS = 1024;

/** One axis per topic word, so similarity is predictable: same topic → 1, unrelated → 0. */
const TOPICS: readonly (readonly [RegExp, number])[] = [
  [/นอน|sleep/i, 1],
  [/องค์กร|team/i, 2],
  [/ราคา|price/i, 3],
];

function topicVector(text: string): number[] {
  const vector = Array.from<number>({ length: DIMENSIONS }).fill(0);
  const axes = TOPICS.filter(([pattern]) => pattern.exec(text) !== null).map(([, axis]) => axis);
  for (const axis of axes.length > 0 ? axes : [0]) vector[axis] = 1;
  const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
  return vector.map((value) => value / norm);
}

class FakeEmbedder implements Embedder {
  calls: EmbedCall[] = [];
  failWith: AppError | undefined;
  failFor: ((text: string) => AppError | undefined) | undefined;
  vectors: number | undefined;
  during: (() => Promise<unknown>) | undefined;
  async embed(call: EmbedCall): Promise<Result<EmbedResult, AppError>> {
    this.calls.push(call);
    await this.during?.();
    const failure = this.failWith ?? this.failFor?.(call.texts[0] ?? '');
    if (failure) return err(failure);
    const vectors = call.texts.map(topicVector);
    return ok({
      model: 'voyage-4',
      dimensions: DIMENSIONS,
      vectors: this.vectors === undefined ? vectors : vectors.slice(0, this.vectors),
      totalTokens: call.texts.length,
      costMicros: 1n,
    });
  }
}

interface Ref {
  tenantId: TenantId;
  brandId: BrandId;
  reviewer: UserId;
}

function value<T>(result: { ok: true; value: T } | { ok: false; error: Error }): T {
  if (!result.ok) throw result.error;
  return result.value;
}

const admin = <T>(sql: string, params: unknown[]) =>
  withClient(adminUrl, async (client) => (await client.query<T & object>(sql, params)).rows);

const rowOf = (itemId: string) =>
  admin<{
    status: string;
    brand_id: string;
    embedding_model: string | null;
    failure_reason: string | null;
    has_vector: boolean;
  }>(
    `SELECT status, brand_id, embedding_model, failure_reason, embedding IS NOT NULL AS has_vector
       FROM content.item_embeddings WHERE item_id = $1`,
    [itemId],
  ).then((rows) => rows[0]);

describe('item embeddings (PostgreSQL + pgvector)', () => {
  let db: Database;
  let content: ContentService;
  let embeddings: ItemEmbeddingService;
  let embedder: FakeEmbedder;
  const clock = new ManualClock('2026-12-02T03:00:00.000Z');
  const known = new Set<string>();

  beforeAll(() => {
    db = createDatabase({
      connectionString: appUrl,
      applicationName: 'content-embedding-tests',
      maxConnections: 4,
      connectionTimeoutMs: 5_000,
      idleTimeoutMs: 1_000,
      statementTimeoutMs: 10_000,
      lockTimeoutMs: 2_000,
      idleInTransactionTimeoutMs: 10_000,
      tls: 'disabled',
    });
    content = createContentService({
      uow: createKyselyContentUnitOfWork({ db, ids, clock }),
      brands: {
        brandExists: (ref) => Promise.resolve(known.has(ref.brandId)),
        businessModel: (ref) =>
          Promise.resolve(known.has(ref.brandId) ? { businessModel: null, claimPacks: [] } : null),
        approvedGuardrails: () =>
          Promise.resolve({
            profileVersion: 1,
            prohibitedClaims: [],
            avoidTerms: [],
            requiredDisclaimers: [],
          }),
      },
      ids,
      clock,
    });
  });

  beforeEach(() => {
    embedder = new FakeEmbedder();
    embeddings = createItemEmbeddingService({
      uow: createKyselyContentUnitOfWork({ db, ids, clock }),
      embedder,
      redact: (text) => text.replaceAll(/0\d{2}-\d{3}-\d{4}/g, '[phone]'),
      clock,
    });
  });

  afterAll(async () => {
    await db.destroy();
  });

  async function brand(): Promise<Ref> {
    const tenantId = ids.next<'TenantId'>();
    const brandId = ids.next<'BrandId'>();
    const reviewer = ids.next<'UserId'>();
    const suffix = randomBytes(5).toString('hex');
    await withClient(adminUrl, async (client) => {
      await client.query('INSERT INTO core.tenants (id, slug, name) VALUES ($1, $2, $2)', [
        tenantId,
        `ie-${suffix}`,
      ]);
      await client.query(
        'INSERT INTO brand_brain.brands (id, tenant_id, name) VALUES ($1, $2, $3)',
        [brandId, tenantId, `Brand ${suffix}`],
      );
      await client.query(
        'INSERT INTO core.users (id, idp_subject, email, display_name) VALUES ($1, $2, $3, $4)',
        [reviewer, `idp|${suffix}`, `${suffix}@example.com`, 'Reviewer'],
      );
    });
    known.add(brandId);
    return { tenantId, brandId, reviewer };
  }

  const at = (ref: Ref, item: ContentItem) => ({
    tenantId: ref.tenantId,
    brandId: ref.brandId,
    itemId: item.id,
    actor: WRITER,
  });

  async function draftItem(ref: Ref, overrides: ContentFieldsInput = {}) {
    return value(
      await content.createItem({
        tenantId: ref.tenantId,
        brandId: ref.brandId,
        input: {
          format: 'caption',
          channel: 'instagram',
          audience: 'b2c',
          language: 'th',
          title: 'นอนไม่หลับ ลองซาวด์บาธ',
          body: 'เสียงชามช่วยให้ผ่อนคลาย โทร 081-234-5678',
          hook: 'คืนนี้นอนหลับได้ไหม?',
          hookType: 'question',
          goal: 'line_add',
          ...overrides,
        },
        status: 'draft',
        actor: WRITER,
      }),
    );
  }

  async function published(ref: Ref, overrides: ContentFieldsInput = {}) {
    const item = await draftItem(ref, overrides);
    value(await content.submit(at(ref, item)));
    value(await content.approve({ ...at(ref, item), userId: ref.reviewer, side: 'team' }));
    value(await content.publish({ ...at(ref, item), liveUrl: 'https://example.com/p' }));
    return item;
  }

  it('embeds a published item once per text version, redacted, with its own brand', async () => {
    const ref = await brand();
    const item = await published(ref);
    const itemRef = { tenantId: ref.tenantId, itemId: item.id };

    expect(value(await embeddings.embedItem(itemRef))).toBe('embedded');
    expect(embedder.calls).toHaveLength(1);
    expect(embedder.calls[0]).toMatchObject({
      tenantId: ref.tenantId,
      purpose: ITEM_EMBED_PURPOSE,
      inputType: 'document',
    });
    const sent = embedder.calls[0]?.texts[0] ?? '';
    expect(sent).toContain('[phone]');
    expect(sent).not.toContain('081-234-5678');
    expect(sent.startsWith('นอนไม่หลับ ลองซาวด์บาธ\n\nคืนนี้นอนหลับได้ไหม?')).toBe(true);
    expect(await rowOf(item.id)).toEqual({
      status: 'embedded',
      brand_id: ref.brandId,
      embedding_model: 'voyage-4',
      failure_reason: null,
      has_vector: true,
    });

    // At-least-once delivery: the same event again spends nothing.
    expect(value(await embeddings.embedItem(itemRef))).toBe('unchanged');
    expect(embedder.calls).toHaveLength(1);
  });

  it('leaves items that are not published alone and reports items that do not exist', async () => {
    const ref = await brand();
    const draft = await draftItem(ref);
    expect(value(await embeddings.embedItem({ tenantId: ref.tenantId, itemId: draft.id }))).toBe(
      'not_published',
    );
    expect(
      value(await embeddings.failItem({ tenantId: ref.tenantId, itemId: draft.id, reason: 'x' })),
    ).toBe('not_published');
    expect(embedder.calls).toHaveLength(0);
    const missing = ids.next<'ContentItemId'>();
    for (const result of [
      await embeddings.embedItem({ tenantId: ref.tenantId, itemId: missing }),
      await embeddings.failItem({ tenantId: ref.tenantId, itemId: missing, reason: 'x' }),
    ]) {
      expect(result).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    }
    // Another tenant's item does not exist here (RLS).
    const other = await brand();
    const theirs = await published(other);
    expect(await embeddings.embedItem({ tenantId: ref.tenantId, itemId: theirs.id })).toMatchObject(
      { ok: false, error: { code: 'NOT_FOUND' } },
    );
  });

  it('fails closed without an embedding key and records why', async () => {
    const ref = await brand();
    const item = await published(ref);
    const itemRef = { tenantId: ref.tenantId, itemId: item.id };
    embedder.failWith = new AppError('CONFIG_INVALID', 'No embedding provider is configured');

    expect(await embeddings.embedItem(itemRef)).toMatchObject({
      ok: false,
      error: { code: 'CONFIG_INVALID' },
    });
    expect(await rowOf(item.id)).toBeUndefined();
    expect(
      value(
        await embeddings.failItem({ ...itemRef, reason: ' embedding_failed: CONFIG_INVALID ' }),
      ),
    ).toBe('failed');
    expect(await rowOf(item.id)).toMatchObject({
      status: 'failed',
      failure_reason: 'embedding_failed: CONFIG_INVALID',
      has_vector: false,
    });
    expect(await embeddings.failItem({ ...itemRef, reason: '  ' })).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED' },
    });

    // Once a key is configured, the failed item is embedded and the failure cleared.
    embedder.failWith = undefined;
    expect(value(await embeddings.embedItem(itemRef))).toBe('embedded');
    expect(await rowOf(item.id)).toMatchObject({ status: 'embedded', failure_reason: null });
    // A late failure for text that already has a vector keeps the vector.
    expect(value(await embeddings.failItem({ ...itemRef, reason: 'late' }))).toBe('embedded');
    expect(await rowOf(item.id)).toMatchObject({ status: 'embedded' });
  });

  it('refuses a provider answer with the wrong number of vectors', async () => {
    const ref = await brand();
    const item = await published(ref);
    embedder.vectors = 0;
    expect(await embeddings.embedItem({ tenantId: ref.tenantId, itemId: item.id })).toMatchObject({
      ok: false,
      error: { code: 'INTERNAL' },
    });
    expect(await rowOf(item.id)).toBeUndefined();
  });

  it('does not store a vector for an item archived or embedded while the provider ran', async () => {
    const ref = await brand();
    const archived = await published(ref);
    embedder.during = async () => {
      embedder.during = undefined;
      value(await content.archive(at(ref, archived)));
    };
    expect(value(await embeddings.embedItem({ tenantId: ref.tenantId, itemId: archived.id }))).toBe(
      'not_published',
    );
    expect(await rowOf(archived.id)).toBeUndefined();

    const raced = await published(ref);
    const racedRef = { tenantId: ref.tenantId, itemId: raced.id };
    embedder.during = async () => {
      embedder.during = undefined;
      value(await embeddings.embedItem(racedRef));
    };
    expect(value(await embeddings.embedItem(racedRef))).toBe('unchanged');
    // The archived item's call, then the raced item's outer and inner calls.
    expect(embedder.calls).toHaveLength(3);
  });

  it('back-fills pending items, stops at provider failures and records item failures', async () => {
    const ref = await brand();
    const first = await published(ref, { title: 'นอนหลับลึก' });
    const second = await published(ref, { title: 'ราคาคอร์สองค์กร', hook: null });
    await draftItem(ref);

    // No key: the run stops at once and marks nothing failed.
    embedder.failWith = new AppError('CONFIG_INVALID', 'No embedding provider is configured');
    expect(value(await embeddings.embedPending(ref.tenantId, 10))).toEqual({
      embedded: 0,
      failed: 0,
      stopped: 'CONFIG_INVALID',
    });
    expect(await rowOf(first.id)).toBeUndefined();

    // A failure about one item is recorded and the run goes on.
    embedder.failWith = undefined;
    embedder.failFor = (text) =>
      text.startsWith('นอนหลับลึก')
        ? new AppError('VALIDATION_FAILED', 'Invalid embed call: text')
        : undefined;
    expect(value(await embeddings.embedPending(ref.tenantId, 10))).toEqual({
      embedded: 1,
      failed: 1,
    });
    expect(await rowOf(first.id)).toMatchObject({
      status: 'failed',
      failure_reason: 'embedding_failed: VALIDATION_FAILED',
    });
    expect(await rowOf(second.id)).toMatchObject({ status: 'embedded' });

    // Failed items are retried by the next run; embedded ones are not pending any more.
    embedder.failFor = undefined;
    embedder.calls = [];
    expect(value(await embeddings.embedPending(ref.tenantId, 10))).toEqual({
      embedded: 1,
      failed: 0,
    });
    expect(embedder.calls).toHaveLength(1);
    expect(value(await embeddings.embedPending(ref.tenantId, 10))).toEqual({
      embedded: 0,
      failed: 0,
    });

    for (const limit of [0, MAX_PENDING_BATCH + 1, 1.5]) {
      expect(await embeddings.embedPending(ref.tenantId, limit)).toMatchObject({
        ok: false,
        error: { code: 'VALIDATION_FAILED' },
      });
    }
  });

  it('finds the closest published items of the brand only, with an excerpt of the body', async () => {
    const ref = await brand();
    const sleep = await published(ref, { title: 'นอนไม่หลับ', body: 'ก'.repeat(2_000) });
    const team = await published(ref, {
      title: 'กิจกรรมองค์กร',
      hook: null,
      format: 'linkedin_post',
      channel: 'linkedin',
      audience: 'b2b',
      goal: 'b2b_quote',
      body: 'ทีมผ่อนคลาย',
    });
    const archived = await published(ref, { title: 'นอนดึก' });
    await published(ref, { title: 'ยังไม่ embed นอน' });
    const other = await brand();
    const theirs = await published(other, { title: 'นอนไม่หลับ' });
    for (const item of [sleep, team, archived]) {
      value(await embeddings.embedItem({ tenantId: ref.tenantId, itemId: item.id }));
    }
    value(await embeddings.embedItem({ tenantId: other.tenantId, itemId: theirs.id }));
    value(await content.archive(at(ref, archived)));

    const reader = createContentInsightsReader({ db });
    const brandRef = { tenantId: ref.tenantId, brandId: ref.brandId };
    const hits = await reader.similarPublished(brandRef, topicVector('นอน'), 5);
    expect(hits.map((hit) => hit.id)).toEqual([sleep.id, team.id]);
    expect(hits[0]).toMatchObject({
      title: 'นอนไม่หลับ',
      hook: 'คืนนี้นอนหลับได้ไหม?',
      format: 'caption',
      channel: 'instagram',
      audience: 'b2c',
      goal: 'line_add',
      hookType: 'question',
      bodyTruncated: true,
      trendSignalIds: [],
      variantGroup: null,
    });
    expect(hits[0]?.bodyExcerpt).toHaveLength(1_500);
    expect(hits[0]?.similarity).toBeCloseTo(1, 5);
    expect(hits[1]).toMatchObject({ hook: null, bodyExcerpt: 'ทีมผ่อนคลาย', bodyTruncated: false });
    expect(hits[1]?.similarity).toBeCloseTo(0, 5);
    expect(await reader.similarPublished(brandRef, topicVector('นอน'), 1)).toHaveLength(1);

    expect(await reader.embeddingCoverage(brandRef)).toEqual({ published: 3, embedded: 2 });
    expect(
      await reader.embeddingCoverage({ tenantId: ref.tenantId, brandId: other.brandId }),
    ).toEqual({ published: 0, embedded: 0 });
  });

  it('keeps vectors tenant-scoped and refuses a brand that is not the item’s', async () => {
    const ref = await brand();
    const item = await published(ref, { body: 'x'.repeat(2_000) });
    value(await embeddings.embedItem({ tenantId: ref.tenantId, itemId: item.id }));
    const other = await brand();
    // The composite foreign keys refuse a row whose tenant or brand does not match.
    await expect(
      admin(
        `INSERT INTO content.item_embeddings (tenant_id, brand_id, item_id, source_sha256, status, failure_reason)
         VALUES ($1, $2, $3, repeat('a', 64), 'failed', 'x')`,
        [other.tenantId, other.brandId, item.id],
      ),
    ).rejects.toThrow(/item_embeddings_item_fk/);
    await expect(
      admin(`UPDATE content.item_embeddings SET status = 'failed' WHERE item_id = $1`, [item.id]),
    ).rejects.toThrow(/item_embeddings_(embedded|failed)_consistent/);
    const reader = createContentInsightsReader({ db });
    expect(
      await reader.similarPublished(
        { tenantId: other.tenantId, brandId: ref.brandId },
        topicVector('นอน'),
        5,
      ),
    ).toEqual([]);
  });
  it('lists tenants with published items for the back-fill, seeing nothing else', async () => {
    const relay = createDatabase({
      connectionString: relayUrl,
      applicationName: 'content-embedding-relay',
      maxConnections: 2,
      connectionTimeoutMs: 5_000,
      idleTimeoutMs: 1_000,
      statementTimeoutMs: 10_000,
      lockTimeoutMs: 2_000,
      idleInTransactionTimeoutMs: 10_000,
      tls: 'disabled',
    });
    try {
      const withPost = await brand();
      await published(withPost);
      const draftsOnly = await brand();
      await draftItem(draftsOnly);
      const directory = createPublishedTenantDirectory(relay);
      const all: string[] = [];
      let after: TenantId | undefined;
      for (;;) {
        const page = await directory.withPublishedItems({
          ...(after !== undefined && { after }),
          limit: 50,
        });
        all.push(...page);
        if (page.length < 50) break;
        after = page.at(-1);
      }
      expect(all).toContain(withPost.tenantId);
      expect(all).not.toContain(draftsOnly.tenantId);
      expect([...all].sort()).toEqual(all);
      // The scheduler role reads the tenant id and status only.
      await expect(relay.selectFrom('content.items').select('title').execute()).rejects.toThrow(
        /permission denied/,
      );
    } finally {
      await relay.destroy();
    }
  });
});
