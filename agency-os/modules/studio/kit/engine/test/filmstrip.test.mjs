import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// values made inside the world's own context: compared by what they hold
const eq = (a, b, m) => assert.deepEqual(JSON.parse(JSON.stringify(a)), b, m);
const SOURCE = readFileSync(new URL('../filmstrip.js', import.meta.url), 'utf8');
const STORY = { w: 1080, h: 1920 },
  FEED = { w: 1080, h: 1350 };

const LIB = {
  // the shop's hand: a cut-out whose photograph runs off its left and foot
  hand: {
    kind: 'work',
    cut: true,
    h: 1110,
    px: 2178,
    nailBox: [700, 130, 1150, 650],
    box: [2, 158, 1128, 1106],
    touches: 'LB',
  },
  bag: {
    kind: 'work',
    cut: true,
    h: 2133,
    px: 1600,
    nailBox: [90, 1040, 630, 1430],
    finish: { skin: 'retouched' },
  },
  hol: { kind: 'work', h: 2133, px: 1500, nailBox: [75, 575, 1025, 1542] },
  cup: { kind: 'work', h: 1600, px: 1500, nailBox: [500, 700, 1100, 1240] },
  found: { kind: 'stock', h: 1200, px: 1200 },
  wide: { kind: 'work', h: 1200, px: 1200, nailBox: [0, 500, 1200, 560] },
};

// loads filmstrip.js the way the stage does, with the stage's parts as plain functions that record their arguments
const load = (cut, o = {}) => {
  const calls = [];
  const rec =
    (name) =>
    (...a) => {
      calls.push([name, ...a]);
      return `<${name}:${typeof a[0] === 'string' ? a[0] : ''}>`;
    };
  const ctx = {
    W: {},
    POST: { cut },
    BRAND: {
      name: 'Shop Nails',
      shopLabel: 'Shop • Town',
      colours: { paper: '#f7f3ee', ink: '#000000', signature: '#89ddfa' },
      fonts: { accent: 'Rock Salt' },
      look: { scenes: { ground: '#89ddfa', caption: { alt: '#89ddfa' } } },
      end: { word: 'Shop', punch: 'Nails' },
    },
    LIB: o.lib || LIB,
    F: o.F || STORY,
    keep: [],
    FACE: () => ({ headline: 'Montserrat', text: 'Montserrat', thai: 'Anuphan' }),
    SMALL: () => "'Montserrat','Anuphan'",
    wide: (t) => [...t].length * 0.5,
    fit: (t, f, max) => Math.floor(max / ([...t].length * 0.6)),
    cl: (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)),
    out: (x) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 4),
    inOut: (x) => Math.min(1, Math.max(0, x)),
    lerp: (a, b, x) => a + (b - a) * x,
    go: (b, at, len = 0.5, ease = (v) => Math.min(1, Math.max(0, v))) => ease((b - at) / len),
    fill: rec('fill'),
    text: rec('text'),
    say: rec('say'),
    pic: rec('pic'),
    sign: rec('sign'),
  };
  vm.createContext(ctx);
  vm.runInContext(SOURCE, ctx);
  return { w: ctx.W.filmstrip, ctx, calls };
};
const CUT = [
  {
    scene: 'roll',
    beats: 8,
    strips: [
      [{ pic: 'hand', ground: true }, 'bag', 'hol'],
      ['cup', 'hol', 'bag'],
    ],
    mark: [0, 0],
    head: 'Pick',
    accent: 'yours.',
    line: 'งานจริงจากร้าน',
  },
  { scene: 'zoom', beats: 10, line: 'สีเจลมือ 750 บาท' },
  {
    scene: 'roll',
    beats: 8,
    strips: [
      ['hol', 'bag'],
      ['cup', 'hol'],
    ],
    line: 'ชอบเซ็ตไหน',
  },
  { scene: 'sign', beats: 10 },
];

test('the film lays its scenes end to end, and a zoom takes the marked frame of the roll before it', () => {
  const { w } = load(CUT);
  eq(w.scenes, [
    [8, 0, 8],
    [10, 8, 18],
    [8, 18, 26],
    [10, 26, 36],
  ]);
  assert.equal(w.parts.spans[1].roll, w.parts.spans[0]);
  eq(w.pictures, ['hand', 'bag', 'hol', 'cup']);
  eq(w.faults, []);
  // the world moves every picture itself: the stage's push-in stays off
  assert.equal(w.push, false);
});

