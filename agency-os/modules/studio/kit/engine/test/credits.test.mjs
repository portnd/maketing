import test from 'node:test';
import assert from 'node:assert/strict';
import { credits, listed, picturesOf } from '../credits.mjs';
const lib = {
    a: {
      kind: 'stock',
      page: 'https://x/a',
      photographer: '@p',
      licence: 'L',
      licenceChecked: 'd',
    },
    b: { kind: 'work', source: 'the shop' },
    c: { kind: 'stock' },
  },
  songs = { 1: { title: 'S', by: 'T', bpm: 100, licence: 'M' } };
test('each picture is listed once with every post that uses it', () => {
  const out = credits(
    [
      { id: '01-x', pictures: ['a', 'a', 'b'], music: '1' },
      { id: '02-y', pictures: ['a'], music: '1' },
      { id: '01a28859-c78a', pictures: ['b'], music: '1' },
    ],
    lib,
    songs,
  );
  assert.ok(out.includes('| a | 01, 02 | stock | @p https://x/a (L, checked d) |'));
  assert.ok(out.includes('| b | 01, 01a28859-c78a | work | the shop |'));
  assert.ok(out.includes('| 02-y | S | T | 100 | M |'));
});
test('a picture without a source, an unknown picture or an unknown song stops the list', () => {
  for (const p of [
    { pictures: ['c'], music: '1' },
    { pictures: ['z'], music: '1' },
    { pictures: ['a'], music: '9' },
  ])
    assert.throws(() => credits([{ id: '01-x', ...p }], lib, songs));
});
test('the picture list is read from a world file', () => {
  assert.deepEqual(listed("x, pictures: ['a', 'b-c'], beats: 3"), ['a', 'b-c']);
  assert.throws(() => listed('beats: 3'));
});

test('a house-look post names its pictures in its own cut, with no world file to read', () => {
  const none = () => assert.fail('no world file is read');
  assert.deepEqual(
    picturesOf(
      { world: 'cut', cut: [{ pic: 'a' }, { pic: 'b' }, { pic: 'a' }, { scene: 'sign' }] },
      none,
    ),
    ['a', 'b'],
  );
  // a doodle room names its sitter in pic and its wall print in print
  assert.deepEqual(
    picturesOf(
      {
        world: 'doodle',
        cut: [
          { scene: 'room', pic: 's', print: 'h' },
          { scene: 'print', pic: 'h' },
          { scene: 'sign' },
        ],
      },
      none,
    ),
    ['s', 'h'],
  );
  assert.deepEqual(
    picturesOf({ world: 'w' }, () => "pictures: ['x']"),
    ['x'],
  );
  assert.deepEqual(picturesOf({ scenes: [{ picture: 'p', close: { picture: 'q' } }] }, none), [
    'p',
    'q',
  ]);
});
