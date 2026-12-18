import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const SOURCE = readFileSync(new URL('../scenes.js', import.meta.url), 'utf8');

// a cut-out sheet 1200 wide whose opaque body fills [x0, y0, x1, y1) of the sheet
const sheet = (h, [x0, y0, x1, y1]) => ({
  src: '',
  h,
  body: [x0, y0, x1, y1],
});

// loads scenes.js the way the stage does, with the stage's parts recorded instead of drawn
const load = ({ cut, look, lib }) => {
  const calls = [],
    rec =
      (name) =>
      (...a) => {
        calls.push([name, ...a]);
        return `<${name}>`;
      };
  let drawn = null;
  const keep = Object.entries(lib)
    .filter(([, p]) => p.cut)
    .map(([id, p]) => ({ src: `../pictures/${id}-cut.png`, sheet: p.sheet }));
  const ctx = {
    W: {},
    POST: { cut },
    BRAND: { look: { scenes: look }, fonts: { accent: 'Rock Salt' }, shopLabel: 'Shop • Town' },
    LIB: lib,
    F: { w: 1080, h: 1920, y0: 285, label: 1430 },
    keep,
    FACE: () => ({ headline: 'Montserrat', text: 'Montserrat', thai: 'Anuphan' }),
    SMALL: () => "'Montserrat','Anuphan'",
    wide: (t) => t.length * 0.55,
    fit: () => 400,
    go: (b, from, len) => Math.max(0, Math.min(1, (b - from) / len)),
    fill: rec('fill'),
    text: rec('text'),
    say: rec('say'),
    shop: rec('shop'),
    pic: rec('pic'),
    photo: rec('photo'),
    sign: rec('sign'),
    document: {
      createElement: () => ({
        getContext: () => ({
          drawImage: (img, _x, _y, w, h) => {
            drawn = { img, w, h };
          },
          // alpha 255 inside the sheet's body, scaled to the canvas the scene measures on
          getImageData: () => {
            const { img, w, h } = drawn,
              [x0, y0, x1, y1] = img.sheet.body.map((v) => (v * w) / 1200),
              data = new Uint8ClampedArray(w * h * 4);
            for (let y = 0; y < h; y++)
              for (let x = 0; x < w; x++)
                if (x >= x0 && x < x1 && y >= y0 && y < y1) data[4 * (y * w + x) + 3] = 255;
            return { data };
          },
        }),
      }),
    },
  };
  vm.createContext(ctx);
  vm.runInContext(SOURCE, ctx);
  return { world: ctx.W.cut, calls };
};

const person = { kind: 'stock', cut: true, h: 2000 },
  hands = { kind: 'work', cut: true, h: 1600, nailPx: 100 };
person.sheet = sheet(2000, [300, 200, 900, 2000]);
hands.sheet = sheet(1600, [200, 400, 1000, 1400]);

test('the cut lays its scenes end to end and keys a story in every scene, two in a page', () => {
  const { world } = load({
    lib: { p: person },
    cut: [
      { scene: 'page', beats: 8, pic: 'p', head: 'Nails' },
      { scene: 'close', beats: 3, pic: 'p' },
      { scene: 'sign', beats: 8 },
    ],
  });
  assert.deepEqual(
    world.scenes.map((s) => [...s]),
    [
      [8, 0, 8],
      [3, 8, 11],
      [8, 11, 19],
    ],
  );
  assert.deepEqual([...world.keys], [3.6, 6.8, 8 + 3 * 0.6, 11 + 8 * 0.85]);
  assert.deepEqual([...world.feed], [3.6]);
  assert.deepEqual([...world.pictures], ['p']);
});

test('a person stands in front of the headline; at the cut inside the page the headline leaves and the line stays', () => {
  const { world, calls } = load({
    lib: { p: person },
    cut: [{ scene: 'page', beats: 10, pic: 'p', head: 'Nails', line: 'จองคิว' }],
  });
  const order = () => calls.filter(([n]) => n === 'text' || n === 'pic').map(([n]) => n);
  world.draw(1);
  assert.deepEqual(order(), ['text', 'pic']);
  calls.length = 0;
  world.draw(7);
  assert.deepEqual(order(), ['pic']);
  assert.equal(calls.find(([n]) => n === 'say')[1], 'จองคิว');
});

