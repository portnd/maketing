/** The brands' workshops against PostgreSQL 17 and a real folder (ADR 0063). */
import { createDatabase, type Database } from '@agency-os/db';
import { uuidV7Generator, type AppError, type Result, type TenantId } from '@agency-os/kernel';
import { ManualClock, withClient } from '@agency-os/testing';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from 'vitest';
import type { MediaStore } from '../src/application/media-ports.js';
import type { BrandRef, ContentUnitOfWork } from '../src/application/ports.js';
import {
  createWorkshopService,
  type HouseFile,
  type WorkshopService,
} from '../src/application/workshop-service.js';
import { createFileMediaStore } from '../src/infrastructure/file-media-store.js';
import { createKyselyContentUnitOfWork } from '../src/infrastructure/kysely-content.js';
import { createZipArchiver } from '../src/infrastructure/zip-archiver.js';
import { chunks, collect } from './media-files.js';

const { adminUrl, appUrl } = inject('postgres');
const ids = uuidV7Generator;
const WORKER = { type: 'user' as const, id: 'worker' };
const QUOTA = 1_000;

const shaOf = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
function value<T>(result: Result<T, AppError>): T {
  if (!result.ok) throw result.error;
  return result.value;
}
const problem = (result: Result<unknown, AppError>) =>
  result.ok ? 'ok' : [result.error.code, result.error.details?.['reason']];
const house = (text: string): HouseFile => {
  const bytes = Buffer.from(text);
  return {
    path: 'guide/START.md',
    byteSize: bytes.length,
    sha256: shaOf(bytes),
    open: () => chunks(bytes),
  };
};

