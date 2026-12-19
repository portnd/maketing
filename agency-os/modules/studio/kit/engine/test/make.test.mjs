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

test('the counts come from the flags, three feed pictures and two stories unless told', () => {
  assert.deepEqual(counts([]), { feed: 3, story: 2 });
  assert.deepEqual(counts(['x.json', '--feed', '1', '--stories', '4']), { feed: 1, story: 4 });
});
