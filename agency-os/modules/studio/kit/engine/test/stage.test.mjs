// The stage's pure helpers, loaded the way a browser loads stage.js, with only what its first lines touch.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const R = { id: 'r' };
const ctx = {
  window: {},
  document: {
    getElementById: () => R,
    createElement: () => ({ getContext: () => ({}) }),
  },
  // an element's computed style is its own `cs`
  getComputedStyle: (e) => ({
    clipPath: 'none',
    overflowX: 'visible',
    overflowY: 'visible',
    ...e.cs,
  }),
};
vm.createContext(ctx);
vm.runInContext(readFileSync(new URL('../stage.js', import.meta.url), 'utf8'), ctx);
const { clipPathBox, clipTo, clipsOf } = vm.runInContext('({ clipPathBox, clipTo, clipsOf })', ctx);
const plain = (x) => JSON.parse(JSON.stringify(x));
// a box on the page at (x, y), w x h, and the element that has it
const rect = (x, y, w, h) => ({
  left: x,
  top: y,
  right: x + w,
  bottom: y + h,
  width: w,
  height: h,
});
const el = (g, cs = {}, parent = R, size = [g.width, g.height]) => ({
  cs,
  parentElement: parent,
  offsetWidth: size[0],
  offsetHeight: size[1],
  getBoundingClientRect: () => g,
});

test('a clip-path keeps the part of its box it names: inset in px or %, a polygon by its points', () => {
  const g = rect(100, 200, 400, 300);
  assert.deepEqual(plain(clipPathBox('none', g, 400, 300)), [100, 200, 500, 500]);
  // the grid's wipe: top right bottom left, in px of the element's own box
  assert.deepEqual(
    plain(clipPathBox('inset(10px 100px 20px 30px)', g, 400, 300)),
    [130, 210, 400, 480],
  );
  // one to four values, as CSS reads them, and a rounded corner changes nothing
  assert.deepEqual(plain(clipPathBox('inset(10px)', g, 400, 300)), [110, 210, 490, 490]);
  assert.deepEqual(
    plain(clipPathBox('inset(10px 20px round 8px)', g, 400, 300)),
    [120, 210, 480, 490],
  );
  // the swatch card opening: % of its own height
  assert.deepEqual(plain(clipPathBox('inset(0px 0px 50% 0px)', g, 400, 300)), [100, 200, 500, 350]);
  // a box drawn at half its CSS size (a scaled parent) clips at half the length
  assert.deepEqual(
    plain(clipPathBox('inset(20px 0px 0px 0px)', g, 800, 600)),
    [100, 210, 500, 500],
  );
  // the pinboard's tape: the bounds of its points
  assert.deepEqual(
    plain(clipPathBox('polygon(0% 6%, 50% 0%, 100% 7%, 2% 100%)', g, 400, 300)),
    [100, 200, 500, 500],
  );
  assert.deepEqual(
    plain(clipPathBox('polygon(25% 10%, 75% 10%, 50% 50%)', g, 400, 300)),
    [200, 230, 400, 350],
  );
  // a shape it cannot read is never taken for less than the whole box
  assert.deepEqual(plain(clipPathBox('circle(40%)', g, 400, 300)), [100, 200, 500, 500]);
  assert.deepEqual(plain(clipPathBox('url(#m)', g, 400, 300)), [100, 200, 500, 500]);
});

test('what is left of a picture is what every clip and the frame leave', () => {
  assert.deepEqual(plain(clipTo([-100, 0, 2000, 3000], [], 1080, 1920)), [0, 0, 1080, 1920]);
  assert.deepEqual(
    plain(clipTo([0, 0, 1200, 1800], [[100, 200, 500, 600]], 1080, 1920)),
    [100, 200, 500, 600],
  );
  assert.deepEqual(
    plain(
      clipTo(
        [0, 0, 1200, 1800],
        [
          [100, 200, 500, 600],
          [300, -Infinity, Infinity, 400],
        ],
        1080,
        1920,
      ),
    ),
    [300, 200, 500, 400],
  );
  // clips that do not meet leave nothing, never a negative box
  const [l, t, r, b] = clipTo(
    [0, 0, 1200, 1800],
    [
      [0, 0, 100, 100],
      [200, 200, 300, 300],
    ],
    1080,
    1920,
  );
  assert.equal((r - l) * (b - t), 0);
});

test("a picture's clips are its own clip-path and every box round it that clips or hides what overflows", () => {
  // a grid cell: a page-size layer wiped by a clip-path, holding the cell's box that hides its overflow
  const layer = el(rect(0, 0, 1080, 1920), { clipPath: 'inset(262px 540px 1158px 0px)' }),
    cell = el(rect(40, 300, 480, 400), { overflowX: 'hidden', overflowY: 'hidden' }, layer),
    plainDiv = el(rect(0, 0, 0, 0), {}, cell),
    img = el(rect(-200, 0, 1200, 1800), {}, plainDiv);
  assert.deepEqual(plain(clipsOf(img)), [
    [40, 300, 520, 700],
    [0, 262, 540, 762],
  ]);
  assert.deepEqual(
    plain(clipTo([-200, 0, 1000, 1800], clipsOf(img), 1080, 1920)),
    [40, 300, 520, 700],
  );
  // an element's own overflow never clips itself, its own clip-path does
  const own = el(rect(0, 0, 1200, 1800), {
    overflowX: 'hidden',
    clipPath: 'inset(0px 600px 0px 0px)',
  });
  assert.deepEqual(plain(clipsOf(own)), [[0, 0, 600, 1800]]);
  // one axis only: a strip that hides what runs out to its sides
  const strip = el(rect(100, 100, 300, 300), { overflowX: 'clip' }),
    pic = el(rect(0, 0, 1200, 1800), {}, strip);
  assert.deepEqual(
    Array.from(clipsOf(pic), (c) => Array.from(c)),
    [[100, -Infinity, 400, Infinity]],
  );
  // a picture straight on the canvas has no clip but the frame
  assert.deepEqual(plain(clipsOf(el(rect(0, 0, 10, 10)))), []);
});

test('every part the guide offers a world stands on the global object, where a world script finds it', () => {
  const guide = readFileSync(new URL('../../guide/START.md', import.meta.url), 'utf8'),
    list = guide.match(/`engine\/stage\.js` gives you the parts: (.*?)\. Lay/)[1],
    parts = [...list.matchAll(/`(\w+)`/g)].map((m) => m[1]);
  assert.ok(parts.length > 10, `parts read from the guide: ${parts}`);
  // and the easings and the clamp the house worlds use besides
  for (const name of [...parts, 'cl', 'out', 'inOut'])
    assert.equal(typeof Object.getOwnPropertyDescriptor(ctx, name)?.value, 'function', name);
});