describe('workshops (PostgreSQL)', () => {
  let db: Database;
  let root: string;
  let uow: ContentUnitOfWork;
  let store: MediaStore;
  let workshop: WorkshopService;
  let ref: BrandRef;
  const known = new Set<string>();
  const clock = new ManualClock('2026-12-18T03:00:00.000Z');
  const build = (houseText = 'Start here', quotaBytes = QUOTA) =>
    createWorkshopService({
      uow,
      store,
      ids,
      clock,
      quotaBytes,
      brands: { brandExists: ({ brandId }) => Promise.resolve(known.has(brandId)) },
      archiver: createZipArchiver(),
      house: [house(houseText)],
    });

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'workshop-'));
    db = createDatabase({
      connectionString: appUrl,
      applicationName: 'content-workshop-tests',
      maxConnections: 6,
      connectionTimeoutMs: 5_000,
      idleTimeoutMs: 1_000,
      statementTimeoutMs: 10_000,
      lockTimeoutMs: 5_000,
      idleInTransactionTimeoutMs: 10_000,
      tls: 'disabled',
    });
    uow = createKyselyContentUnitOfWork({ db, ids, clock });
    store = createFileMediaStore(root);
    workshop = build();
  });
  afterAll(async () => {
    await db.destroy();
    rmSync(root, { recursive: true, force: true });
  });

  async function brand(tenantId: TenantId = ids.next<'TenantId'>()): Promise<BrandRef> {
    const brandId = ids.next<'BrandId'>();
    await withClient(adminUrl, async (client) => {
      await client.query(
        'INSERT INTO core.tenants (id, slug, name) VALUES ($1, $2, $2) ON CONFLICT DO NOTHING',
        [tenantId, `ws-${randomBytes(5).toString('hex')}`],
      );
      await client.query(
        'INSERT INTO brand_brain.brands (id, tenant_id, name) VALUES ($1, $2, $3)',
        [brandId, tenantId, `Brand ${brandId}`],
      );
    });
    known.add(brandId);
    return { tenantId, brandId };
  }
  beforeEach(async () => {
    ref = await brand();
  });

  const save = (path: string, text: string, of = ref, service = workshop) => {
    const bytes = Buffer.from(text);
    return service.save({
      ...of,
      actor: WORKER,
      path,
      body: chunks(bytes),
      expectedSha256: shaOf(bytes),
    });
  };
  const stored = (of = ref) =>
    readdirSync(root, { recursive: true, withFileTypes: true }).filter(
      (entry) => entry.isFile() && entry.parentPath.includes(of.brandId),
    ).length;

  it('gives out the house studio and the brand’s files as one folder', async () => {
    value(await save('worlds/receipt.js', 'W.receipt'));
    value(await save('STANDARD.md', 'The standard'));
    const described = value(await workshop.describe(ref));
    expect(described.files.map(({ path }) => path)).toEqual(['STANDARD.md', 'worlds/receipt.js']);
    expect(described.byteSize).toBe('Start hereThe standardW.receipt'.length);

    const archive = value(await workshop.open({ ...ref, actor: WORKER }));
    const zip = await collect(archive.body);
    expect(zip.length).toBe(archive.byteSize);
    expect(archive.version).toBe(described.version);
    for (const part of ['guide/START.md', 'Start here', 'STANDARD.md', 'The standard']) {
      expect(Buffer.from(zip).includes(part)).toBe(true);
    }
    const { rows } = await withClient(adminUrl, (client) =>
      client.query<{ action: string }>(
        `SELECT action FROM core.audit_events WHERE tenant_id = $1 ORDER BY occurred_at, id`,
        [ref.tenantId],
      ),
    );
    expect(rows.map(({ action }) => action)).toEqual([
      'content.workshop_file_saved',
      'content.workshop_file_saved',
      'content.workshop_downloaded',
    ]);
  });

  it('leaves out the files a worker already keeps, and lists every file of the folder', async () => {
    value(await save('STANDARD.md', 'The standard'));
    value(await save('worlds/receipt.js', 'W.receipt'));
    const listOf = (zip: Uint8Array) =>
      JSON.parse(/\{"version":.*?\]\}/s.exec(Buffer.from(zip).toString('latin1'))?.[0] ?? '{}') as {
        version: string;
        files: { path: string; sha256: string; byteSize: number }[];
      };
    const whole = value(await workshop.open({ ...ref, actor: WORKER }));
    const wholeZip = await collect(whole.body);
    const kept = new Set([shaOf(Buffer.from('Start here')), shaOf(Buffer.from('The standard'))]);
    const part = value(await workshop.open({ ...ref, actor: WORKER, have: kept }));
    const partZip = await collect(part.body);
    expect(partZip.length).toBe(part.byteSize);
    expect(part.byteSize).toBeLessThan(whole.byteSize);
    expect(part.version).toBe(whole.version);
    const text = Buffer.from(partZip);
    expect(text.includes('W.receipt')).toBe(true);
    for (const gone of ['Start here', 'The standard']) expect(text.includes(gone)).toBe(false);
    // the list names every file, those left out included, the same in both
    const list = listOf(partZip);
    expect(list).toEqual(listOf(wholeZip));
    expect(list.version).toBe(whole.version);
    expect(list.files.map(({ path }) => path).sort()).toEqual([
      'STANDARD.md',
      'guide/START.md',
      'worlds/receipt.js',
    ]);
    expect(list.files.find(({ path }) => path === 'STANDARD.md')).toEqual({
      path: 'STANDARD.md',
      sha256: shaOf(Buffer.from('The standard')),
      byteSize: 'The standard'.length,
    });
  });

  it('has the same version only for the same folder', async () => {
    const version = async (service = workshop) => value(await service.describe(ref)).version;
    const empty = await version();
    value(await save('STANDARD.md', 'one'));
    const one = await version();
    value(await save('STANDARD.md', 'two'));
    const two = await version();
    expect(new Set([empty, one, two, await version(build('A better guide'))]).size).toBe(4);
    value(await save('STANDARD.md', 'one'));
    expect(await version()).toBe(one);
  });

  it('puts a file over the one that was there and keeps no old bytes', async () => {
    const first = value(await save('pictures/library.json', '{}'));
    expect(value(await save('pictures/library.json', '{}'))).toEqual(first);
    const second = value(await save('pictures/library.json', '{"a":1}'));
    expect(second.id).not.toBe(first.id);
    expect(value(await workshop.describe(ref)).files).toMatchObject([
      { path: 'pictures/library.json', byteSize: 7 },
    ]);
    expect(stored()).toBe(1);
  });

  it('takes only the bytes the upload was made for, in a place of the brand', async () => {
    const wrong = await workshop.save({
      ...ref,
      actor: WORKER,
      path: 'a.md',
      body: chunks(Buffer.from('other')),
      expectedSha256: shaOf(Buffer.from('a')),
    });
    expect(problem(wrong)).toEqual(['VALIDATION_FAILED', undefined]);
    expect(problem(await save('engine/film.mjs', 'x'))).toEqual([
      'VALIDATION_FAILED',
      'path_reserved',
    ]);
    expect(stored()).toBe(0);
  });

  it('counts with the media library against the storage of the workspace', async () => {
    const other = await brand(ref.tenantId);
    value(await save('a.txt', 'x'.repeat(QUOTA - 10)));
    expect(problem(await save('b.txt', 'x'.repeat(11), other))).toEqual([
      'CONFLICT',
      'storage_quota_reached',
    ]);
    // A replaced file frees its own room.
    value(await save('a.txt', 'y'.repeat(QUOTA)));
  });

  it('keeps one row when two workers save the same place at once', async () => {
    const saved = await Promise.all(['one', 'two', 'three'].map((text) => save('a.txt', text)));
    expect(saved.every(({ ok }) => ok)).toBe(true);
    expect(value(await workshop.describe(ref)).files).toHaveLength(1);
    expect(stored()).toBe(1);
  });

  it('never lets a worker send an older copy over another worker’s lines', async () => {
    const first = value(await save('STANDARD.md', 'one'));
    const replace = (text: string, replaces: string | null) => {
      const bytes = Buffer.from(text);
      return workshop.save({
        ...ref,
        actor: WORKER,
        path: 'STANDARD.md',
        body: chunks(bytes),
        expectedSha256: shaOf(bytes),
        replaces,
      });
    };
    // Two workers read "one"; the first to save wins, the second is told to read again.
    value(await replace('one two', first.sha256));
    expect(problem(await replace('one three', first.sha256))).toEqual([
      'CONFLICT',
      'workshop_file_changed',
    ]);
    expect(
      problem(await workshop.checkReplaces({ ...ref, path: 'STANDARD.md', replaces: null })),
    ).toEqual(['CONFLICT', 'workshop_file_changed']);
    const now = value(await workshop.read({ ...ref, path: 'STANDARD.md' }));
    expect(now.text).toBe('one two');
    value(await replace('one two three', now.sha256));
    // A new place is new only once.
    value(await workshop.checkReplaces({ ...ref, path: 'rules/a.mjs', replaces: null }));
    expect(value(await workshop.describe(ref)).files).toHaveLength(1);
  });

  it('reads back only the brand’s own text files', async () => {
    value(await save('pictures/hand.jpg', 'jpeg'));
    expect(problem(await workshop.read({ ...ref, path: 'pictures/hand.jpg' }))).toEqual([
      'VALIDATION_FAILED',
      'not_text',
    ]);
    expect(problem(await workshop.read({ ...ref, path: 'missing.md' }))[0]).toBe('NOT_FOUND');
    expect(problem(await workshop.read({ ...(await brand()), path: 'pictures/hand.jpg' }))[0]).toBe(
      'NOT_FOUND',
    );
  });

  it('leaves no bytes behind when the save fails', async () => {
    const failing: ContentUnitOfWork = {
      run: async (scope, work) => {
        await uow.run(scope, work);
        throw new Error('the commit was lost');
      },
    };
    const broken = createWorkshopService({
      uow: failing,
      store,
      ids,
      clock,
      quotaBytes: QUOTA,
      brands: { brandExists: () => Promise.resolve(true) },
      archiver: createZipArchiver(),
      house: [],
    });
    await expect(save('a.txt', 'x', ref, broken)).rejects.toThrow('the commit was lost');
    expect(stored()).toBe(0);
  });

  it('fails the download instead of sending a folder with a hole', async () => {
    value(await save('a.txt', 'x'));
    const open = vi.spyOn(store, 'open').mockResolvedValue(undefined);
    const archive = value(await workshop.open({ ...ref, actor: WORKER }));
    await expect(collect(archive.body)).rejects.toThrow('is missing');
    open.mockRestore();
  });

  it('says which files are lost before sending a byte, and takes them back when saved again', async () => {
    value(await save('a.txt', 'x'));
    value(await save('b.txt', 'y'));
    const lost = readdirSync(root, { recursive: true, withFileTypes: true }).find(
      (entry) => entry.isFile() && entry.parentPath.includes(ref.brandId),
    );
    if (lost === undefined) throw new Error('nothing stored');
    rmSync(join(lost.parentPath, lost.name));
    const refused = await workshop.open({ ...ref, actor: WORKER });
    expect(problem(refused)).toEqual(['INTERNAL', 'workshop_files_missing']);
    expect(refused.ok ? [] : refused.error.details?.['paths']).toHaveLength(1);
    value(await save('a.txt', 'x'));
    value(await save('b.txt', 'y'));
    expect(stored()).toBe(2);
    const archive = value(await workshop.open({ ...ref, actor: WORKER }));
    expect((await collect(archive.body)).length).toBe(archive.byteSize);
  });

  it('shows no brand anything of another, nor an unknown one', async () => {
    value(await save('a.txt', 'x'));
    for (const other of [await brand(), await brand(ref.tenantId)]) {
      expect(value(await workshop.describe(other)).files).toEqual([]);
    }
    const unknown = { ...ref, brandId: ids.next<'BrandId'>() };
    for (const result of [
      await workshop.describe(unknown),
      await workshop.open({ ...unknown, actor: WORKER }),
      await save('a.txt', 'x', unknown),
    ]) {
      expect(problem(result)).toEqual(['NOT_FOUND', undefined]);
    }
  });
});
