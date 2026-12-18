import test from 'node:test';
import assert from 'node:assert/strict';
import { alike, checkVariety, checkFilm, checkSeen } from '../variety.mjs';
import { checkWords } from '../check.mjs';
const look = (o = {}) => ({ ground: '#fbe571', face: 'A', motion: 'm', opening: 'o', ...o });
test('grounds are alike by hue and lightness, not by name', () => {
  assert.equal(alike('#89ddfa', '#8fdcf5'), true);
  assert.equal(alike('#89ddfa', '#fbe571'), false);
  assert.equal(alike('#111111', '#1c1c1c'), true);
  assert.equal(alike('#111111', '#f7f3ee'), false);
  assert.equal(alike('#888888', '#ec695c'), false);
});
test('a post may share a part or two with another, never most of its look', () => {
  const a = { id: 'a', music: '1', look: look() },
    b = { id: 'b', music: '1', look: look({ ground: '#fce674' }) },
    out = checkVariety(a, [a, b]);
  assert.deepEqual(out, ['the same template as b: ground, face, motion, opening, song']);
  const two = { id: 't', music: '1', look: look({ ground: '#7762f6', motion: 'n', opening: 'p' }) };
  assert.deepEqual(checkVariety(a, [two]), []);
  assert.equal(checkVariety(a, [{ ...two, look: { ...two.look, motion: 'm' } }]).length, 1);
  assert.deepEqual(
    checkVariety(a, [
      a,
      { id: 'c', music: '2', look: { ground: '#7762f6', face: 'B', motion: 'n', opening: 'p' } },
    ]),
    [],
  );
});
test('a brand with a locked look keeps its ground and face, and varies the rest', () => {
  const brand = { look: { kept: ['ground', 'typeface'] } },
    a = { id: 'a', music: '1', look: look() },
    b = { id: 'b', music: '2', look: look({ motion: 'n' }) };
  assert.deepEqual(checkVariety(a, [b], brand), []);
  assert.deepEqual(checkVariety(a, [{ ...b, music: '1', look: look() }], brand), [
    'the same template as b: motion, opening, song',
  ]);
  assert.equal(checkVariety(a, [b], {}).length, 1);
});
test('a post without a named look fails', () =>
  assert.equal(checkVariety({ id: 'a' }, []).length, 4));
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
