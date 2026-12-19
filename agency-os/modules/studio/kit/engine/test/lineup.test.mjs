import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { everyFile, lineup, pageOf, pieces, spread } from '../lineup.mjs';

test('pictures are grouped by the piece they belong to', () => {
  const found = pieces(['03-a-b-feed-2.jpg', '03-a-b-feed-1.jpg', '03-a-b-story-1.jpg', 'x.png']);
  assert.deepEqual(found, {
    '03-a-b': { feed: ['03-a-b-feed-1.jpg', '03-a-b-feed-2.jpg'], story: ['03-a-b-story-1.jpg'] },
  });
});
test('a PNG beside its JPG counts once, and pages keep their own numbers', () => {
  const found = pieces([
    'look-A2-story-10.png',
    'look-A2-story-2.png',
    'n-feed-1.png',
    'n-feed-1.jpg',
  ]);
  assert.deepEqual(found, {
    'look-A2': { feed: [], story: ['look-A2-story-2.png', 'look-A2-story-10.png'] },
    n: { feed: ['n-feed-1.jpg'], story: [] },
  });
  assert.equal(pageOf('look-A2-story-10.png'), 'story-10.png');
});
test('a longer piece shows its first, its last and what lies between', () => {
  assert.deepEqual(spread([1, 2, 3, 4, 5], 3), [1, 3, 5]);
  assert.deepEqual(spread([1, 2], 3), [1, 2]);
  assert.deepEqual(spread([1, 2, 3], 1), [1]);
});
test('the new piece stands among three different reference ones, anywhere', () => {
  const at = new Set();
  for (let i = 0; i < 200; i++) {
    const who = Object.entries(lineup(['p', 'q', 'r', 's', 't']));
    assert.equal(who.length, 4);
    assert.equal(new Set(who.map(([, name]) => name)).size, 4);
    at.add(who.find(([, name]) => name === null)[0]);
  }
  assert.equal(at.size, 4);
  assert.deepEqual(Object.values(lineup([])), [null]);
});
test('the folder for the reviewer names nobody outside the key', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lineup-')),
    here = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  const put = (f, text = f) => {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), text);
  };
  for (const p of ['01-one', '02-two', '03-three'])
    for (const k of ['feed-1', 'feed-2', 'story-1']) put(`reference/${p}-${k}.jpg`);
  for (const k of ['feed-1', 'feed-2', 'story-1', 'story-2', 'story-3']) put(`out/10-new/${k}.jpg`);
  put('out/10-new/10-new.mp4', 'the new clip');
  put('reference/01-one.mp4', 'an old clip');
  put('brand.json', '{}');
  put('guide/REVIEW.md');
  for (const f of ['lineup.mjs', 'paths.mjs'])
    put(`engine/${f}`, fs.readFileSync(path.join(here, f)));
  const run = () =>
    execFileSync(process.execPath, [path.join(root, 'engine/lineup.mjs'), '10-new']).toString();
  const dir = path.join(root, run().trim());
  assert.equal(path.relative(root, dir), path.join('review', '1'));
  assert.equal(run().trim(), path.join('review', '2'));
  const key = JSON.parse(fs.readFileSync(path.join(dir, 'key.json'), 'utf8')),
    [letter] = Object.entries(key).find(([, name]) => name === 'THE NEW PIECE: 10-new');
  assert.equal(
    fs.readFileSync(path.join(dir, letter, 'feed-2.jpg'), 'utf8'),
    'out/10-new/feed-2.jpg',
  );
  assert.equal(fs.readFileSync(path.join(dir, letter, 'clip.mp4'), 'utf8'), 'the new clip');
  assert.doesNotMatch(fs.readFileSync(path.join(dir, 'sheet.html'), 'utf8'), /new|one|two|three/);
  // the key names every file of the new piece for part two, the stories the blind sheet left out included; nothing
  // beside the sheet copies them, so the new piece cannot be matched before the key is open
  assert.deepEqual(
    [...key.files].sort(),
    ['10-new.mp4', 'feed-1.jpg', 'feed-2.jpg', 'story-1.jpg', 'story-2.jpg', 'story-3.jpg'].map(
      (f) => path.join('..', '..', 'out', '10-new', f),
    ),
  );
  for (const f of key.files) assert.ok(fs.existsSync(path.join(dir, f)), f);
  assert.ok(!fs.existsSync(path.join(dir, 'all')));
  // a piece made from scratch is judged blind first; one from a founder-approved template says so, by name only
  assert.ok(!fs.existsSync(path.join(dir, 'template.txt')));
  put('posts/10-new.json', JSON.stringify({ id: '10-new', template: 'worry-answer' }));
  const third = path.join(root, run().trim());
  assert.equal(fs.readFileSync(path.join(third, 'template.txt'), 'utf8'), 'worry-answer\n');
  // stills set aside in out/<id>/extra/ are not handed in and not judged
  put('out/10-new/extra/story-9.jpg');
  const fourth = JSON.parse(fs.readFileSync(path.join(root, run().trim(), 'key.json'), 'utf8'));
  assert.equal(fourth.files.length, 6);
  fs.rmSync(root, { recursive: true });
});

test('every file a client would get: the clip and each picture, a JPG standing for its PNG', () => {
  assert.deepEqual(
    everyFile(['feed-1.png', 'feed-1.jpg', 'story-2.png', 'x.mp4', 'report.json', 'caption.txt']),
    ['feed-1.jpg', 'story-2.png', 'x.mp4'],
  );
});