test('a roll holds one or two strips of one to four frames, its mark names a frame, its film is the shop own', () => {
  const { w } = load([
    { scene: 'roll', beats: 4, strips: [['bag'], ['bag'], ['bag']], mark: [5, 0] },
    {
      scene: 'roll',
      beats: 4,
      strips: [
        ['bag', 'bag', 'bag', 'bag', 'bag'],
        ['found', { pic: 'hol', ground: true }, 'none'],
      ],
    },
    { scene: 'sign', beats: 6 },
  ]);
  const has = (s) =>
    assert.ok(
      w.faults.some((f) => f.includes(s)),
      s,
    );
  has('one or two strips');
  has('a strip holds one to four frames');
  has('"mark" [5,0] names no frame');
  has('found: the film holds the shop');
  has('hol: "ground" needs its cut-out');
  has('no picture "none"');
});

test('a zoom without a marked roll before it, a zoom with a headline, an unknown scene and no sign are faults', () => {
  const { w } = load([
    { scene: 'zoom', beats: 4, head: 'Big' },
    { scene: 'pan', beats: 4 },
  ]);
  const has = (s) =>
    assert.ok(
      w.faults.some((f) => f.includes(s)),
      s,
    );
  has('a zoom comes right after a roll with a "mark"');
  has('a zoom carries a line, not a headline');
  has('no scene "pan"');
  has('no closing sign');
});

test('a strip is as long as its frames on the 38 mm pitch, and drawn to 135 film', () => {
  const { w } = load(CUT);
  const { MM, lengthOf, film } = w.parts;
  assert.equal(lengthOf(1), 38);
  assert.equal(lengthOf(3), 1 + 3 * 38 - 2 + 1);
  const svg = film(3, 10, 4);
  assert.match(svg, /width:350px;height:1140px/);
  // 8 perforations a frame on each edge, cut where the film is cut
  const perfs = (svg.match(/rx="0.5" fill="#000"/g) || []).length;
  assert.ok(perfs >= 2 * 8 * 3 && perfs <= 2 * (8 * 3 + 2), String(perfs));
  // our own edge printing: the brand's name and frame numbers, no maker's stock or speed
  assert.match(svg, /SHOP NAILS/);
  for (const n of [4, 5, 6]) assert.match(svg, new RegExp(`>${n}<`));
  assert.doesNotMatch(svg, /160|KODAK|FUJI/);
  assert.equal(MM.imgX * 2 + MM.imgW, MM.w);
});

test('a photograph covers its frame, its nails a margin in, never past its own pixels', () => {
  const { w } = load(CUT);
  const win = [240, 360],
    q = w.parts.crop({ pic: 'cup' }, ...win),
    nb = LIB.cup.nailBox,
    X = (x) => win[0] / 2 + (x - q.at[0]) * q.k,
    Y = (y) => win[1] / 2 + (y - q.at[1]) * q.k;
  assert.ok(q.k >= Math.max(win[0] / 1200, win[1] / 1600) - 1e-9, 'covers');
  assert.ok(q.k <= (0.97 * 1500) / 1200);
  assert.ok(X(nb[0]) >= 0 && X(nb[2]) <= win[0]);
  assert.ok(Y(nb[1]) >= 0 && Y(nb[3]) <= win[1]);
  // the photograph itself fills the window to its edges
  assert.ok(q.at[0] - win[0] / 2 / q.k >= 0 && q.at[0] + win[0] / 2 / q.k <= 1200);
  eq(w.faults, []);
});

test('a cut-out on the ground keeps its straight edges out of the frame', () => {
  const { w } = load(CUT);
  const q = w.parts.crop({ pic: 'hand', ground: true }, 720, 1080);
  assert.ok(q.at[0] - 360 / q.k >= LIB.hand.box[0] + 2);
  assert.ok(q.at[1] + 540 / q.k <= LIB.hand.box[3] - 2);
  const tight = load(CUT, {
    lib: { ...LIB, hand: { ...LIB.hand, touches: 'LRTB', box: [650, 100, 1200, 700] } },
  }).w;
  tight.parts.crop({ pic: 'hand', ground: true }, 720, 1080);
  assert.ok(tight.faults.some((f) => f.includes('straight edge')));
});

