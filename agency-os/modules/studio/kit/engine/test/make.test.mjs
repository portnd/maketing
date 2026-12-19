import test from 'node:test';
import assert from 'node:assert/strict';
import { choose, counts } from '../make.mjs';

const lib = {
  arms: { kind: 'stock' },
  'real-hand': { kind: 'work' },
  'hand-melon': { kind: 'found' },
  hairbow: { kind: 'stock' },
};
// worry-answer as film.mjs reports it: a feed picture of every page, a story of every page before and after its
// cut closer, one of the close, one of the sign
const stills = {
  'feed-1': { place: 0, scene: 'page', pic: 'arms' },
  'feed-2': { place: 1, scene: 'page', pic: 'real-hand' },
  'feed-3': { place: 2, scene: 'page', pic: 'hand-melon' },
  'feed-4': { place: 4, scene: 'page', pic: 'hairbow' },
  'story-1': { place: 0, scene: 'page', pic: 'arms' },
  'story-2': { place: 0, scene: 'page', pic: 'arms' },
  'story-3': { place: 1, scene: 'page', pic: 'real-hand' },
  'story-4': { place: 1, scene: 'page', pic: 'real-hand' },
  'story-5': { place: 2, scene: 'page', pic: 'hand-melon' },
  'story-6': { place: 3, scene: 'close', pic: 'hand-melon' },
  'story-7': { place: 4, scene: 'page', pic: 'hairbow' },
  'story-8': { place: 4, scene: 'page', pic: 'hairbow' },
  'story-9': { place: 5, scene: 'sign', pic: null },
};

test("the shop's own work, the offer and the opening are handed in, each kind in the film's order", () => {
  assert.deepEqual(choose(stills, lib), {
    feed: ['feed-1', 'feed-2', 'feed-4'],
    // of a page, its first still: the whole page, never a cut closer that may end on a face
    story: ['story-3', 'story-7'],
  });
});

test('a piece without the shop work hands in the offer and the opening, and never the sign before a page', () => {
  const found = { ...lib, 'real-hand': { kind: 'found' } };
  assert.deepEqual(choose(stills, found, { feed: 2, story: 3 }), {
    feed: ['feed-1', 'feed-4'],
    // one of every page before a second of any
    story: ['story-1', 'story-3', 'story-7'],
  });
});

test('asking for more than there are gives every one, the sign last', () => {
  const few = { 'story-1': stills['story-1'], 'story-2': stills['story-9'] };
  assert.deepEqual(choose(few, lib, { feed: 3, story: 5 }), {
    feed: [],
    story: ['story-1', 'story-2'],
  });
});

test('the offer is the page whose words carry its price, and the page after it says what that buys', () => {
  // question-turn as film.mjs reported it on 19 Dec 2026: "Send a pic." stood last before the sign
  const st = (place, scene, pic) => ({ place, scene, pic }),
    qt = {
      'feed-1': st(0, 'page', 'noir'),
      'feed-2': st(1, 'page', 'sweater-lift'),
      'feed-3': st(2, 'page', 'hairbow'),
      'feed-4': st(3, 'page', 'modside'),
      'feed-5': st(5, 'page', 'real-hand'),
      'story-1': st(0, 'page', 'noir'),
      'story-2': st(0, 'page', 'noir'),
      'story-3': st(1, 'page', 'sweater-lift'),
      'story-4': st(2, 'page', 'hairbow'),
      'story-5': st(2, 'page', 'hairbow'),
      'story-6': st(3, 'page', 'modside'),
      'story-7': st(4, 'close', 'modside'),
      'story-8': st(5, 'page', 'real-hand'),
      'story-9': st(5, 'page', 'real-hand'),
      'story-10': st(6, 'close', 'real-hand'),
      'story-11': st(7, 'sign', null),
    },
    says = [
      'Full art? nah. อยากมีลาย แต่ไม่อยากเยอะ',
      'Just two.  ลาย 1–2 นิ้ว',
      'How much?  เพ้นท์ลาย 1–2 นิ้ว 1,200 บาท',
      'All in.  รวมล้างสีเก่า เตรียมเล็บ Care Gel ไม่มีบวกเพิ่ม',
      '',
      'Send a pic.  มีลายที่ชอบ ส่งรูปมาทาง LINE',
      '',
    ];
  assert.deepEqual(choose(qt, lib, { feed: 3, story: 2 }, says), {
    feed: ['feed-3', 'feed-4', 'feed-5'],
    story: ['story-4', 'story-6'],
  });
  // a close never stands for its page, even of the shop's own work
  assert.ok(!choose(qt, lib, { feed: 0, story: 6 }, says).story.includes('story-10'));
});

test('the counts come from the flags, three feed pictures and two stories unless told', () => {
  assert.deepEqual(counts([]), { feed: 3, story: 2 });
  assert.deepEqual(counts(['x.json', '--feed', '1', '--stories', '4']), { feed: 1, story: 4 });
});

test("a grid page is found as the shop's work by any picture of its cells", () => {
  const grid = {
    'feed-1': { place: 0, scene: 'page', pic: 'arms', pics: ['arms'] },
    'feed-2': { place: 1, scene: 'page', pic: 'hairbow', pics: ['hairbow', 'real-hand'] },
    'feed-3': { place: 2, scene: 'page', pic: 'hand-melon', pics: ['hand-melon'] },
    'feed-4': { place: 3, scene: 'sign', pic: null },
  };
  // the offer is the last page, the work page is the one whose second cell holds the shop's hand
  assert.deepEqual(choose(grid, lib, { feed: 2, story: 0 }).feed, ['feed-2', 'feed-3']);
  const without = { ...grid, 'feed-2': { ...grid['feed-2'], pics: ['hairbow'] } };
  assert.deepEqual(choose(without, lib, { feed: 2, story: 0 }).feed, ['feed-1', 'feed-3']);
});
