import { AppError, err, ok } from '@agency-os/kernel';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, openAsBlob } from 'node:fs';
import { mkdir, open, rename, rm, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { AssetRef, MediaStore } from '../application/media-ports.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const isMissing = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && error.code === 'ENOENT';

/**
 * The media library on a private disk (ADR 0053 §2). Paths are made of checked ids, never of a
 * name someone sent, so no request can reach another file. Directories are 0700 and files 0600.
 */
export function createFileMediaStore(root: string): MediaStore {
  function pathOf(ref: AssetRef): string {
    const parts = [ref.tenantId, ref.brandId, ref.assetId];
    if (!parts.every((part) => UUID.test(part))) throw new Error('Invalid media key');
    return join(root, ...parts);
  }

  async function existing(ref: AssetRef): Promise<string | undefined> {
    const path = pathOf(ref);
    try {
      await stat(path);
      return path;
    } catch (error) {
      if (isMissing(error)) return undefined;
      throw error;
    }
  }

  return {
    async stage(body, maxBytes) {
      const staging = join(root, '.staging');
      await mkdir(staging, { recursive: true, mode: 0o700 });
      const path = join(staging, randomUUID());
      const hash = createHash('sha256');
      let size = 0;
      const discard = () => rm(path, { force: true });
      const file = await open(path, 'wx', 0o600);
      let stored = false;
      try {
        for await (const chunk of body) {
          size += chunk.byteLength;
          if (size > maxBytes) break;
          hash.update(chunk);
          await file.writeFile(chunk);
        }
        await file.sync();
        stored = size > 0 && size <= maxBytes;
      } finally {
        await file.close();
        if (!stored) await discard();
      }
      if (!stored) {
        return err(
          new AppError(
            'VALIDATION_FAILED',
            size === 0 ? 'The file is empty' : 'The file is too large',
            { details: { field: 'file' } },
          ),
        );
      }
      return ok({
        size,
        sha256: hash.digest('hex'),
        async read(offset, length) {
          const handle = await open(path, 'r');
          try {
            const buffer = Buffer.alloc(length);
            const { bytesRead } = await handle.read(buffer, 0, length, offset);
            return buffer.subarray(0, bytesRead);
          } finally {
            await handle.close();
          }
        },
        async commit(ref) {
          const target = pathOf(ref);
          await mkdir(dirname(target), { recursive: true, mode: 0o700 });
          await rename(path, target);
        },
        discard,
      });
    },

    async open(ref, range) {
      const path = await existing(ref);
      return path === undefined ? undefined : createReadStream(path, range);
    },

    async blob(ref) {
      const path = await existing(ref);
      return path === undefined ? undefined : openAsBlob(path);
    },

    remove: (ref) => rm(pathOf(ref), { force: true }),
  };
}