test('nails that do not fit one frame are a fault', () => {
  const { w } = load(CUT);
  w.parts.crop({ pic: 'wide' }, 240, 360);
  assert.ok(w.faults.some((f) => f.includes('wide (story): its nails do not fit one frame')));
});

test('the strips glide past each other inside the frame, under the words, for the whole roll', () => {
  const { w } = load(CUT);
  const s = w.parts.spans[0],
    { LOOK, lengthOf } = w.parts;
  let last = null;
  for (let b = 0.7; b < 8; b += 0.5) {
    const { list, words } = w.parts.rollLayout(s, b);
    for (const st of list) {
      assert.ok(st.y >= words.foot - 1, `strip top ${st.y} under the words at ${b}`);
      assert.ok(
        st.y + lengthOf(st.frames.length) * st.s <= LOOK.story.foot + 1,
        `strip foot at ${b}`,
      );
      assert.ok(st.x >= 0 && st.x + 35 * st.s <= 1080);
    }
    if (last) {
      assert.ok(list[0].y < last[0].y, 'the first strip glides up');
      assert.ok(list[1].y > last[1].y, 'the second glides down');
    }
    last = list;
  }
});

test('the middle of a frame follows its strip turn', () => {
  const { w } = load(CUT);
  const flat = { x: 100, y: 200, s: 10, rot: 0 };
  eq(w.parts.middle(flat, 1), [100 + 17.5 * 10, 200 + (1 + 38 + 18) * 10]);
  const [x] = w.parts.middle({ ...flat, rot: 90 }, 0);
  assert.ok(Math.abs(x - (100 - 19 * 10)) < 1e-6);
});

test('the zoom pushes from the marked frame on the roll to that frame alone, its foot above the words', () => {
  const { w } = load(CUT);
  const z = w.parts.spans[1],
    { LOOK, rollLayout, middle, zoomAt, MM } = w.parts,
    from = rollLayout(w.parts.spans[0], 8 - 1e-3).list[0],
    start = zoomAt(z, 8),
    there = zoomAt(z, 9.5);
  assert.ok(Math.abs(start.sc - from.s) < 1e-9);
  assert.deepEqual(
    [start.cx, start.cy].map((v) => Math.round(v)),
    [...middle(from, 0)].map((v) => Math.round(v)),
  );
  assert.equal(there.sc, LOOK.story.zoom);
  assert.equal(there.cx, 540);
  assert.equal(there.rot, 0);
  // the cut piece ends at its foot, the words under it stay clear
  assert.ok(Math.abs(there.cy + (MM.imgH / 2 + 1) * there.sc - LOOK.story.pieceFoot) < 1e-6);
});

test('after it arrives the camera leans 12% in, then back, so the frame never stands still', () => {
  const { w } = load(CUT);
  const { lean } = w.parts;
  assert.equal(lean(0.5), 1);
  assert.equal(lean(1.2 + 4.4), 1);
  assert.ok(Math.abs(lean(1.2 + 4.5 + 0.6) - 1.12) < 1e-9);
  assert.ok(Math.abs(lean(1.2 + 9 + 0.6) - 1) < 1e-9);
  // leaning in, the frame's top stays on the screen
  const z = w.parts.zoomAt(w.parts.spans[1], 8 + 6.5),
    top = z.cy - (18 + 1) * z.sc;
  assert.ok(top >= 0 && z.sc > 30);
});

test('the pencil is one loop round its frame, drawn on as it goes', () => {
  const { w } = load(CUT);
  const d = w.parts.loop(10);
  assert.match(d, /^M /);
  assert.equal((d.match(/ C /g) || []).length, 46);
  assert.equal(w.parts.pencil(10, 0, 0, 0), '');
  assert.match(w.parts.pencil(10, 0, 0, 0.25), /stroke-dashoffset="0.75"/);
  assert.match(w.parts.pencil(10, 0, 0, 1), /stroke="#89ddfa"/);
});

