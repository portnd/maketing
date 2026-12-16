/** The media library against PostgreSQL 17 and a real folder (ADR 0053). */
import { createDatabase, type Database } from '@agency-os/db';
import { AppError, err, ok, uuidV7Generator, type Result } from '@agency-os/kernel';
import { ManualClock, withClient } from '@agency-os/testing';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, inject, it, vi } from 'vitest';
import { createContentService, type ContentService } from '../src/application/content-service.js';
import type { MediaFetcher, MediaStore } from '../src/application/media-ports.js';
import {
  createMediaLibraryService,
  type MediaLibraryService,
} from '../src/application/media-service.js';
import {
  createMediaReviewService,
  type MediaReviewService,
} from '../src/application/media-review-service.js';
import type { BrandRef, BrandSource } from '../src/application/ports.js';
import type { ContentFieldsInput } from '../src/domain/content-item.js';
import type { MediaAssetId } from '../src/domain/media.js';
import type { MediaReviewInput } from '../src/domain/media-review.js';
import { createFileMediaStore } from '../src/infrastructure/file-media-store.js';
import { createKyselyContentUnitOfWork } from '../src/infrastructure/kysely-content.js';
import { chunks, collect, jpeg, mp4, png } from './media-files.js';

const { adminUrl, appUrl } = inject('postgres');
const ids = uuidV7Generator;
const CHAT = { type: 'agent' as const, id: 'claude-chat:user-1' };
const LINK = 'https://export-download.canva.com/1.jpg';
const QUOTA = 2_000;
const LOOKS_GOOD: MediaReviewInput = {
  reviewer: 'agent',
  scores: {
    idea: 4,
    composition: 5,
    typography: 4,
    colour: 5,
    finish: 4,
    brand_fit: 4,
    pacing: 4,
  },
  sound: 'none',
  fixes: [],
};

function value<T>(result: Result<T, AppError>): T {
  if (!result.ok) throw result.error;
  return result.value;
}
const problem = (result: Result<unknown, AppError>) =>
  result.ok ? 'ok' : [result.error.code, result.error.details?.['reason']];

const query = <T>(sql: string, params: unknown[] = []) =>
  withClient(adminUrl, async (client) => (await client.query<T & object>(sql, params)).rows);

