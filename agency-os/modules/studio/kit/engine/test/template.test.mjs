import test from 'node:test';
import assert from 'node:assert/strict';
import { fill, limits, choicesAt, lockPlaces, ownWords } from '../template.mjs';

const t = {
  name: 'worry-answer',
  approved: 'founder, 19 Dec 2026',
  music: '983',
  format: 'A2 cut',
  look: { ground: '#89ddfa' },
  cut: [
    { scene: 'page', beats: 9, pic: 'arms', head: 'Extras?', line: 'ล้างสีเก่า ต้องจ่ายเพิ่มไหม' },
    { scene: 'page', beats: 8, pic: 'hand-melon', head: 'Any color', line: 'เลือกได้ทุกสี' },
    { scene: 'close', beats: 6, pic: 'hand-melon', at: [650, 900], line: 'ผสมสีได้' },
    { scene: 'page', beats: 10, pic: 'hairbow', head: 'Extras', accent: 'none.', line: '750 บาท' },
    { scene: 'sign', beats: 11 },
  ],
  choices: { 1: [{ pic: 'real-hand', spot: 1, close: { at: [600, 500] } }] },
};
const base = {
  template: 'worry-answer',
  id: 'p1',
  job: 'ทัก LINE',
  facts: ['gel-750', 'place'],
  caption: 'x',
  cut: [
    { head: 'Pricey?', line: 'ราคารวมแล้ว' },
    { head: 'Any hue', line: 'ทุกสี' },
    { line: 'ผสมได้' },
    { head: 'Extras', accent: 'zero.', line: '750 บาท' },
    {},
  ],
};

test('a filled template keeps the approved order, beats, song and placements, and takes the new words', () => {
  const { post, faults } = fill(t, base);
  assert.equal(faults, undefined);
  assert.deepEqual(
    post.cut.map((c) => [c.scene, c.beats, c.pic]),
    t.cut.map((c) => [c.scene, c.beats, c.pic]),
  );
  assert.equal(post.cut[0].head, 'Pricey?');
  assert.equal(post.cut[3].accent, 'zero.');
  assert.deepEqual(post.cut[2].at, [650, 900]);
  assert.equal(post.music, '983');
  assert.equal(post.world, 'cut');
  assert.equal(post.template, 'worry-answer');
});

test('words longer than the place was proven for are refused, with the limit', () => {
  const f = structuredClone(base);
  f.cut[0].line = 'ล้างสีเก่าต้องจ่ายเพิ่มไหมคะ ถามก่อนนะ';
  const { faults } = fill(t, f);
  assert.ok(faults.some((x) => x.includes('place 0') && x.includes('at most')));
  // Thai marks above and below the line do not count as letters
  assert.equal(limits(t)[0].line, [...'ลางสเกา ตองจายเพมไหม'].length + 2);
});

test('a place that had words must get new ones, and one that had none gets none', () => {
  const f = structuredClone(base);
  delete f.cut[3].accent;
  f.cut[1].accent = 'wow.';
  const { faults } = fill(t, f);
  assert.ok(faults.some((x) => x.includes('place 3') && x.includes('accent')));
  assert.ok(faults.some((x) => x.includes('place 1') && x.includes('no accent')));
});

test('the structure cannot change: no place added or dropped, no beats or placement edited', () => {
  const f = structuredClone(base);
  f.cut.pop();
  assert.ok(fill(t, f).faults.some((x) => x.includes('5 places')));
  const g = structuredClone(base);
  g.cut[0].beats = 4;
  assert.ok(fill(t, g).faults.some((x) => x.includes('"beats" cannot change')));
});

test('a picture changes only for one proven in that place, and its close follows with the proven placement', () => {
  const f = structuredClone(base);
  f.cut[1].pic = 'real-hand';
  const { post } = fill(t, f);
  assert.equal(post.cut[1].pic, 'real-hand');
  assert.equal(post.cut[1].spot, 1);
  assert.equal(post.cut[2].pic, 'real-hand');
  assert.deepEqual(post.cut[2].at, [600, 500]);
  assert.equal(post.cut[1].close, undefined);
  const g = structuredClone(base);
  g.cut[0].pic = 'noir';
  assert.ok(
    fill(t, g).faults.some((x) => x.includes('"noir" was not proven') && x.includes('arms')),
  );
  assert.deepEqual(
    choicesAt(t, 1).map((x) => x.pic),
    ['hand-melon', 'real-hand'],
  );
});

test('a fill without the order id, job, facts or caption is refused', () => {
  const f = structuredClone(base);
  delete f.caption;
  assert.ok(fill(t, f).faults.some((x) => x.includes('"caption"')));
});

test('a template keeps the places its own words were given, and a fill carries them, a swapped picture dropping them', () => {
  const found = {
    feed: [
      { x: 700, flip: false, spot: 0, dy: 80 },
      { x: 540, flip: false, spot: 1, dy: 0 },
      null,
      null,
      null,
    ],
    story: [
      { x: 724, flip: true, spot: 4, dy: 0 },
      { x: 574, flip: false, spot: 0, dy: 0 },
      null,
      null,
      null,
    ],
  };
  const locked = lockPlaces(t, found);
  assert.deepEqual(locked.cut[0].place, { feed: found.feed[0], story: found.story[0] });
  assert.equal(locked.cut[4].place, undefined);
  // locking again replaces the places, never stacks them
  assert.deepEqual(lockPlaces(locked, { feed: [], story: [] }).cut[0].place, undefined);
  // the approved words fill the template as they are
  const own = fill(t, ownWords(t));
  assert.equal(own.faults, undefined);
  assert.equal(own.post.cut[3].accent, 'none.');
  const { post } = fill(locked, base);
  assert.deepEqual(post.cut[0].place, locked.cut[0].place);
  const f = structuredClone(base);
  f.cut[1].pic = 'real-hand';
  assert.equal(fill(locked, f).post.cut[1].place, undefined);
  // a fill cannot set a place
  const g = structuredClone(base);
  g.cut[0].place = { story: { x: 0 } };
  assert.ok(fill(locked, g).faults.some((x) => x.includes('"place" cannot change')));
});

test('a template of another house world fills a post of that world, and a cut template stays cut', () => {
  const doodle = {
    ...t,
    world: 'doodle',
    cut: [
      {
        scene: 'room',
        beats: 8,
        pic: 'sit',
        print: 'hand',
        head: 'Nails',
        accent: 'first.',
        line: 'แวะ',
      },
      { scene: 'sign', beats: 9, pic: 'sit' },
    ],
    choices: {},
  };
  const { post, faults } = fill(doodle, {
    ...base,
    cut: [{ head: 'Hands', accent: 'first.', line: 'มา' }, {}],
  });
  assert.equal(faults, undefined);
  assert.equal(post.world, 'doodle');
  assert.equal(post.cut[0].print, 'hand');
  assert.equal(fill(t, base).post.world, 'cut');
  // the sitter's place a lock keeps rides on the template like the cut's
  const locked = lockPlaces(doodle, { feed: [{ X: 0.3 }, { X: 0.3 }], story: [{ X: 0.35 }, null] });
  assert.deepEqual(locked.cut[0].place, { feed: { X: 0.3 }, story: { X: 0.35 } });
});