test('a roll shows its headline, accent, Thai line in the caption box and the tag; the film keeps every colour', () => {
  const { w, calls } = load(CUT);
  w.draw(7.5);
  const texts = calls.filter(([n]) => n === 'text').map(([, t, , , , , , o]) => [t, o.role]);
  eq(texts.slice(0, 2), [
    ['Pick', 'headline'],
    ['yours.', 'headline'],
  ]);
  assert.ok(texts.some(([t, r]) => t === 'Shop • Town' && r === 'shop'));
  const said = calls.find(([n]) => n === 'say');
  assert.equal(said[1], 'งานจริงจากร้าน');
  assert.equal(said[3].bg, '#89ddfa');
  // positive film: no filter on any frame
  for (const [n, , , , , o] of calls.filter(([n]) => n === 'pic'))
    assert.equal(o.filter, undefined, n);
  // a cut-out shows on the ground, a photograph as itself, a retouched one with its skin laid over it
  assert.ok(calls.some(([n, id, , , , o]) => n === 'pic' && id === 'hand' && o.photo === false));
  assert.equal(calls.filter(([n, id]) => n === 'pic' && id === 'bag').length, 4);
});

test('a line too long for one row, a headline too long, an accent with no room are faults', () => {
  const { w } = load([
    {
      scene: 'roll',
      beats: 6,
      strips: [['bag']],
      head: 'Absolutely gorgeous sets',
      accent: 'all of them, every single one.',
      line: 'ก'.repeat(60),
    },
    { scene: 'sign', beats: 6 },
  ]);
  w.draw(5);
  const has = (s) =>
    assert.ok(
      w.faults.some((f) => f.includes(s)),
      s,
    );
  has('too long for one row');
  has('is too long: at most one short line');
  has('has no room after the headline');
});

test('the zoom shows the frame cut from its strip, its line and the tag; the roll fades as the push begins', () => {
  const { w, calls } = load(CUT);
  const early = w.draw(8.1);
  assert.match(early, /opacity:0\.7/);
  calls.length = 0;
  const html = w.draw(12);
  assert.ok(calls.some(([n, t]) => n === 'say' && t === 'สีเจลมือ 750 บาท'));
  assert.ok(calls.some(([n, t]) => n === 'text' && t === 'Shop • Town'));
  eq(
    calls.filter(([n]) => n === 'pic').map(([, id]) => id),
    ['hand'],
  );
  assert.doesNotMatch(html, /stroke-dashoffset/);
});

test('the sign closes the film in the brand colours', () => {
  const { w, calls } = load(CUT);
  w.draw(30);
  const s = calls.find(([n]) => n === 'sign');
  eq(s[2], { bg: '#f7f3ee', ink: '#000000', dot: '#89ddfa' });
});

test('the stills: each roll settled, each zoom arrived and leaned, the sign; the feed holds each zoom', () => {
  const { w } = load(CUT);
  eq(w.keys, [6.8, 9.8, 14.5, 24.8, 34.5]);
  eq(w.feed, [9.8]);
});

test('a feed frame fits the zoomed frame and its words inside the feed', () => {
  const { w, ctx } = load(CUT);
  ctx.F = FEED;
  const z = w.parts.zoomAt(w.parts.spans[1], 10),
    { MM, LOOK } = w.parts;
  assert.ok(z.cy - (MM.imgH / 2 + 1) * z.sc >= 0);
  assert.ok(z.cy + (MM.imgH / 2 + 1) * z.sc <= LOOK.feed.words);
  assert.ok(35 * z.sc <= 1080);
});

test('places keeps where each roll stood its strips and each zoom its frame', () => {
  const { w } = load(CUT);
  const p = w.places();
  assert.equal(p.length, 4);
  assert.equal(p[0].length, 2);
  assert.ok(p[0][0].s > 0);
  eq(Object.keys(p[1]), ['cx', 'cy', 's']);
  assert.equal(p[3], null);
});

test('capFits and headSize measure a line in the frame', () => {
  const { w } = load(CUT);
  assert.equal(w.parts.capFits('สั้น'), true);
  assert.equal(w.parts.capFits('ก'.repeat(80)), false);
  assert.equal(w.parts.headSize('Pick'), 140);
  assert.ok(w.parts.headSize('Absolutely gorgeous sets') < 140);
});
