import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const SOURCE = readFileSync(new URL('../scenes.js', import.meta.url), 'utf8');

// a cut-out sheet 1200 wide whose opaque body fills [x0, y0, x1, y1) of the sheet
const sheet = (h, [x0, y0, x1, y1], rgb) => ({
  rgb,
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
    .map(([id, p]) => ({
      src: `../pictures/${id}-cut.png`,
      sheet: p.sheet,
      naturalWidth: p.px ?? 1200,
    }));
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
          filter: 'none',
          drawImage(img, _x, _y, w, h) {
            drawn = { img, w, h, filter: this.filter };
          },
          // alpha 255 inside the sheet's body, scaled to the canvas the scene measures on
          getImageData: () => {
            const { img, w, h } = drawn,
              [x0, y0, x1, y1] = img.sheet.body.map((v) => (v * w) / 1200),
              data = new Uint8ClampedArray(w * h * 4);
            for (let y = 0; y < h; y++)
              for (let x = 0; x < w; x++)
                if (x >= x0 && x < x1 && y >= y0 && y < y1) {
                  const i = 4 * (y * w + x),
                    // only brightness() of a filter is modelled
                    lift = +(drawn.filter.match(/brightness\(([\d.]+)\)/)?.[1] ?? 1),
                    [r, g, b] = (img.sheet.rgb || [0, 0, 0]).map((v) => Math.min(255, v * lift));
                  data.set([r, g, b, 255], i);
                }
            return { data };
          },
        }),
      }),
    },
  };
  vm.createContext(ctx);
  vm.runInContext(SOURCE, ctx);
  return { world: ctx.W.cut, calls, ctx };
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

test('a person moves, or is mirrored, until the Thai line and the tag stand clear of its body', () => {
  // a body on the left half of its sheet covers the lower left of the frame where the line stands
  // (a whole figure, cut by no edge of its photograph, so only the caption decides where it stands)
  const leftBody = { ...person, sheet: sheet(2000, [40, 200, 700, 1960]) };
  const { world, calls } = load({
    lib: { p: leftBody },
    cut: [{ scene: 'page', beats: 10, pic: 'p', head: 'Nails', line: 'จองคิว', cut: 0 }],
  });
  world.draw(5);
  const [, , x, , k, o] = calls.find(([n]) => n === 'pic');
  // where the body's left edge stands in the frame, mirrored or not
  const edge = o.flip ? x - (700 - o.at[0]) * k : x + (40 - o.at[0]) * k;
  assert.ok(edge > 56 + 6 * 0.55 * 46 + 48, `body starts at ${edge}`);
  // the focus stays in the middle band of the frame
  const focus = x + (o.at[0] - o.at[0]) * k;
  assert.ok(focus >= 0.3 * 1080 - 1 && focus <= 0.68 * 1080 + 1, `focus at ${focus}`);
});

