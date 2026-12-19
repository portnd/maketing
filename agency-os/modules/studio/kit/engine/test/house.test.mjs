import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { HOUSE_WORLDS, readHouse, isHouse, houseLookOf } from '../house.mjs';

test('the house worlds are read from house.js, and each names a file the engine has', () => {
  assert.equal(HOUSE_WORLDS.cut, 'scenes.js');
  assert.equal(HOUSE_WORLDS.doodle, 'doodle.js');
  assert.equal(HOUSE_WORLDS.cover, 'cover.js');
  for (const w of ['swatch', 'pinboard', 'grid', 'type', 'chat', 'filmstrip'])
    assert.equal(HOUSE_WORLDS[w], `${w}.js`);
  for (const f of Object.values(HOUSE_WORLDS))
    assert.ok(existsSync(new URL(`../${f}`, import.meta.url)), `engine/${f} is missing`);
  assert.deepEqual({ ...readHouse("var HOUSE_WORLDS = { a: 'a.js' };") }, { a: 'a.js' });
  assert.throws(() => readHouse('var x = 1;'), /no HOUSE_WORLDS/);
});

test('the stage reads the list before it loads a world, and loads a house world from the engine', () => {
  const html = readFileSync(new URL('../stage.html', import.meta.url), 'utf8');
  assert.ok(html.indexOf('house.js') > 0 && html.indexOf('house.js') < html.indexOf('stage.js'));
  const js = readFileSync(new URL('../stage.js', import.meta.url), 'utf8');
  assert.match(
    js,
    /Object\.hasOwn\(HOUSE_WORLDS, post\.world\)\s*\?\s*HOUSE_WORLDS\[post\.world\]/,
  );
});

test('a house world is one the list names; a workshop world, a missing one or an inherited key is not', () => {
  assert.equal(isHouse('cut'), true);
  assert.equal(isHouse('doodle'), true);
  assert.equal(isHouse('tea'), false);
  assert.equal(isHouse(undefined), false);
  assert.equal(isHouse('toString'), false);
  assert.equal(isHouse('x', { x: 'x.js' }), true);
});

test('what a house world found on a picture is kept per world; a bare finding is the first world, cut', () => {
  const bare = { houseLook: { fits: false, why: 'tag on a black jacket' } };
  assert.equal(houseLookOf(bare, 'cut').why, 'tag on a black jacket');
  assert.equal(houseLookOf(bare, 'doodle'), null);
  const both = {
    houseLook: { fits: true, doodle: { fits: false, why: 'no feet to stand on' } },
  };
  assert.equal(houseLookOf(both, 'cut').fits, true);
  assert.equal(houseLookOf(both, 'doodle').why, 'no feet to stand on');
  const per = { houseLook: { cut: { fits: true }, doodle: { fits: false, why: 'w' } } };
  assert.equal(houseLookOf(per, 'cut').fits, true);
  assert.equal(houseLookOf(per, 'doodle').fits, false);
  assert.equal(houseLookOf({}, 'cut'), null);
  assert.equal(houseLookOf(undefined, 'cut'), null);
});
