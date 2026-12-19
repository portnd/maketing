import test from 'node:test';
import assert from 'node:assert/strict';
import { checkFilm, checkSeen } from '../seen.mjs';
import { HOUSE_WORLDS } from '../house.mjs';
import { checkWords } from '../check.mjs';
test("a film needs a licensed song, 15 to 34 seconds, five frames and the brand's work", () => {
  const songs = {
      1: { title: 's', licence: 'x', licenceChecked: 'd', bpm: 120 },
      2: { title: 't', bpm: 120 },
    },
    lib = { n: { nails: true }, r: { kind: 'shop' } },
    ok = { beats: 32, keys: [1, 2, 3, 4, 5], pictures: ['n'] };
  assert.deepEqual(checkFilm({ music: '1' }, ok, lib, songs), []);
  assert.ok(checkFilm({ music: '2' }, ok, lib, songs)[0].includes('licence'));
  assert.ok(checkFilm({ music: '9' }, ok, lib, songs)[0].includes('no song'));
  // pictures only: no song or scenes asked for, the product still is
  assert.deepEqual(checkFilm({ stills: true }, { pictures: ok.pictures }, lib, songs), []);
  assert.ok(checkFilm({ stills: true }, { pictures: [] }, lib, songs)[0].includes('no picture'));
  assert.equal(
    checkFilm({ music: '1' }, { beats: 10, keys: [1], pictures: ['r'] }, lib, songs).length,
    3,
  );
});
test('a brand with a locked look is cut from its scenes, never drawn anew', () => {
  const songs = { 1: { title: 's', licence: 'x', licenceChecked: 'd', bpm: 120 } },
    lib = { n: { nails: true } },
    ok = { beats: 32, keys: [1, 2, 3, 4, 5], pictures: ['n'] },
    locked = { look: { scenes: { ground: '#89ddfa' } } };
  assert.deepEqual(checkFilm({ music: '1', world: 'cut' }, ok, lib, songs, locked), []);
  assert.match(
    checkFilm({ music: '1', world: 'tea' }, ok, lib, songs, locked)[0],
    /look is locked/,
  );
  assert.match(
    checkFilm({ stills: true, world: 'tea' }, ok, lib, songs, locked)[0],
    /look is locked/,
  );
  // every house world is the brand's own: doodle too
  assert.deepEqual(checkFilm({ music: '1', world: 'doodle' }, ok, lib, songs, locked), []);
  assert.match(
    checkFilm({ music: '1', world: 'tea' }, ok, lib, songs, locked)[0],
    /"world": "cut", "world": "doodle"/,
  );
  // a brand that has not locked its look may still draw a world
  assert.deepEqual(checkFilm({ music: '1', world: 'tea' }, ok, lib, songs, {}), []);
});
test('a locked look locks the brand kit, not the world: every house world draws it, no workshop world does', () => {
  const songs = { 1: { title: 's', licence: 'x', licenceChecked: 'd', bpm: 120 } },
    lib = { n: { nails: true } },
    ok = { beats: 32, keys: [1, 2, 3, 4, 5], pictures: ['n'] },
    locked = { look: { scenes: { ground: '#89ddfa' } } };
  // the style of the order picks the house world: cut (Cutout Poster) is one of nine
  assert.deepEqual(Object.keys(HOUSE_WORLDS), [
    'cut',
    'doodle',
    'cover',
    'swatch',
    'pinboard',
    'grid',
    'type',
    'chat',
    'filmstrip',
  ]);
  for (const world of Object.keys(HOUSE_WORLDS)) {
    assert.deepEqual(checkFilm({ music: '1', world }, ok, lib, songs, locked), [], world);
    assert.deepEqual(checkFilm({ stills: true, world }, ok, lib, songs, locked), [], world);
  }
  // a world of the workshop's own (worlds/<name>.js) or none at all is refused for a locked brand
  for (const world of ['bag', 'slip', undefined, 'toString'])
    assert.match(
      checkFilm({ music: '1', world }, ok, lib, songs, locked)[0],
      /look is locked/,
      String(world),
    );
});
const word = (o = {}) => ({
  text: 'Orchard',
  role: 'shop',
  size: 40,
  stands: 1,
  x: 100,
  y: 300,
  w: 200,
  h: 40,
  ...o,
});
test('words stay inside, readable, apart, and the shop is named', () => {
  assert.deepEqual(checkSeen({ words: [word()], pics: [{ id: 'p', k: 1 }] }, 'story'), []);
  assert.ok(checkSeen({ words: [word({ x: 10 })], pics: [] }, 'story')[0].includes('safe area'));
  assert.ok(checkSeen({ words: [word({ stands: 0.5 })], pics: [] }, 'story')[0].includes('50%'));
  assert.ok(checkSeen({ words: [word({ size: 20 })], pics: [] }, 'story')[0].includes('too small'));
  assert.ok(
    checkSeen(
      { words: [word(), word({ text: 'b', role: 'label' })], pics: [] },
      'story',
    )[0].includes('runs into'),
  );
  assert.deepEqual(checkSeen({ words: [], pics: [{ id: 'p', k: 1.3 }] }, 'story'), [
    'the brand is not named',
    'p enlarged 1.30 times',
  ]);
  assert.deepEqual(
    checkSeen(
      { words: [word(), word({ text: 'old', role: 'copy', x: -500, loose: true })], pics: [] },
      'story',
    ),
    [],
  );
});
test('allow lets a number through, meets lets a reserve picture through, each only when said', () => {
  const brand = { facts: { place: { numbers: [] } }, forbidden: [] },
    lib = { p: { kind: 'work', status: 'reserve: crop it' } },
    post = { id: 'a', job: 'b', caption: 'LINE +0', scenes: [{ picture: 'p' }] };
  assert.deepEqual(checkWords(post, brand, lib), [
    'number 0 is not in any listed fact',
    'p: reserve: crop it',
  ]);
  assert.deepEqual(checkWords({ ...post, allow: ['0'], meets: { p: 'cropped' } }, brand, lib), []);
});
