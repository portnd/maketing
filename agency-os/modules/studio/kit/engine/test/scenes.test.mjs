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
  // as the stage keeps them: a cut-out and its photograph, or the photograph alone
  const keep = Object.entries(lib).flatMap(([id, p]) => [
    ...(p.cut
      ? [{ src: `../pictures/${id}-cut.png`, sheet: p.sheet, naturalWidth: p.px ?? 1200 }]
      : []),
    {
      src: `../pictures/${id}.jpg`,
      sheet:
        p.photoSheet ||
        (p.cut ? sheet(p.h, [0, 0, 1200, p.h], [137, 221, 250]) : p.sheet) ||
        sheet(p.h, [0, 0, 1200, p.h], p.rgb),
      naturalWidth: p.px ?? 1200,
    },
  ]);
  const ctx = {
    W: {},
    POST: { cut },
    BRAND: {
      look: {
        scenes: {
          ...look,
          accent: { every: false, ...look?.accent },
          caption: { every: false, ...look?.caption },
        },
      },
      fonts: { accent: 'Rock Salt' },
      shopLabel: 'Shop • Town',
    },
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
              // the opaque parts scaled to the canvas, the whole body when the sheet has no parts
              parts = (img.sheet.parts || [img.sheet.body]).map((p) =>
                p.map((v) => (v * w) / 1200),
              ),
              // only brightness() of a filter is modelled
              lift = +(drawn.filter.match(/brightness\(([\d.]+)\)/)?.[1] ?? 1),
              [r, g, b] = (img.sheet.rgb || [0, 0, 0]).map((v) => Math.min(255, v * lift)),
              data = new Uint8ClampedArray(w * h * 4);
            for (let y = 0; y < h; y++)
              for (let x = 0; x < w; x++)
                if (parts.some(([a0, b0, a1, b1]) => x >= a0 && x < a1 && y >= b0 && y < b1)) {
                  const i = 4 * (y * w + x);
                  data[i] = r;
                  data[i + 1] = g;
                  data[i + 2] = b;
                  data[i + 3] = 255;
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

const person = { kind: 'stock', subject: 'person', cut: true, h: 2000 },
  hands = { kind: 'work', cut: true, h: 1600, nailPx: 100 };
person.sheet = sheet(2000, [300, 200, 900, 2000]);
// a person whose body runs almost the sheet's whole height, drawn small enough to cut a visible step closer
const tall = { ...person, sheet: sheet(2000, [300, 40, 900, 2000]) };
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
  // a sharp picture cut far closer fills the frame to its top, as A2 does
  const { world, calls } = load({
    lib: { p: { ...tall, px: 6000, sheet: sheet(2000, [300, 40, 900, 2000], [200, 160, 140]) } },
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

test('a person cuts in until it fills the frame to its top, as A2 does, or not at all', () => {
  const small = load({
    lib: { p: tall },
    cut: [{ scene: 'page', beats: 10, pic: 'p', head: 'Nails', line: 'จองคิว' }],
  });
  small.world.draw(2);
  const k1 = small.calls.find(([n]) => n === 'pic')[4];
  small.calls.length = 0;
  small.world.draw(8);
  // a 1200 px master cannot come close enough to fill the top, and its dark body would stand behind the headline:
  // no cut, and the headline stays
  assert.equal(small.calls.find(([n]) => n === 'pic')[4], k1);
  assert.ok(small.calls.some(([n, t]) => n === 'text' && t === 'Nails'));
  // a light one cuts the house's step closer and keeps the headline, which fills the sky over it
  const light = load({
    lib: { p: { ...tall, px: 1300, sheet: sheet(2000, [300, 40, 900, 2000], [230, 200, 180]) } },
    cut: [{ scene: 'page', beats: 10, pic: 'p', head: 'Nails', line: 'จองคิว' }],
  });
  light.world.draw(2);
  const l1 = light.calls.find(([n]) => n === 'pic')[4];
  light.calls.length = 0;
  light.world.draw(8);
  assert.ok(light.calls.find(([n]) => n === 'pic')[4] / l1 >= 1.12);
  assert.ok(light.calls.some(([n, t]) => n === 'text' && t === 'Nails'));
  // skin-coloured, so the words stay clean however close it comes
  const sharp = load({
    lib: { p: { ...tall, px: 6000, sheet: sheet(2000, [300, 40, 900, 2000], [200, 160, 140]) } },
    cut: [{ scene: 'page', beats: 10, pic: 'p', head: 'Nails', line: 'จองคิว' }],
  });
  sharp.world.draw(8);
  const [, , , y, k, o] = sharp.calls.find(([n]) => n === 'pic');
  // a sharp master comes close enough that the body's top lies within 12% of the frame's top
  assert.ok(y + (40 - o.at[1]) * k <= 0.12 * 1920 + 1, `top at ${y + (40 - o.at[1]) * k}`);
  assert.ok(!sharp.calls.some(([n, t]) => n === 'text' && t === 'Nails'));
});

test('the headline stays at the cut when the person leaves bare sky over it, though a raised arm reaches the top', () => {
  // a narrow arm runs up to the sheet's top over one side; the body under it starts far lower
  const arm = {
    ...person,
    sheet: {
      ...sheet(2000, [300, 0, 900, 2000]),
      parts: [
        [300, 0, 380, 2000],
        [300, 700, 900, 2000],
      ],
    },
  };
  const { world, calls } = load({
    lib: { p: arm },
    cut: [{ scene: 'page', beats: 10, pic: 'p', head: 'Nails', line: 'จองคิว' }],
  });
  world.draw(8);
  assert.ok(calls.some(([n, t]) => n === 'text' && t === 'Nails'));
});

test('a person is measured from its pixels: the top of its body sits under the headline, the rest runs off the foot', () => {
  // light skin and cloth: nothing dark behind the headline, so the person keeps its own height
  const light = { ...person, sheet: sheet(2000, [300, 200, 900, 2000], [230, 200, 180]) };
  const { world, calls } = load({
    lib: { p: light },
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
  // nothing in the way: the focus stands at the house place
  assert.ok(Math.abs(x - 600) < 16, `the focus stands at ${x}`);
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
  // the focus stays in the middle band of the frame: pic stands the picture's point o.at at x
  const focus = x;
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

test('a page of hands cuts closer only when the picture can grow a visible step and stay sharp', () => {
  const h = { subject: 'hands' },
    big = { ...person, ...h, sheet: sheet(2000, [300, 600, 900, 2000]) };
  for (const [lib, cuts] of [
    [{ p: { ...tall, ...h } }, true],
    [{ p: { ...person, ...h } }, true],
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
    // hands stand under the headline, which stays
    assert.ok(calls.some(([n, t]) => n === 'text' && t === 'Nails'));
  }
});

test('a 2400 px master may be drawn twice as large as a 1200 px one and still cut closer', () => {
  const big = { ...person, subject: 'hands', sheet: sheet(2000, [300, 600, 900, 2000]) };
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

test('the brand look overrides the defaults, and a photo with its own ground runs under the headline to the foot', () => {
  const { world, calls } = load({
    lib: { s: { kind: 'shop', h: 1600, px: 3000 } },
    look: { ground: '#f7f3ee', headline: { size: 200 } },
    cut: [{ scene: 'page', beats: 8, pic: 's', head: 'Hello' }],
  });
  world.draw(2);
  assert.equal(calls.find(([n]) => n === 'fill')[1], '#f7f3ee');
  // a brand that sets one part of the headline keeps the house's other parts
  const head = calls.find(([n, t]) => n === 'text' && t === 'Hello');
  assert.ok(head[4] <= 200 && /^600 /.test(head[5]));
  // edge to edge and down to the foot of the frame: no bare band of ground beside or under it
  const [, , x, y, w, h] = calls.find(([n]) => n === 'photo');
  assert.deepEqual([x, w, y + h], [0, 1080, 1920]);
  calls.length = 0;
  world.draw(7);
  assert.ok(calls.find(([n]) => n === 'photo')[6].k > 1);
});

test('a photograph too small to come closer and stay sharp holds its frame instead of cutting', () => {
  const { world, calls } = load({
    lib: { s: { kind: 'shop', h: 1600, px: 1200 } },
    cut: [{ scene: 'page', beats: 8, pic: 's', head: 'Hello' }],
  });
  world.draw(7);
  assert.equal(calls.find(([n]) => n === 'photo')[6].k, 1);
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
  // grey cloth (110) is lifted to near white (143, as a white sleeve in shade) by its tone: a white box there
  // takes the other colour
  const run = (tone) => {
    const cloth = {
      kind: 'work',
      cut: true,
      h: 1600,
      tone,
      sheet: sheet(1600, [0, 300, 1200, 1600], [110, 110, 110]),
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

test('a person whose dark hair would stand behind the black headline is lowered until it does not', () => {
  // a dark body reaching up into the headline: at its own height it darkens the letters
  const dark = { ...person, sheet: sheet(2000, [300, 200, 900, 2000], [30, 25, 25]) };
  const { world, calls } = load({
    lib: { p: dark },
    cut: [{ scene: 'page', beats: 10, pic: 'p', head: 'Nails', cut: 0 }],
  });
  world.draw(5);
  const [, , , y, k, o] = calls.find(([n]) => n === 'pic'),
    bodyTop = y - (o.at[1] - 200) * k;
  assert.ok(bodyTop >= 285 - 20 + 230 + 40, `the body's top stands at ${bodyTop}`);
});

// where a library nailBox stands on the frame, from a recorded pic call
const nailsOnFrame = ([, , x, y, k, o], n) => {
  const fx = o.flip ? -1 : 1,
    xs = [n[0], n[2]].map((sx) => x + (sx - o.at[0]) * k * fx),
    ys = [n[1], n[3]].map((sy) => y + (sy - o.at[1]) * k);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};

test('every nail of a hand stays inside the frame, before the cut and after it (founder, 19 Dec 2026)', () => {
  // the nails run along the right side of the sheet, as real-hand's fingertips do
  // a 2400 px master, sharp enough to cut 1.3 closer round the middle of the hand
  const nailBox = [760, 160, 1140, 700],
    h = {
      ...hands,
      px: 2400,
      nailPx: 200,
      nailBox,
      sheet: sheet(1600, [200, 140, 1150, 1600], [220, 180, 160]),
    };
  const { world, calls } = load({
    lib: { h },
    cut: [{ scene: 'page', beats: 10, pic: 'h', head: 'Any color' }],
  });
  for (const b of [2, 9]) {
    calls.length = 0;
    world.draw(b);
    const [x0, y0, x1, y1] = nailsOnFrame(
      calls.find(([n]) => n === 'pic'),
      nailBox,
    );
    assert.ok(
      x0 >= 0 && y0 >= 0 && x1 <= 1080 && y1 <= 1920,
      `beat ${b}: nails at ${[x0, y0, x1, y1]}`,
    );
  }
});

test('a close keeps every nail inside the frame, coming no closer than they allow', () => {
  const nailBox = [100, 300, 1100, 700],
    h = {
      ...hands,
      kind: 'stock',
      px: 2400,
      nailPx: 200,
      nailBox,
      sheet: sheet(1600, [0, 100, 1200, 1600], [220, 180, 160]),
    };
  const { world, calls } = load({
    lib: { h },
    cut: [{ scene: 'close', beats: 4, pic: 'h', zoom: 1.6 }],
  });
  world.draw(1);
  const [x0, , x1] = nailsOnFrame(
    calls.find(([n]) => n === 'pic'),
    nailBox,
  );
  assert.ok(x0 >= 0 && x1 <= 1080, `nails from ${x0} to ${x1}`);
});

test('a close shows its line whole, and its tag turns white on black cloth as a page does', () => {
  const cloth = {
    kind: 'stock',
    cut: true,
    h: 1600,
    sheet: sheet(1600, [0, 300, 1200, 1600], [10, 10, 10]),
  };
  const { world, calls } = load({
    lib: { h: cloth },
    look: { tag: { alt: { bg: '#ffffff', ink: '#000000' } } },
    cut: [{ scene: 'close', beats: 3, pic: 'h', line: 'จองคิว' }],
  });
  world.draw(1);
  const [, , , said] = calls.find(([n]) => n === 'say'),
    [, ink] = calls.find(([n]) => n === 'shop');
  assert.equal(said.in, 1);
  assert.equal(ink, '#000000');
});

test('a close lowers its picture until the cut foot of the photograph lies off the frame', () => {
  // a short photo whose body runs to its foot: at the house height its straight foot would show
  const short = {
    ...hands,
    kind: 'stock',
    sheet: sheet(900, [0, 200, 1200, 900], [220, 180, 160]),
    h: 900,
  };
  const { world, calls } = load({
    lib: { h: short },
    cut: [{ scene: 'close', beats: 3, pic: 'h' }],
  });
  world.draw(1);
  const [, , , y, k, o] = calls.find(([n]) => n === 'pic');
  assert.ok(y + (900 - o.at[1]) * k >= 1920, `the foot stands at ${y + (900 - o.at[1]) * k}`);
});

test('a sky box on a sky ground is moved off the ground, as a white box is off white cloth (reviewer, 19 Dec 2026)', () => {
  // white cloth on the right half of the sheet only: the alt box (the ground's own colour) must stand on the cloth
  const cloth = {
    kind: 'work',
    cut: true,
    h: 1600,
    sheet: sheet(1600, [0, 300, 1200, 1600], [245, 245, 245]),
  };
  const half = { ...cloth, sheet: sheet(1600, [500, 300, 1200, 1600], [245, 245, 245]) };
  const run = (pic, ground) => {
    const { world, calls } = load({
      lib: { h: pic },
      look: { ground, caption: { alt: '#89ddfa' } },
      cut: [{ scene: 'page', beats: 10, pic: 'h', head: 'Hi', line: 'จองคิว', cut: 0 }],
    });
    world.draw(5);
    return calls.find(([n]) => n === 'say')[3].bg;
  };
  // on a cream ground a sky box over part ground, part cloth is fine
  assert.equal(run(cloth, '#f7f3ee'), '#89ddfa');
  // on a sky ground the box is not left half on the ground: the picture moves or the box stays white
  const { world, calls } = load({
    lib: { h: half },
    look: { ground: '#89ddfa', caption: { alt: '#89ddfa' } },
    cut: [{ scene: 'page', beats: 10, pic: 'h', head: 'Hi', line: 'จองคิว', cut: 0 }],
  });
  world.draw(5);
  const bg = calls.find(([n]) => n === 'say')[3].bg;
  if (bg === '#89ddfa') {
    // the sky box stands on the cloth: the body's left edge lies left of the box's left edge
    const [, , x, , k, o] = calls.find(([n]) => n === 'pic');
    const left = o.flip ? x - (1200 - o.at[0]) * k : x + (500 - o.at[0]) * k;
    assert.ok(left <= 56 - 6, `the cloth starts at ${left}`);
  }
});

test('every page after the first cuts in whole on its beat; only the first rises in', () => {
  const { world } = load({
    lib: { p: person },
    cut: [
      { scene: 'page', beats: 8, pic: 'p', head: 'One', cut: 0 },
      { scene: 'page', beats: 8, pic: 'p', head: 'Two', cut: 0 },
    ],
  });
  assert.match(world.draw(0.01), /opacity:0[;.]/);
  assert.match(world.draw(8.01), /opacity:1;/);
});

test('a cut-out that kept its own background fills the frame as its photograph in a close', () => {
  const kept = { ...hands, close: 'photo', nailBox: [400, 600, 800, 800] };
  const { world, calls } = load({
    lib: { h: kept },
    cut: [
      { scene: 'page', beats: 8, pic: 'h', head: 'Nails', line: 'จองคิว', cut: 0 },
      { scene: 'close', beats: 3, pic: 'h' },
    ],
  });
  calls.length = 0;
  world.draw(9);
  const ph = calls.find(([n]) => n === 'photo');
  assert.ok(ph, 'drawn as a photograph');
  assert.deepEqual(ph.slice(2, 6), [0, 0, 1080, 1920]);
  assert.deepEqual([ph[6].cx, ph[6].cy], [600, 700]);
  assert.ok(!calls.some(([n]) => n === 'pic'));
});

test("the shop's work fills a close as its photograph when its cut-out would leave bare ground over it", () => {
  // a small hand low on its sheet: as a cut-out it would leave the top of the frame bare
  const small = {
    ...hands,
    nailBox: [300, 900, 700, 1100],
    sheet: sheet(1600, [200, 800, 1000, 1400]),
  };
  const { world, calls } = load({
    lib: { h: small },
    cut: [{ scene: 'close', beats: 3, pic: 'h' }],
  });
  world.draw(1);
  assert.ok(
    calls.some(([n]) => n === 'photo'),
    'drawn as its photograph',
  );
  assert.ok(!calls.some(([n]) => n === 'pic'));
  // a found hand in the same place is a fault to choose against, not a photograph
  const found = { ...small, kind: 'stock' };
  const f = load({ lib: { h: found }, cut: [{ scene: 'close', beats: 3, pic: 'h' }] });
  f.world.draw(1);
  assert.ok(
    f.world.faults.some((x) => /bare ground/.test(x)),
    String(f.world.faults),
  );
});

test('a cut-out whose body check failed is shown in a close as its photograph, which still has every finger', () => {
  const lost = { ...hands, finish: { body: 'FAIL' }, nailBox: [300, 500, 900, 800] };
  const { world, calls } = load({
    lib: { h: lost },
    cut: [{ scene: 'close', beats: 3, pic: 'h' }],
  });
  world.draw(1);
  assert.ok(calls.some(([n]) => n === 'photo'));
});

test('at the cut the headline stays unless the person, come closer, fills the frame up to it', () => {
  for (const p of [person, tall]) {
    const { world, calls } = load({
      lib: { p },
      cut: [{ scene: 'page', beats: 10, pic: 'p', head: 'Nails', line: 'จองคิว' }],
    });
    world.draw(8);
    const [, , , y, k, o] = calls.find(([n]) => n === 'pic'),
      top = y + (p.sheet.body[1] - o.at[1]) * k,
      kept = calls.some(([n, t]) => n === 'text' && t === 'Nails');
    // the headline's foot: y0 285, top -20, the house size 320 * 0.95
    assert.ok(kept || top <= 285 - 20 + 320 * 0.95 + 1, `top ${top}, headline kept ${kept}`);
  }
});

test('a hand is never mirrored to clear the words; a person may be', () => {
  // a hand whose body covers the lower left, where the words stand: mirroring would clear them, but it stays
  const left = {
    ...hands,
    kind: 'stock',
    sheet: sheet(1600, [40, 400, 700, 1560], [245, 245, 245]),
  };
  const { world, calls } = load({
    lib: { h: left },
    cut: [{ scene: 'page', beats: 10, pic: 'h', head: 'Hi', line: 'จองคิว', cut: 0 }],
  });
  world.draw(5);
  assert.equal(calls.find(([n]) => n === 'pic')[5].flip, false);
});

test('words that melt into the picture at every place are a fault the film reports, on a page and in a close (reviewers, 19 Dec 2026)', () => {
  const white = {
    kind: 'stock',
    cut: true,
    h: 1600,
    sheet: sheet(1600, [0, 0, 1200, 1600], [245, 245, 245]),
  };
  const page = load({
    lib: { h: white },
    look: { caption: { alt: null }, tag: { alt: null } },
    cut: [{ scene: 'page', beats: 10, pic: 'h', head: 'Hi', line: 'จองคิว', cut: 0 }],
  });
  page.world.draw(5);
  assert.ok(
    page.world.faults.some((f) => f.includes('melts into the picture')),
    page.world.faults.join('; '),
  );
  const close = load({
    lib: { h: white },
    look: { caption: { alt: null }, tag: { alt: null } },
    cut: [{ scene: 'close', beats: 3, pic: 'h', line: 'จองคิว' }],
  });
  close.world.draw(1);
  assert.ok(
    close.world.faults.some((f) => f.includes('melts into the picture')),
    close.world.faults.join('; '),
  );
});

test('the words never stand on the face the library marks; a face under every place is a fault', () => {
  // the face box covers the whole sheet, so every caption spot falls on it
  const faced = {
    ...person,
    face: [0, 0, 1200, 2000],
    sheet: sheet(2000, [300, 200, 900, 2000], [120, 90, 70]),
  };
  const { world } = load({
    lib: { p: faced },
    cut: [{ scene: 'page', beats: 10, pic: 'p', head: 'Nails', line: 'จองคิว', cut: 0 }],
  });
  world.draw(5);
  assert.ok(
    world.faults.some((f) => f.includes('crosses a face')),
    world.faults.join('; '),
  );
  // a face high on the sheet leaves the words free (a sitter wide enough to leave no bare side)
  const high = load({
    lib: {
      p: {
        ...faced,
        face: [450, 200, 750, 500],
        sheet: sheet(2000, [100, 200, 1100, 2000], [120, 90, 70]),
      },
    },
    cut: [{ scene: 'page', beats: 10, pic: 'p', head: 'Nails', line: 'จองคิว', cut: 0 }],
  });
  high.world.draw(5);
  assert.deepEqual([...high.world.faults], []);
});

test('a close of a hand that looks away from its nails is a fault (reviewer, 19 Dec 2026)', () => {
  const nailed = { ...hands, kind: 'stock', nailBox: [300, 500, 700, 900] };
  for (const [at, off] of [
    [[820, 1300], true],
    [[500, 700], false],
  ]) {
    const { world } = load({
      lib: { h: nailed },
      cut: [{ scene: 'close', beats: 3, pic: 'h', at }],
    });
    world.draw(1);
    assert.equal(
      world.faults.some((f) => f.includes('lies off the nails')),
      off,
      world.faults.join('; '),
    );
  }
});

test("the words on a shop photograph move off a white part of it, judged on the photograph's own pixels", () => {
  // the photograph is white in its lower left, where the house place puts the Thai line and the tag
  const shot = {
    kind: 'shop',
    h: 1600,
    px: 3000,
    sheet: sheet(1600, [0, 700, 640, 1600], [245, 245, 245]),
  };
  const { world } = load({
    lib: { s: shot },
    // a sky ground: the white box is no colour of the ground (a photograph has no ground showing through it)
    look: { ground: '#89ddfa', caption: { alt: null } },
    cut: [{ scene: 'page', beats: 8, pic: 's', head: 'Hello', line: 'จองคิว' }],
  });
  const html = String(world.draw(2));
  assert.match(html, /translate\((?!0px,0px)/);
  assert.deepEqual([...world.faults], []);
  // white all over: no spot is clean, and the film says so
  const white = load({
    lib: { s: { ...shot, sheet: sheet(1600, [0, 0, 1200, 1600], [245, 245, 245]) } },
    look: { caption: { alt: null }, tag: { alt: null } },
    cut: [{ scene: 'page', beats: 8, pic: 's', head: 'Hello', line: 'จองคิว' }],
  });
  white.world.draw(2);
  assert.ok(white.world.faults.some((f) => f.includes('melts into the photograph')));
});

test('no word stands on a nail: the Thai line, the tag and the accent keep off the nailBox (reviewers, 19 Dec 2026)', () => {
  // the nails lie over the lower left, where the house place puts the words
  // a hand cut by both sides of its photograph fills the frame's width, so it cannot move out of the way
  const nailed = { ...hands, kind: 'stock', nailBox: [0, 1000, 500, 1400] };
  nailed.sheet = sheet(1600, [0, 400, 1200, 1600], [200, 160, 140]);
  const { world, calls } = load({
    lib: { h: nailed },
    cut: [{ scene: 'page', beats: 10, pic: 'h', head: 'Hi', line: 'จองคิว', cut: 0 }],
  });
  const html = String(world.draw(5));
  if (world.faults.some((f) => f.includes('melts'))) return;
  // the hand may move and the words may move: either way the nails end clear of the words
  const [, , x, y, k, o] = calls.find(([n]) => n === 'pic'),
    [dx, dy] = (html.match(/translate\((-?[\d.]+)px,(-?[\d.]+)px\)/) || [0, 0, 0])
      .slice(1)
      .map(Number),
    nails = [
      x + (0 - o.at[0]) * k,
      y + (1000 - o.at[1]) * k,
      x + (500 - o.at[0]) * k,
      y + (1400 - o.at[1]) * k,
    ],
    words = [56 + dx, 1426 + dy, 56 + 400 + dx, 1430 + 148 + dy];
  assert.ok(
    nails[2] <= words[0] || nails[0] >= words[2] || nails[3] <= words[1] || nails[1] >= words[3],
    `nails ${nails.map(Math.round)} words ${words}`,
  );
});

test('a hand drawn small under the headline, leaving bare ground between them, is a fault', () => {
  const small = {
    ...hands,
    kind: 'stock',
    sheet: sheet(1600, [500, 1100, 1000, 1600], [200, 160, 140]),
  };
  const { world } = load({
    lib: { h: small },
    cut: [{ scene: 'page', beats: 10, pic: 'h', head: 'Hi', cut: 0 }],
  });
  world.draw(5);
  assert.ok(
    world.faults.some((f) => f.includes('bare ground under the headline')),
    world.faults.join('; '),
  );
});

test('a close that leaves bare ground under its picture is a fault, as one over it is', () => {
  // a found hand whose body ends high on its sheet, the rest of the sheet empty
  const high = {
    ...hands,
    kind: 'stock',
    sheet: sheet(1600, [100, 0, 1100, 700], [200, 160, 140]),
  };
  const { world } = load({ lib: { h: high }, cut: [{ scene: 'close', beats: 3, pic: 'h' }] });
  world.draw(1);
  assert.ok(
    world.faults.some((f) => f.includes('above or under the picture')),
    world.faults.join('; '),
  );
});

test('a page that never cuts closer gives one story, not two of the same picture', () => {
  const { world } = load({
    lib: { p: person },
    cut: [
      { scene: 'page', beats: 8, pic: 'p', head: 'A', cut: 0 },
      { scene: 'page', beats: 8, pic: 'p', head: 'B' },
    ],
  });
  assert.equal(world.keys.length, 3);
});

test('a found hand with no face in the library is placed as hands, under the headline', () => {
  const found = {
    kind: 'stock',
    cut: true,
    h: 1600,
    sheet: sheet(1600, [200, 400, 1000, 1400], [200, 160, 140]),
  };
  const { world, calls } = load({
    lib: { h: found },
    cut: [{ scene: 'page', beats: 10, pic: 'h', head: 'Hi', cut: 0 }],
  });
  world.draw(5);
  // hands stand behind the headline in the order of drawing: the picture first, then the headline over it
  const order = calls.filter(([n]) => n === 'text' || n === 'pic').map(([n]) => n);
  assert.deepEqual(order, ['pic', 'text']);
});

test('a faintly tinted near-white cloth melts a white box as white cloth does', () => {
  const lilac = {
    kind: 'stock',
    subject: 'person',
    cut: true,
    h: 1600,
    sheet: sheet(1600, [0, 300, 1200, 1600], [228, 204, 230]),
  };
  const { world, calls } = load({
    lib: { h: lilac },
    look: { caption: { alt: '#89ddfa' } },
    cut: [{ scene: 'page', beats: 10, pic: 'h', head: 'Hi', line: 'จองคิว', cut: 0 }],
  });
  world.draw(5);
  assert.equal(calls.find(([n]) => n === 'say')[3].bg, '#89ddfa');
});

test('a shaded white sleeve melts a white box as white cloth does (reviewer, 19 Dec 2026)', () => {
  const shade = {
    kind: 'stock',
    subject: 'person',
    cut: true,
    h: 1600,
    sheet: sheet(1600, [0, 300, 1200, 1600], [166, 143, 146]),
  };
  const { world, calls } = load({
    lib: { h: shade },
    look: { caption: { alt: '#89ddfa' } },
    cut: [{ scene: 'page', beats: 10, pic: 'h', head: 'Hi', line: 'จองคิว', cut: 0 }],
  });
  world.draw(5);
  assert.equal(calls.find(([n]) => n === 'say')[3].bg, '#89ddfa');
});

test('the accent word keeps a fifth of its size clear of anything dark (reviewer, 19 Dec 2026)', () => {
  const dark = { ...person, sheet: sheet(2000, [300, 200, 900, 2000], [20, 20, 20]) };
  const { world, calls } = load({
    lib: { p: dark },
    cut: [{ scene: 'page', beats: 10, pic: 'p', head: 'Hi', accent: 'hmm.', cut: 0 }],
  });
  const html = String(world.draw(5));
  if (world.faults.length) return;
  const [, , x, y, k, o] = calls.find(([n]) => n === 'pic'),
    [dx, dy] = (html.match(/translate\((-?[\d.]+)px,(-?[\d.]+)px\)/) || [0, 0, 0])
      .slice(1)
      .map(Number),
    xs = [300, 900].map((sx) => (o.flip ? x - (sx - o.at[0]) * k : x + (sx - o.at[0]) * k)),
    body = [Math.min(...xs), y + (200 - o.at[1]) * k, Math.max(...xs), y + (2000 - o.at[1]) * k],
    m = 150 * 0.2 - 1,
    word = [60 + dx - m, 1212.5 + dy - m, 390 + dx + m, 1400 + dy + m];
  assert.ok(
    body[2] <= word[0] || body[0] >= word[2] || body[3] <= word[1] || body[1] >= word[3],
    `body ${body.map(Math.round)} word ${word}`,
  );
});

test('a close that shows the bare photograph gives no story; it stays in the film (reviewer, 19 Dec 2026)', () => {
  const kept = { ...hands, close: 'photo' };
  const { world } = load({
    lib: { p: person, h: kept },
    cut: [
      { scene: 'page', beats: 8, pic: 'p', head: 'Nails' },
      { scene: 'close', beats: 3, pic: 'h' },
      { scene: 'sign', beats: 8 },
    ],
  });
  assert.deepEqual([...world.keys], [3.6, 6.8, 11 + 8 * 0.85]);
  assert.equal(world.scenes.length, 3);
});

test('a word that finds no clear place is named in the fault with its cause (worker, 19 Dec 2026)', () => {
  // a sitter in white from head to foot, wide in the frame, and no other colour for the white box
  const snow = { ...person, sheet: sheet(2000, [100, 40, 1100, 2000], [245, 245, 245]) };
  const { world } = load({
    lib: { p: snow },
    look: { caption: { alt: null } },
    cut: [{ scene: 'page', beats: 10, pic: 'p', head: 'Hi', line: 'จองคิว', cut: 0 }],
  });
  world.draw(5);
  assert.ok(
    world.faults.some((f) => /at every place tried .*the Thai line melts into the picture/.test(f)),
    world.faults.join('\n'),
  );
});

test('a page that leaves wide bare ground beside a narrow picture is a fault (reviewer, 19 Dec 2026)', () => {
  const run = (body) =>
    load({
      lib: { p: { ...person, sheet: sheet(2000, body) } },
      cut: [{ scene: 'page', beats: 10, pic: 'p', head: 'Hi', cut: 0 }],
    }).world;
  const narrow = run([590, 200, 610, 2000]);
  narrow.draw(5);
  assert.ok(
    narrow.faults.some((f) => f.includes('bare ground beside the picture')),
    narrow.faults.join('\n'),
  );
  const wide = run([0, 200, 1200, 2000]);
  wide.draw(5);
  assert.ok(!wide.faults.some((f) => f.includes('beside the picture')), wide.faults.join('\n'));
});

test('a piece with no accent word on any page is a fault when the look asks for one in every piece', () => {
  const run = (cut) =>
    load({ lib: { p: person }, look: { accent: { every: true } }, cut }).world.faults;
  assert.ok(
    run([{ scene: 'page', beats: 8, pic: 'p', head: 'Hi' }]).some((f) => f.includes('accent word')),
  );
  assert.ok(
    !run([{ scene: 'page', beats: 8, pic: 'p', head: 'Hi', accent: 'yes.' }]).some((f) =>
      f.includes('no page carries'),
    ),
  );
});

test('a photograph starts just under the headline letters it really has', () => {
  const shot = {
    kind: 'shop',
    h: 1600,
    px: 3000,
    sheet: sheet(1600, [0, 0, 1200, 1600], [200, 200, 200]),
  };
  const top = (head) => {
    const { world, calls } = load({
      lib: { s: shot },
      cut: [{ scene: 'page', beats: 8, pic: 's', head, cut: 0 }],
    });
    world.draw(2);
    return calls.find(([n]) => n === 'photo')[3];
  };
  // no descender: the photograph rises to the baseline; a descender keeps the room under it
  assert.ok(top('New nails.') < top('Big day'), `${top('New nails.')} ${top('Big day')}`);
  assert.ok(top('New nails.') <= 285 - 20 + 320 * 0.76 + 28 + 1);
});

test('a photograph page keeps every nail inside its window under the headline (reviewer, 19 Dec 2026)', () => {
  const shot = (nailBox) => ({
    kind: 'work',
    h: 1600,
    px: 3000,
    nailBox,
    sheet: sheet(1600, [0, 0, 1200, 1600], [200, 160, 140]),
  });
  const run = (nb) => {
    const { world } = load({
      lib: { s: shot(nb) },
      look: { ground: '#89ddfa' },
      cut: [{ scene: 'page', beats: 8, pic: 's', head: 'Holiday', cut: 0 }],
    });
    world.draw(2);
    return world.faults.some((f) => f.includes("out of the photograph's window"));
  };
  // nails at the top of the photograph fall behind the headline band; nails in its middle stand in the window
  assert.equal(run([300, 0, 900, 200]), true);
  assert.equal(run([400, 700, 800, 900]), false);
});

test('a page with no Thai line is a fault when the look asks for one on every page', () => {
  const run = (line) =>
    load({
      lib: { p: person },
      look: { caption: { every: true } },
      cut: [{ scene: 'page', beats: 8, pic: 'p', head: 'Hi', line }],
    }).world.faults.some((f) => f.includes('has no Thai line'));
  assert.equal(run(undefined), true);
  assert.equal(run('จองคิว'), false);
});

test("a template's kept place holds the picture still whatever the words, and the world reports it to keep (19 Dec 2026)", () => {
  // the person of the test above that moves to clear the words: kept at x 700, mirrored, lowered 80, it stays there
  const leftBody = { ...person, sheet: sheet(2000, [40, 200, 700, 1960]) };
  const at = (head, place) => {
    const { world, calls } = load({
      lib: { p: leftBody },
      cut: [{ scene: 'page', beats: 10, pic: 'p', head, line: 'จองคิว', cut: 0, place }],
    });
    world.draw(5);
    const [, , x, y, , o] = calls.find(([n]) => n === 'pic');
    return { x, y, flip: o.flip, kept: world.places()[0] };
  };
  const found = at('Nails'),
    place = { story: { x: 700, flip: true, spot: 0, dy: 80 } },
    a = at('Nails', place),
    b = at('Gift', place);
  assert.equal(a.x, 700);
  assert.equal(a.flip, true);
  assert.deepEqual([b.x, b.y, b.flip], [a.x, a.y, a.flip]);
  assert.equal(a.y - at('Nails', { story: { ...place.story, dy: 0 } }).y, 80);
  // what the engine found by itself is what it reports for a template to keep
  assert.equal(found.kept.x, found.x);
  assert.equal(found.kept.flip, !!found.flip);
  // and kept, it gives back the very same frame
  const again = at('Nails', { story: found.kept });
  assert.deepEqual([again.x, again.y, again.flip], [found.x, found.y, found.flip]);
  // the world lives in its own context: its objects are compared by their values
  assert.deepEqual({ ...a.kept }, place.story);
  // a place kept for the feed only leaves the story to the engine
  assert.equal(at('Nails', { feed: place.story }).x, found.x);
});

test('a close is measured once per size of frame and drawn the same on every beat (20 Dec 2026)', () => {
  // the stage draws every frame of the film: a close, the same frame on every beat, must not be searched again each time
  const { world, ctx } = load({
    lib: { p: person },
    cut: [
      { scene: 'page', beats: 8, pic: 'p', head: 'Nails', line: 'จองคิว', cut: 0 },
      { scene: 'close', beats: 3, pic: 'p' },
    ],
  });
  world.draw(2);
  const measure = ctx.wide;
  let measured = 0;
  ctx.wide = (...a) => (measured++, measure(...a));
  const first = world.draw(8.2);
  assert.ok(measured > 0);
  measured = 0;
  assert.equal(world.draw(9.5), first);
  assert.equal(world.draw(10.9), first);
  assert.equal(measured, 0);
  // the feed is a frame of its own, measured for itself
  const story = ctx.F;
  ctx.F = { w: 1080, h: 1350, y0: 40, label: 1143 };
  world.draw(9.5);
  assert.ok(measured > 0);
  ctx.F = story;
  assert.equal(world.draw(9.5), first);
});

test('the placement search finds exactly what the plain search found, to the last digit (20 Dec 2026)', () => {
  // the search measures each pixel once per test, each place once whatever the caption spot, and leaves a place as
  // soon as it cannot win; what it finds must not move. These are what the plain search (every sample tested in
  // turn, every place measured whole, every frame of a close searched again) found for three posts that run its
  // paths: the whole search ending on the least bad place, a box of the ground's own colour and the brand's other
  // colours on a mirrored person with a face, and hands with their nails marked, the accent word and a close
  const feed = { w: 1080, h: 1350, y0: 40, label: 1143 };
  const posts = {
    dark: {
      lib: { p: tall },
      cut: [{ scene: 'page', beats: 10, pic: 'p', head: 'Nails', line: 'จองคิว' }],
    },
    sky: {
      look: {
        ground: '#89ddfa',
        caption: { alt: '#89ddfa' },
        tag: { alt: { bg: '#ffffff', ink: '#000000' } },
      },
      lib: {
        p: {
          ...person,
          face: [350, 220, 650, 560],
          sheet: {
            ...sheet(2000, [40, 200, 700, 1960], [240, 240, 240]),
            parts: [
              [40, 200, 700, 1960],
              [700, 1200, 1100, 1700],
            ],
          },
        },
      },
      cut: [
        { scene: 'page', beats: 10, pic: 'p', head: 'Holiday', line: 'จองคิวได้เลย', accent: 'Hmm.' },
        { scene: 'close', beats: 3, pic: 'p' },
      ],
    },
    hands: {
      look: { caption: { alt: '#89ddfa' } },
      lib: {
        h: {
          ...hands,
          nailBox: [380, 500, 820, 760],
          sheet: {
            ...hands.sheet,
            rgb: [240, 240, 240],
            parts: [
              [200, 400, 1000, 1400],
              [100, 900, 300, 1500],
            ],
          },
        },
      },
      cut: [
        { scene: 'page', beats: 8, pic: 'h', head: 'Sunday', line: 'ทำเล็บ', accent: 'wow' },
        { scene: 'close', beats: 3, pic: 'h', at: [600, 620] },
      ],
    },
  };
  // each page before and after its cut, each close once, in the story and the feed: [frame height, beat, the
  // picture's [x, y, k, mirrored] or null, where the words stand, the line's box colour]
  const found = (post) => {
    const { world, calls, ctx } = load(post),
      got = [];
    for (const F of [ctx.F, feed]) {
      ctx.F = F;
      world.scenes.forEach(([beats, from], i) => {
        for (const b of post.cut[i].scene === 'page'
          ? [from + 0.2, from + beats * 0.9]
          : [from + 0.2]) {
          calls.length = 0;
          const html = world.draw(b),
            p = calls.find(([n]) => n === 'pic');
          got.push([
            F.h,
            b,
            p ? [p[2], p[3], p[4], !!p[5].flip] : null,
            html
              .match(/translate\((-?[\d.]+)px,(-?[\d.]+)px\)/)
              ?.slice(1)
              .map(Number) ?? null,
            calls.find(([n]) => n === 'say')?.[3].bg ?? null,
          ]);
        }
      });
    }
    return { got, faults: [...world.faults] };
  };
  const want = {
    dark: {
      got: [
        [1920, 0.2, [676, 996.4000000000001, 0.7678571428571429, false], null, '#ffffff'],
        [1920, 9, [676, 996.4000000000001, 0.7678571428571429, false], null, '#ffffff'],
        [1350, 0.2, [628, 660.4000000000001, 0.6020408163265306, false], null, '#ffffff'],
        [1350, 9, [628, 660.4000000000001, 0.6020408163265306, false], null, '#ffffff'],
      ],
      faults: [
        'p (story): at every place tried the Thai line melts into the picture',
        'p (feed): at every place tried the Thai line melts into the picture',
      ],
    },
    sky: {
      got: [
        [1920, 0.2, [484, 916.4000000000001, 0.8551136363636364, false], null, '#89ddfa'],
        [1920, 9, [484, 916.4000000000001, 0.8551136363636364, false], null, '#89ddfa'],
        [1920, 10.2, [540, 806.4, 0.97, false], null, '#89ddfa'],
        [1350, 0.2, [596, 580.4000000000001, 0.6704545454545454, true], [0, -390], '#ffffff'],
        [1350, 9, [596, 580.4000000000001, 0.8715909090909091, true], [0, -390], '#ffffff'],
        [1350, 10.2, [540, 567, 0.97, false], null, '#89ddfa'],
      ],
      faults: [
        'p (story, close): the close leaves 17% of the frame bare ground above or under the picture',
      ],
    },
    hands: {
      got: [
        [1920, 0.2, [644, 1156.1, 0.97, false], null, '#89ddfa'],
        [1920, 7.2, [644, 1156.1, 0.97, false], null, '#89ddfa'],
        [1920, 8.2, null, null, '#ffffff'],
        [1350, 0.2, [644, 586.8909090909091, 0.9690909090909091, false], null, '#89ddfa'],
        [1350, 7.2, [644, 586.8909090909091, 0.9690909090909091, false], null, '#89ddfa'],
        [1350, 8.2, null, null, '#ffffff'],
      ],
      faults: [
        'h (story): the page leaves 19% of the frame bare ground under the headline: use a picture that fills it, or show this one as a close',
      ],
    },
  };
  for (const [name, post] of Object.entries(posts)) {
    const { got, faults } = found(post);
    assert.deepEqual(JSON.parse(JSON.stringify(got)), want[name].got, name);
    assert.deepEqual(faults, want[name].faults, name);
  }
});
