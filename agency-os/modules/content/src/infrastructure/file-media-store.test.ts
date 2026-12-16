import { uuidV7Generator } from '@agency-os/kernel';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { chunks, collect } from '../../test/media-files.js';
import type { AssetRef, MediaStore } from '../application/media-ports.js';
import { createFileMediaStore } from './file-media-store.js';

const ids = uuidV7Generator;
const BYTES = Buffer.from('0123456789abcdef');

describe('file media store', () => {
  let root: string;
  let store: MediaStore;
  let ref: AssetRef;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'media-store-'));
    store = createFileMediaStore(root);
    ref = { tenantId: ids.next(), brandId: ids.next(), assetId: ids.next() };
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  const staged = () => readdirSync(join(root, '.staging'));
  async function stage(bytes = BYTES, max = 100) {
    const result = await store.stage(chunks(bytes), max);
    if (!result.ok) throw result.error;
    return result.value;
  }

  it('hashes, reads, commits and serves a file, privately', async () => {
    const file = await stage();
    expect(file.size).toBe(16);
    expect(file.sha256).toBe(createHash('sha256').update(BYTES).digest('hex'));
    expect((await file.read(10, 100)).toString()).toBe('abcdef');

    await file.commit(ref);
    await file.discard();
    expect(staged()).toEqual([]);
    const path = join(root, ref.tenantId, ref.brandId, ref.assetId);
    expect(statSync(path).mode & 0o777).toBe(0o600);

    const whole = await store.open(ref);
    expect(whole && (await collect(whole))).toEqual(BYTES);
    const part = await store.open(ref, { start: 4, end: 7 });
    expect(part && (await collect(part)).toString()).toBe('4567');
  });

  it('removes a file, and says when there is none', async () => {
    await (await stage()).commit(ref);
    await store.remove(ref);
    await store.remove(ref);
    expect(await store.open(ref)).toBeUndefined();
  });

  it('leaves nothing behind when a file is discarded, empty, too large or cut off', async () => {
    const file = await stage();
    await file.discard();
    expect(staged()).toEqual([]);

    const empty = await store.stage(chunks(Buffer.alloc(0)), 100);
    expect(!empty.ok && empty.error.message).toBe('The file is empty');
    const large = await store.stage(chunks(BYTES), 15);
    expect(!large.ok && large.error.message).toBe('The file is too large');
    // eslint-disable-next-line @typescript-eslint/require-await -- a body that breaks half way
    async function* broken(): AsyncGenerator<Uint8Array> {
      yield BYTES;
      throw new Error('connection lost');
    }
    await expect(store.stage(broken(), 100)).rejects.toThrow('connection lost');
    expect(staged()).toEqual([]);
  });

  it('never leaves its folder, and reports a broken disk', async () => {
    const file = await stage();
    const escape = { ...ref, assetId: '../../outside' as AssetRef['assetId'] };
    await expect(file.commit(escape)).rejects.toThrow('Invalid media key');
    await expect(store.open(escape)).rejects.toThrow('Invalid media key');
    expect(existsSync(join(root, '..', 'outside'))).toBe(false);

    const notAFolder = createFileMediaStore(join(root, '.staging', staged()[0] ?? ''));
    await expect(notAFolder.open(ref)).rejects.toThrow('ENOTDIR');
  });
});
