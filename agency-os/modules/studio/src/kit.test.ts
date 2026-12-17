import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { studioKit } from './kit.js';

const textOf = async (body: AsyncIterable<Uint8Array>) => {
  const chunks: Uint8Array[] = [];
  for await (const chunk of body) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
};

describe('the house studio', () => {
  it('holds the guide, the engine and the tools, and no built program', () => {
    const paths = studioKit().map(({ path }) => path);
    for (const path of [
      'guide/START.md',
      'guide/IDEAS.md',
      'guide/CRAFT.md',
      'guide/LESSONS.md',
      'guide/REVIEW.md',
      'engine/film.mjs',
      'engine/stage.js',
      'engine/tools/bodycheck.swift',
    ]) {
      expect(paths).toContain(path);
    }
    expect(paths.every((path) => /^(guide|engine)\/[A-Za-z0-9./-]+$/.test(path))).toBe(true);
    expect(paths.some((path) => path.includes('/bin/'))).toBe(false);
  });

  it('names no file in its guide that it does not hold or the brand does not bring', async () => {
    const files = studioKit();
    const paths = new Set(files.map(({ path }) => path));
    for (const file of files.filter(({ path }) => path.endsWith('.md'))) {
      for (const [, named] of (await textOf(file.open())).matchAll(
        /`(?:node )?((?:guide|engine)\/[\w./-]+\.\w+)/g,
      )) {
        expect(paths, `${file.path} names ${String(named)}`).toContain(named);
      }
    }
  });

  it('describes each file by its bytes and leaves out what was built here', async () => {
    const root = mkdtempSync(join(tmpdir(), 'studio-'));
    mkdirSync(join(root, 'engine/bin'), { recursive: true });
    writeFileSync(join(root, 'engine/a.mjs'), 'abc');
    writeFileSync(join(root, 'engine/bin/a'), 'built');
    const [file, ...others] = studioKit(root);
    expect(others).toEqual([]);
    expect(file).toMatchObject({
      path: 'engine/a.mjs',
      byteSize: 3,
      sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    });
    expect(file && (await textOf(file.open()))).toBe('abc');
  });
});
