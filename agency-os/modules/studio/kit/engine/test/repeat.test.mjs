import { test } from 'node:test';
import assert from 'node:assert/strict';
import { repeatOf } from '../repeat.mjs';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const posts = [
  { id: '03-eight-am', facts: ['open-8', 'place'] },
  { id: '04-give-nails', facts: ['gift-1000', 'place'] },
  { id: 'x-new', facts: ['gift-1000', 'service-lash'] },
];

test('facts said by earlier pieces taken together are a repeat, whatever the occasion', () => {
  assert.deepEqual(repeatOf(['gift-1000', 'open-8', 'place'], posts.slice(0, 2)).fresh, []);
});

test('one fact nobody said makes the offer new', () => {
  assert.deepEqual(repeatOf(['gift-1000', 'service-lash'], posts.slice(0, 2)).fresh, [
    'service-lash',
  ]);
});

test('a fix leaves itself out', () => {
  assert.deepEqual(repeatOf(['service-lash'], posts, 'x-new').fresh, ['service-lash']);
  assert.deepEqual(repeatOf(['service-lash'], posts).fresh, []);
});
test('a workshop with no posts yet, reached through a link, says every fact is new', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'repeat-'))),
    link = root + '-link';
  fs.mkdirSync(path.join(root, 'engine'));
  fs.copyFileSync(
    fileURLToPath(new URL('../repeat.mjs', import.meta.url)),
    path.join(root, 'engine/repeat.mjs'),
  );
  fs.symlinkSync(root, link);
  const out = execFileSync(process.execPath, [path.join(link, 'engine/repeat.mjs'), 'art-1200']);
  assert.match(out.toString(), /NEW {6}art-1200/);
  fs.rmSync(link);
  fs.rmSync(root, { recursive: true });
});
test('an earlier try of the same order is left out with --item', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'repeat-')));
  fs.mkdirSync(path.join(root, 'engine'));
  fs.mkdirSync(path.join(root, 'posts'));
  fs.copyFileSync(
    fileURLToPath(new URL('../repeat.mjs', import.meta.url)),
    path.join(root, 'engine/repeat.mjs'),
  );
  fs.writeFileSync(
    path.join(root, 'posts/abc.json'),
    JSON.stringify({ id: 'abc', facts: ['art-1200'] }),
  );
  const run = (...a) => {
    try {
      return execFileSync(process.execPath, [
        path.join(root, 'engine/repeat.mjs'),
        ...a,
      ]).toString();
    } catch (e) {
      return e.stdout.toString();
    }
  };
  assert.match(run('art-1200'), /REPEAT/);
  assert.match(run('art-1200', '--item', 'abc'), /NEW/);
  fs.rmSync(root, { recursive: true });
});

test('a piece with no fact but the place makes no offer, so it is never a repeat', () => {
  const r = repeatOf(['place'], posts);
  assert.equal(r.offer, false);
  assert.deepEqual(repeatOf([], posts).offer, false);
  assert.equal(repeatOf(['gift-1000'], posts).offer, true);
});

test('the command lets a work order with no fact through', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'repeat-')));
  fs.mkdirSync(path.join(root, 'engine'));
  fs.mkdirSync(path.join(root, 'posts'));
  fs.writeFileSync(path.join(root, 'posts/a.json'), JSON.stringify({ id: 'a', facts: ['place'] }));
  fs.copyFileSync(
    fileURLToPath(new URL('../repeat.mjs', import.meta.url)),
    path.join(root, 'engine/repeat.mjs'),
  );
  for (const args of [
    ['place', '--item', 'x'],
    ['--item', 'x'],
  ]) {
    const out = execFileSync(process.execPath, [path.join(root, 'engine/repeat.mjs'), ...args]);
    assert.match(out.toString(), /^NO OFFER/);
  }
});

test('a refused piece, never shown to anybody, said nothing', () => {
  const refused = [{ id: 'r', facts: ['gel-750', 'place'], refused: 'founder, 18 Dec 2026' }];
  assert.deepEqual(repeatOf(['gel-750'], refused).fresh, ['gel-750']);
  assert.deepEqual(repeatOf(['gel-750'], [{ id: 'k', facts: ['gel-750'] }]).fresh, []);
});