test('with no clear place the person stands where the least of it is covered, focus still in the middle', () => {
  const wideBody = { ...person, sheet: sheet(2000, [0, 200, 1200, 2000]) };
  const { world, calls } = load({
    lib: { p: wideBody },
    cut: [{ scene: 'page', beats: 10, pic: 'p', head: 'Nails', line: 'จองคิว', cut: 0 }],
  });
  world.draw(5);
  const [, , x] = calls.find(([n]) => n === 'pic');
  assert.ok(x >= 0.3 * 1080 - 1 && x <= 0.68 * 1080 + 17, `stands at ${x}`);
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

test('a 2400 px master may be drawn twice as large as a 1200 px one and still cut closer', () => {
  const big = { ...person, sheet: sheet(2000, [300, 600, 900, 2000]) };
  const sizes = [1200, 2400].map((px) => {
    const { world, calls } = load({
      lib: { p: { ...big, px } },
      cut: [{ scene: 'page', beats: 10, pic: 'p', head: 'Nails' }],
    });
    world.draw(2);
    const k1 = calls.find(([n]) => n === 'pic')[4];
    calls.length = 0;
    world.draw(8);
    return [k1, calls.find(([n]) => n === 'pic')[4]];
  });
  // the small master cannot come closer; the big one comes 1.3 times closer, within its pixels
  assert.equal(sizes[0][1], sizes[0][0]);
  assert.ok(Math.abs(sizes[1][1] / sizes[1][0] - 1.3) < 1e-9 && sizes[1][1] <= 1.94);
});

test('a feed picture and a story of the same page are placed each for its own frame', () => {
  const { world, calls, ctx } = load({
    lib: { h: hands },
    cut: [{ scene: 'page', beats: 10, pic: 'h', head: 'Any color', cut: 0 }],
  });
  const frames = {
    feed: { w: 1080, h: 1350, y0: 40, label: 1143 },
    story: { w: 1080, h: 1920, y0: 285, label: 1430 },
  };
  const ks = ['feed', 'story', 'feed'].map((fmt) => {
    ctx.F = frames[fmt];
    calls.length = 0;
    world.draw(5);
    return calls.find(([n]) => n === 'pic').slice(3, 5);
  });
  assert.notDeepEqual(ks[0], ks[1]);
  assert.deepEqual(ks[0], ks[2]);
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

test("a nail measured in a large master's own pixels is drawn 75 px wide", () => {
  // 100 px in a 4800 px file is 25 units on the 1200-wide sheet, so the hands are drawn three times as large
  // (read as sheet units, the nail would stand at 1.5 x 25 = 37 px)
  const big = { ...hands, px: 4800, nailPx: 100 };
  const { world, calls } = load({
    lib: { h: big },
    cut: [{ scene: 'page', beats: 10, pic: 'h', head: 'Any color', cut: 0 }],
  });
  world.draw(5);
  const [, , , , k] = calls.find(([n]) => n === 'pic'),
    px = (k * 100 * 1200) / 4800;
  assert.ok(px >= 75 - 1e-9, `the nail stands ${px} px wide`);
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

test("a white box that would melt into white cloth takes the brand's other box colour", () => {
  const cloth = {
    kind: 'work',
    cut: true,
    h: 1600,
    sheet: sheet(1600, [0, 300, 1200, 1600], [245, 245, 245]),
  };
  const run = (alt) => {
    const { world, calls } = load({
      lib: { h: cloth },
      look: { caption: { alt } },
      cut: [{ scene: 'page', beats: 10, pic: 'h', head: 'Hi', line: 'จองคิว', cut: 0 }],
    });
    world.draw(5);
    return calls.find(([n]) => n === 'say')[3].bg;
  };
  assert.equal(run('#89ddfa'), '#89ddfa');
  // without another colour the house box stays white
  assert.equal(run(null), '#ffffff');
});

test('a body cut by the edge of its photograph keeps that edge off the frame', () => {
  // the body runs to the right edge of its sheet: that edge must stand at or past the frame's right edge
  const right = { ...person, sheet: sheet(2000, [500, 200, 1200, 2000], [200, 200, 200]) };
  const { world, calls } = load({
    lib: { p: right },
    cut: [{ scene: 'page', beats: 10, pic: 'p', head: 'Nails', cut: 0 }],
  });
  world.draw(5);
  const [, , x, , k, o] = calls.find(([n]) => n === 'pic');
  const edge = o.flip ? x - (0 - o.at[0]) * k : x + (1200 - o.at[0]) * k;
  assert.ok(edge >= 1080, `the photo's edge stands at ${edge}`);
});

test("cloth is judged in the colours the stage shows it in, through the picture's tone", () => {
  // grey cloth (150) is lifted to white (195) by its tone: a white box there takes the other colour
  const run = (tone) => {
    const cloth = {
      kind: 'work',
      cut: true,
      h: 1600,
      tone,
      sheet: sheet(1600, [0, 300, 1200, 1600], [150, 150, 150]),
    };
    const { world, calls } = load({
      lib: { h: cloth },
      look: { caption: { alt: '#89ddfa' } },
      cut: [{ scene: 'page', beats: 10, pic: 'h', head: 'Hi', line: 'จองคิว', cut: 0 }],
    });
    world.draw(5);
    return calls.find(([n]) => n === 'say')[3].bg;
  };
  assert.equal(run('brightness(1.3)'), '#89ddfa');
  assert.equal(run(undefined), '#ffffff');
});

test('the black tag that would melt into black cloth turns white when the brand allows it', () => {
  const cloth = {
    kind: 'work',
    cut: true,
    h: 1600,
    sheet: sheet(1600, [0, 300, 1200, 1600], [10, 10, 10]),
  };
  const run = (alt) => {
    const { world, calls } = load({
      lib: { h: cloth },
      look: { tag: { alt } },
      cut: [{ scene: 'page', beats: 10, pic: 'h', head: 'Hi', line: 'จองคิว', cut: 0 }],
    });
    world.draw(5);
    const [, ink, o] = calls.find(([n]) => n === 'shop');
    return [ink, o.style.match(/background:([^;]+)/)[1]];
  };
  assert.deepEqual(run({ bg: '#ffffff', ink: '#000000' }), ['#000000', '#ffffff']);
  // without the brand's word the tag stays black
  assert.deepEqual(run(null), ['#ffffff', '#000000']);
});

test('a photo cut by both side edges is drawn at least as wide as the frame', () => {
  // the body runs edge to edge of its 1200-wide sheet: drawn narrower than 1080 px, a straight edge would show
  const wide = {
    kind: 'work',
    cut: true,
    h: 1600,
    px: 2400,
    sheet: sheet(1600, [0, 0, 1200, 1600], [200, 160, 140]),
  };
  const { world, calls } = load({
    lib: { w: wide },
    cut: [{ scene: 'page', beats: 10, pic: 'w', head: 'Short.', cut: 0 }],
  });
  world.draw(5);
  const [, , , , k] = calls.find(([n]) => n === 'pic');
  assert.ok(k * 1200 >= 1080, `drawn ${k * 1200} px wide`);
});