test('a person is measured from its pixels: the top of its body sits under the headline, the rest runs off the foot', () => {
  const { world, calls } = load({
    lib: { p: person },
    cut: [{ scene: 'page', beats: 10, pic: 'p', head: 'Nails', cut: 0 }],
  });
  world.draw(5);
  const [, id, x, y, k, o] = calls.find(([n]) => n === 'pic');
  assert.equal(id, 'p');
  // the face's focus point (a third down the body) lands where the body's top would put it
  const top = 285 - 20 + 230,
    scale = (1920 + 80 - top) / 1800;
  assert.ok(Math.abs(k - scale) < 1e-9);
  assert.ok(Math.abs(y - (top + (o.at[1] - 200) * scale)) < 1e-6);
  assert.ok(x >= 600);
});

test('a person moves right so the Thai line and the tag stand clear of its body', () => {
  const wideBody = { ...person, sheet: sheet(2000, [0, 200, 1200, 2000]) };
  const { world, calls } = load({
    lib: { p: wideBody },
    cut: [{ scene: 'page', beats: 10, pic: 'p', head: 'Nails', line: 'จองคิว', cut: 0 }],
  });
  world.draw(5);
  const [, , x] = calls.find(([n]) => n === 'pic');
  assert.ok(x > 600, `stays at ${x}`);
  // never so far that the face leaves the middle of the frame
  assert.ok(x <= 0.64 * 1080 + 1);
});

test('a page cuts closer only when the picture can grow a visible step and stay sharp', () => {
  const big = { ...person, sheet: sheet(2000, [300, 600, 900, 2000]) };
  for (const [lib, cuts] of [
    [{ p: person }, true],
    [{ p: big }, false],
  ]) {
    const { world, calls } = load({
      lib,
      cut: [{ scene: 'page', beats: 10, pic: 'p', head: 'Nails' }],
    });
    world.draw(2);
    const k1 = calls.find(([n]) => n === 'pic')[4];
    calls.length = 0;
    world.draw(8);
    const k2 = calls.find(([n]) => n === 'pic')[4];
    assert.ok(k1 <= 0.97 && k2 <= 0.97 + 1e-9);
    assert.equal(k2 / k1 >= 1.12, cuts, `${k1} -> ${k2}`);
    // without a cut the headline stays
    assert.equal(
      calls.some(([n, t]) => n === 'text' && t === 'Nails'),
      !cuts,
    );
  }
});

test('hands stand under the headline, large enough that a nail is 75 px wide', () => {
  const { world, calls } = load({
    lib: { h: hands },
    cut: [{ scene: 'page', beats: 10, pic: 'h', head: 'Any color', cut: 0 }],
  });
  world.draw(5);
  assert.deepEqual(
    calls.filter(([n]) => n === 'text' || n === 'pic').map(([n]) => n),
    ['pic', 'text'],
  );
  const [, , , , k] = calls.find(([n]) => n === 'pic');
  assert.ok(k * 100 >= 75);
});

test('a close keeps the line of the page before and draws the picture closer', () => {
  const { world, calls } = load({
    lib: { p: person },
    cut: [
      { scene: 'page', beats: 8, pic: 'p', head: 'Nails', line: 'จองคิว', cut: 0 },
      { scene: 'close', beats: 3, pic: 'p' },
    ],
  });
  world.draw(4);
  const kPage = calls.find(([n]) => n === 'pic')[4];
  calls.length = 0;
  world.draw(9);
  assert.equal(calls.find(([n]) => n === 'say')[1], 'จองคิว');
  const kClose = calls.find(([n]) => n === 'pic')[4];
  // closer, and never past the sharpest the picture can be drawn
  assert.ok(kClose > kPage * 1.1 && kClose <= 0.97, `${kPage} -> ${kClose}`);
});

test('the brand look overrides the defaults, and a photo with its own ground sits in a window', () => {
  const { world, calls } = load({
    lib: { s: { kind: 'shop', h: 1600 } },
    look: { ground: '#f7f3ee', headline: { size: 200 } },
    cut: [{ scene: 'page', beats: 8, pic: 's', head: 'Hello' }],
  });
  world.draw(2);
  assert.equal(calls.find(([n]) => n === 'fill')[1], '#f7f3ee');
  // a brand that sets one part of the headline keeps the house's other parts
  const head = calls.find(([n, t]) => n === 'text' && t === 'Hello');
  assert.ok(head[4] <= 200 && /^600 /.test(head[5]));
  assert.ok(calls.some(([n]) => n === 'photo'));
  calls.length = 0;
  world.draw(7);
  assert.ok(calls.find(([n]) => n === 'photo')[6].k > 1);
});