describe('media library (PostgreSQL)', () => {
  let db: Database;
  let root: string;
  let store: MediaStore;
  let library: MediaLibraryService;
  let content: ContentService;
  let reviews: MediaReviewService;
  const known = new Set<string>();
  const fetcher = { fetch: vi.fn<MediaFetcher['fetch']>() };
  const clock = new ManualClock('2026-12-17T03:00:00.000Z');
  const brands: BrandSource = {
    brandExists: (ref) => Promise.resolve(known.has(ref.brandId)),
    approvedGuardrails: () =>
      Promise.resolve({
        profileVersion: 1,
        prohibitedClaims: [],
        avoidTerms: [],
        requiredDisclaimers: [],
      }),
    businessModel: () => Promise.resolve({ businessModel: null, claimPacks: [] }),
  };

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'media-library-'));
    db = createDatabase({
      connectionString: appUrl,
      applicationName: 'content-media-tests',
      maxConnections: 6,
      connectionTimeoutMs: 5_000,
      idleTimeoutMs: 1_000,
      statementTimeoutMs: 10_000,
      lockTimeoutMs: 5_000,
      idleInTransactionTimeoutMs: 10_000,
      tls: 'disabled',
    });
    const uow = createKyselyContentUnitOfWork({ db, ids, clock });
    store = createFileMediaStore(root);
    const deps = { uow, brands, ids, clock };
    library = createMediaLibraryService({ ...deps, store, fetcher, quotaBytes: QUOTA });
    content = createContentService(deps);
    reviews = createMediaReviewService(deps);
  });
  afterAll(async () => {
    await db.destroy();
    rmSync(root, { recursive: true, force: true });
  });

  async function brand(tenantId = ids.next<'TenantId'>()): Promise<BrandRef> {
    const brandId = ids.next<'BrandId'>();
    await withClient(adminUrl, async (client) => {
      await client.query(
        'INSERT INTO core.tenants (id, slug, name) VALUES ($1, $2, $2) ON CONFLICT DO NOTHING',
        [tenantId, `md-${randomBytes(5).toString('hex')}`],
      );
      await client.query(
        'INSERT INTO brand_brain.brands (id, tenant_id, name) VALUES ($1, $2, $3)',
        [brandId, tenantId, `Brand ${brandId}`],
      );
    });
    known.add(brandId);
    return { tenantId, brandId };
  }

  const add = (ref: BrandRef, bytes: Buffer) =>
    library.addAsset({
      ...ref,
      actor: CHAT,
      description: { origin: 'real', altText: 'หน้างาน', rightsNote: 'เจ้าของบ้านอนุญาต' },
      body: chunks(bytes),
    });
  const importing = (ref: BrandRef, url = LINK) =>
    library.importAsset({ ...ref, actor: CHAT, description: { origin: 'design' }, url });
  const draft = async (ref: BrandRef, input: ContentFieldsInput = {}) =>
    value(
      await content.createItem({
        ...ref,
        status: 'draft',
        actor: CHAT,
        input: {
          format: 'carousel',
          channel: 'instagram',
          audience: 'b2c',
          language: 'th',
          title: 'ราคาหลังคา',
          body: 'คิดราคายังไง',
          ...input,
        },
      }),
    );
  const filesOf = (ref: BrandRef) => {
    try {
      return readdirSync(join(root, ref.tenantId, ref.brandId));
    } catch {
      return [];
    }
  };

  it('stores a file once, with what its bytes say, and serves it back', async () => {
    const ref = await brand();
    const bytes = mp4({ filler: ref.brandId });
    const asset = value(await add(ref, bytes));
    expect(asset).toMatchObject({
      ...ref,
      kind: 'video',
      mimeType: 'video/mp4',
      width: 1080,
      height: 1920,
      durationMs: 15_000,
      hasSound: false,
      byteSize: bytes.length,
      source: 'upload',
      origin: 'real',
      createdBy: CHAT,
    });
    expect(value(await add(ref, bytes)).id).toBe(asset.id);
    expect(filesOf(ref)).toEqual([asset.id]);
    expect(value(await library.getAsset({ ...ref, assetId: asset.id }))).toEqual(asset);

    const opened = value(await library.openAsset({ ...ref, assetId: asset.id }));
    expect(await collect(opened.body)).toEqual(bytes);
    const part = value(
      await library.openAsset({ ...ref, assetId: asset.id }, { start: 4, end: 7 }),
    );
    expect((await collect(part.body)).toString()).toBe('ftyp');

    const audit = await query<{ metadata: unknown }>(
      "SELECT metadata FROM core.audit_events WHERE tenant_id = $1 AND action = 'content.media_added'",
      [ref.tenantId],
    );
    // One record, and never the note that may name a person.
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit)).not.toContain('เจ้าของบ้าน');
  });

  it('imports a Canva export and nothing else', async () => {
    const ref = await brand();
    fetcher.fetch.mockResolvedValueOnce(ok(chunks(jpeg(1080, 1350, ref.brandId))));
    expect(value(await importing(ref))).toMatchObject({ source: 'canva', origin: 'design' });

    fetcher.fetch.mockClear();
    expect(problem(await importing(ref, 'https://169.254.169.254/'))).toEqual([
      'VALIDATION_FAILED',
      undefined,
    ]);
    expect(problem(await importing({ ...ref, brandId: ids.next() }))).toEqual([
      'NOT_FOUND',
      undefined,
    ]);
    expect(fetcher.fetch).not.toHaveBeenCalled();

    fetcher.fetch.mockResolvedValueOnce(err(new AppError('DEPENDENCY_UNAVAILABLE', 'down')));
    expect(problem(await importing(ref))).toEqual(['DEPENDENCY_UNAVAILABLE', undefined]);
  });

  it('refuses a file that is not media, is badly described or has no brand', async () => {
    const ref = await brand();
    expect(problem(await add(ref, Buffer.from('<script>alert(1)</script>')))).toEqual([
      'VALIDATION_FAILED',
      undefined,
    ]);
    expect(problem(await add(ref, Buffer.alloc(0)))).toEqual(['VALIDATION_FAILED', undefined]);
    expect(problem(await add({ ...ref, brandId: ids.next() }, jpeg(1, 1)))).toEqual([
      'NOT_FOUND',
      undefined,
    ]);
    const long = await library.addAsset({
      ...ref,
      actor: CHAT,
      description: { origin: 'real', altText: 'x'.repeat(1_001) },
      body: chunks(jpeg(1, 1)),
    });
    expect(problem(long)).toEqual(['VALIDATION_FAILED', undefined]);
    expect(filesOf(ref)).toEqual([]);
    expect(readdirSync(join(root, '.staging'))).toEqual([]);
  });

  it('holds the workspace to its quota, also when files arrive together', async () => {
    const first = await brand();
    const second = await brand(first.tenantId);
    const size = 900;
    const file = (name: string) => jpeg(10, 10, name.padEnd(size, '.'));
    const results = await Promise.all([
      add(first, file('a')),
      add(second, file('b')),
      add(first, file('c')),
      add(second, file('d')),
    ]);
    expect(results.filter((result) => result.ok)).toHaveLength(2);
    expect(results.filter((result) => !result.ok).map(problem)).toEqual([
      ['CONFLICT', 'storage_quota_reached'],
      ['CONFLICT', 'storage_quota_reached'],
    ]);
    expect([...filesOf(first), ...filesOf(second)]).toHaveLength(2);
  });

  it('keeps no row when the file cannot be kept, and no file when the row cannot', async () => {
    const ref = await brand();
    const failing = (patch: (staged: object) => object): MediaStore => ({
      ...store,
      stage: async (body, max) => {
        const staged = await store.stage(body, max);
        return staged.ok ? ok({ ...staged.value, ...patch(staged.value) }) : staged;
      },
    });
    const uow = createKyselyContentUnitOfWork({ db, ids, clock });
    const deps = { uow, brands, ids, clock, fetcher, quotaBytes: QUOTA };
    const command = { ...ref, actor: CHAT, description: { origin: 'real' as const } };

    const diskFull = createMediaLibraryService({
      ...deps,
      store: failing(() => ({ commit: () => Promise.reject(new Error('ENOSPC')) })),
    });
    await expect(diskFull.addAsset({ ...command, body: chunks(jpeg(1, 1)) })).rejects.toThrow(
      'ENOSPC',
    );
    const lostCommit = createMediaLibraryService({
      ...deps,
      store,
      uow: {
        run: (scope, work) =>
          uow.run(scope, async (tx) => {
            await work(tx);
            throw new Error('connection lost');
          }),
      },
    });
    await expect(lostCommit.addAsset({ ...command, body: chunks(jpeg(1, 1)) })).rejects.toThrow(
      'connection lost',
    );
    expect(filesOf(ref)).toEqual([]);
    expect(value(await library.listAssets({ ...ref, limit: 10 })).assets).toEqual([]);
  });

  it('lists newest first, page by page', async () => {
    const ref = await brand();
    const made: MediaAssetId[] = [];
    for (const name of ['a', 'b', 'c']) made.push(value(await add(ref, jpeg(9, 9, name))).id);
    const page = value(await library.listAssets({ ...ref, limit: 2 }));
    expect(page.assets.map((asset) => asset.id)).toEqual([made[2], made[1]]);
    expect(page.nextBefore).toBe(made[1]);
    const rest = value(await library.listAssets({ ...ref, limit: 2, before: page.nextBefore }));
    expect(rest.assets.map((asset) => asset.id)).toEqual([made[0]]);
    expect(rest.nextBefore).toBeUndefined();

    for (const limit of [0, 101, 1.5]) {
      expect(problem(await library.listAssets({ ...ref, limit }))).toEqual([
        'VALIDATION_FAILED',
        undefined,
      ]);
    }
    expect(problem(await library.listAssets({ ...ref, brandId: ids.next(), limit: 1 }))).toEqual([
      'NOT_FOUND',
      undefined,
    ]);
  });

  it('sets, reorders and clears the files of a draft, then freezes them with the review', async () => {
    const ref = await brand();
    const one = value(await add(ref, jpeg(9, 9, 'one'))).id;
    const two = value(await add(ref, jpeg(9, 9, 'two'))).id;
    const item = await draft(ref);
    const target = { ...ref, itemId: item.id, actor: CHAT };
    const order = async () => value(await library.itemMedia(target)).map((asset) => asset.id);

    value(await library.setItemMedia({ ...target, assetIds: [one, two] }));
    expect(await order()).toEqual([one, two]);
    value(await library.setItemMedia({ ...target, assetIds: [two, one] }));
    expect(await order()).toEqual([two, one]);
    value(await library.setItemMedia({ ...target, assetIds: [] }));
    expect(await order()).toEqual([]);
    value(await library.setItemMedia({ ...target, assetIds: [two] }));

    value(await content.submit(target));
    expect(problem(await library.setItemMedia({ ...target, assetIds: [one] }))).toEqual([
      'CONFLICT',
      undefined,
    ]);
    expect(await order()).toEqual([two]);
  });

  it('describes a file, and keeps what goes out once a review covers it', async () => {
    const ref = await brand();
    const asset = value(await add(ref, jpeg(9, 9, 'described')));
    const target = { ...ref, assetId: asset.id, actor: CHAT };
    const described = value(
      await library.describeAsset({ ...target, change: { origin: 'design', altText: null } }),
    );
    expect(described).toMatchObject({
      origin: 'design',
      altText: null,
      rightsNote: 'เจ้าของบ้านอนุญาต',
    });
    expect(value(await library.getAsset(target))).toEqual(described);
    expect(value(await library.describeAsset({ ...target, change: {} }))).toEqual(described);

    for (const change of [{ altText: 'x'.repeat(1_001) }, { rightsNote: 'x'.repeat(501) }]) {
      expect(problem(await library.describeAsset({ ...target, change }))).toEqual([
        'VALIDATION_FAILED',
        undefined,
      ]);
    }
    const unknown = { ...target, assetId: ids.next<'MediaAssetId'>(), change: {} };
    expect(problem(await library.describeAsset(unknown))).toEqual(['NOT_FOUND', undefined]);

    const item = { ...ref, itemId: (await draft(ref)).id, actor: CHAT };
    value(await library.setItemMedia({ ...item, assetIds: [asset.id] }));
    value(await reviews.record({ ...item, review: LOOKS_GOOD }));
    value(await content.submit(item));
    expect(problem(await library.describeAsset({ ...target, change: { altText: 'ใหม่' } }))).toEqual(
      ['CONFLICT', 'media_in_use'],
    );
    expect(
      value(await library.describeAsset({ ...target, change: { rightsNote: null } })).rightsNote,
    ).toBeNull();
  });

  it('refuses a review when the format changed and the files no longer fit', async () => {
    const ref = await brand();
    const image = value(await add(ref, jpeg(9, 9))).id;
    const item = await draft(ref);
    const target = { ...ref, itemId: item.id, actor: CHAT };
    value(await library.setItemMedia({ ...target, assetIds: [image] }));
    value(await content.updateItem({ ...target, input: { format: 'reel_script' } }));
    expect(problem(await content.submit(target))).toEqual(['CONFLICT', 'one_video']);
  });

  it('lets a clip go to the approver only after the exact files passed a look', async () => {
    const ref = await brand();
    const clip = value(await add(ref, mp4({ sound: true, filler: 'first' }))).id;
    const other = value(await add(ref, mp4({ sound: true, filler: 'other' }))).id;
    const item = { ...ref, itemId: (await draft(ref, { format: 'reel_script' })).id, actor: CHAT };
    const status = async () => value(await reviews.state(item));
    expect(await status()).toEqual({ status: 'not_needed', hasSound: false });
    expect(problem(await reviews.record({ ...item, review: LOOKS_GOOD }))).toEqual([
      'CONFLICT',
      'no_media',
    ]);

    value(await library.setItemMedia({ ...item, assetIds: [clip] }));
    expect(await status()).toEqual({ status: 'missing', hasSound: true });
    expect(problem(await content.submit(item))).toEqual(['CONFLICT', 'media_not_reviewed']);

    // The eye is happy, but nobody has listened to the music.
    const unheard = value(
      await reviews.record({ ...item, review: { ...LOOKS_GOOD, sound: 'not_heard' } }),
    );
    expect(unheard).toMatchObject({ status: 'needs_work', latest: { passed: false } });
    expect(problem(await content.submit(item))).toEqual(['CONFLICT', 'media_needs_work']);

    const person: MediaReviewInput = {
      reviewer: 'person',
      sound: 'good',
      fixes: [],
      note: ' ฟังจนจบแล้ว ',
    };
    const passed = value(await reviews.record({ ...item, review: person }));
    expect(passed).toMatchObject({
      status: 'passed',
      latest: { reviewer: 'person', scores: null, note: 'ฟังจนจบแล้ว', assetIds: [clip] },
    });
    expect(await status()).toEqual(passed);

    // Another clip is another piece of work.
    value(await library.setItemMedia({ ...item, assetIds: [other] }));
    expect((await status()).status).toBe('outdated');
    expect(problem(await content.submit(item))).toEqual(['CONFLICT', 'media_not_reviewed']);
    value(await library.setItemMedia({ ...item, assetIds: [clip] }));
    value(await content.submit(item));
    expect(problem(await reviews.record({ ...item, review: person }))).toEqual([
      'CONFLICT',
      undefined,
    ]);

    const audited = await query<{ metadata: Record<string, unknown> }>(
      `SELECT metadata FROM core.audit_events
       WHERE tenant_id = $1 AND action = 'content.media_reviewed' ORDER BY seq`,
      [ref.tenantId],
    );
    expect(audited.map((row) => row.metadata['passed'])).toEqual([false, true]);
    // The note may name people: it stays out of the audit log.
    expect(JSON.stringify(audited)).not.toContain('ฟังจนจบ');
  });

  it('keeps reviews inside their brand', async () => {
    const ref = await brand();
    const sibling = await brand(ref.tenantId);
    const item = { ...sibling, itemId: (await draft(ref)).id, actor: CHAT };
    expect(problem(await reviews.state(item))).toEqual(['NOT_FOUND', undefined]);
    expect(problem(await reviews.record({ ...item, review: LOOKS_GOOD }))).toEqual([
      'NOT_FOUND',
      undefined,
    ]);
  });

  it('never mixes brands or workspaces', async () => {
    const ref = await brand();
    const sibling = await brand(ref.tenantId);
    const stranger = await brand();
    const asset = value(await add(sibling, png(9, 9, 'sibling'))).id;
    const item = await draft(ref, { channel: 'facebook' });
    const target = { ...ref, itemId: item.id, actor: CHAT };

    expect(problem(await library.setItemMedia({ ...target, assetIds: [asset] }))).toEqual([
      'NOT_FOUND',
      undefined,
    ]);
    for (const other of [ref, { ...sibling, tenantId: stranger.tenantId }]) {
      expect(problem(await library.openAsset({ ...other, assetId: asset }))).toEqual([
        'NOT_FOUND',
        undefined,
      ]);
    }
    const missing = { ...target, itemId: ids.next<'ContentItemId'>() };
    expect(problem(await library.itemMedia(missing))).toEqual(['NOT_FOUND', undefined]);
    expect(problem(await library.setItemMedia({ ...missing, assetIds: [] }))).toEqual([
      'NOT_FOUND',
      undefined,
    ]);
    // The database refuses it too, whoever writes the row.
    await expect(
      query(
        `INSERT INTO content.item_media (tenant_id, brand_id, item_id, position, asset_id)
         VALUES ($1, $2, $3, 1, $4)`,
        [ref.tenantId, ref.brandId, item.id, asset],
      ),
    ).rejects.toThrow('item_media_asset_fk');
  });

  it('says so when the stored file has gone missing', async () => {
    const ref = await brand();
    const assetId = value(await add(ref, jpeg(9, 9))).id;
    await store.remove({ ...ref, assetId });
    expect(problem(await library.openAsset({ ...ref, assetId }))).toEqual(['INTERNAL', undefined]);
  });
});
