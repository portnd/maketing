import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ArchiveEntry } from '../application/media-ports.js';
import { createZipArchiver } from './zip-archiver.js';

const archiver = createZipArchiver();

const entry = (name: string, ...parts: string[]): ArchiveEntry => ({
  name,
  byteSize: Buffer.byteLength(parts.join('')),
  open: () =>
    Promise.resolve(
      (async function* () {
        for (const part of parts) yield await Promise.resolve(Buffer.from(part));
      })(),
    ),
});

async function bytesOf(entries: readonly ArchiveEntry[]): Promise<Buffer> {
  const packed = archiver.archive(entries);
  const chunks: Uint8Array[] = [];
  for await (const chunk of packed.body) chunks.push(chunk);
  const bytes = Buffer.concat(chunks);
  expect(bytes.length).toBe(packed.byteSize);
  return bytes;
}

describe('createZipArchiver', () => {
  it('makes a file the system unzip checks and opens', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'zip-'));
    try {
      const file = join(folder, 'set.zip');
      writeFileSync(
        file,
        await bytesOf([
          entry('clip-1.mp4', 'first ', 'second'),
          entry('empty.txt'),
          entry('caption.txt', 'ทำเล็บเจล\n\n#เล็บ'),
        ]),
      );
      execFileSync('unzip', ['-tq', file]);
      execFileSync('unzip', ['-q', file, '-d', folder]);
      expect(readFileSync(join(folder, 'clip-1.mp4'), 'utf8')).toBe('first second');
      expect(readFileSync(join(folder, 'empty.txt'), 'utf8')).toBe('');
      expect(readFileSync(join(folder, 'caption.txt'), 'utf8')).toBe('ทำเล็บเจล\n\n#เล็บ');
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it('is the same file each time, also when empty', async () => {
    const entries = [entry('a.jpg', 'a')];
    expect(await bytesOf(entries)).toEqual(await bytesOf(entries));
    expect(await bytesOf([])).toHaveLength(22);
  });

  it('stops when a file is not as long as promised, and refuses what ZIP cannot hold', async () => {
    await expect(bytesOf([{ ...entry('a.jpg', 'abc'), byteSize: 2 }])).rejects.toThrow('size');
    expect(() => archiver.archive([{ ...entry('big.mp4'), byteSize: 2 ** 32 }])).toThrow(
      'Too large',
    );
  });
});
