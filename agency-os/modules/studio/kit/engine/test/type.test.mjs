import test from 'node:test';
import assert from 'node:assert/strict';
import { load, texts, plain, BRAND, FMT } from './stage-stub.mjs';

// pictures on 1200-wide sheets: the shop's hand, a cup with no nails marked, a found hand, a set the library ties to
// a price, a picture too small to fill a window, a whole photograph sharing its cut-out's nail box
const LIB = {
  hand: { kind: 'work', h: 1500, nailBox: [400, 500, 800, 800] },
  cup: { kind: 'work', h: 1600 },
  found: { kind: 'stock', h: 1200, nailBox: [100, 100, 300, 300] },
  set: {
    kind: 'work',
    h: 1500,
    nailBox: [500, 600, 700, 800],
    price: '2,000 baht for the set (set-2000)',
  },
  tiny: { kind: 'work', h: 1500 },
  wide: { kind: 'work', h: 1500, nailBox: [0, 100, 1200, 300] },
  shelf: { kind: 'work', h: 1500, wholeOf: 'hand' },
};
const WIDTHS = {
  hand: 2400,
  cup: 2400,
  found: 2400,
  set: 2400,
  wide: 2400,
  shelf: 2400,
  tiny: 300,
};
const type = (cut, o = {}) => load('type.js', { cut, lib: LIB, widths: WIDTHS, ...o });
const mask = (more = {}) => ({
  scene: 'mask',
  beats: 8,
  pic: 'cup',
  head: 'ANY',
  under: 'COLOUR.',
  ...more,
});
const words = (more = {}) => ({
  scene: 'words',
  beats: 9,
  pic: 'hand',
  over: 'ONE PRICE.',
  head: '750',
  ...more,
});

test('a sheet is read once: pages in order, grounds signature, ink and paper in turn, the sign on paper', () => {
  const { world } = type([
    mask(),
    words(),
    words({ pic: undefined, head: 'NO EXTRAS.', over: undefined }),
    words({ ground: 'ink' }),
    { scene: 'sign', beats: 8 },
  ]);
  const S = world.parts.spans;
  assert.deepEqual(
    S.map((s) => s.g),
    ['signature', 'ink', 'paper', 'ink', 'paper'],
  );
  assert.deepEqual(plain(world.scenes), [
    [8, 0, 8],
    [9, 8, 17],
    [9, 17, 26],
    [9, 26, 35],
    [8, 35, 43],
  ]);
  // a page of two lines once its first is in (the filled word alone; the window with its light line) and once
  // whole, a page of one line once whole, the sign
  assert.deepEqual(
    world.keys.map((k) => +k.toFixed(2)),
    [0.7, 7.04, 9.95, 16.1, 24.92, 27.95, 34.1, 41.8],
  );
  assert.deepEqual(plain(world.feed), [16.1, 34.1]);
  assert.deepEqual(plain(world.pictures), ['cup', 'hand']);
  assert.equal(world.push, false);
  assert.deepEqual(plain(world.faults), []);
});

test('a sheet that cannot be set is a fault, named by its page', () => {
  const { world } = type([
    { scene: 'poster', beats: 4 },
    { scene: 'mask', beats: 0, head: 'X' },
    { scene: 'words', beats: 4 },
    words({ pic: 'nothing' }),
    words({ ground: 'gold' }),
    words({ over: 'ONLY 750', under: '1,200', accent: 'from 990', head: 'X' }),
  ]);
  // and the world still draws every page it can
  for (let b = 0; b < 24; b += 2) world.draw(b);
  const f = world.faults.join('\n');
  for (const m of [
    'page 1: no scene "poster" in type (mask, words, sign)',
    'page 2: a scene needs beats',
    'page 2: a mask needs its word (head) and a photograph (pic)',
    'page 3: a words page needs its head',
    'page 4: no picture "nothing"',
    'page 5: no ground "gold" (paper, signature or ink)',
    'page 6: the price 750 stands in over: a price stands in head',
    'page 6: the price 1,200 stands in under: a price stands in head',
    'page 6: the price 990 stands in accent: a price stands in head',
  ])
    assert.ok(f.includes(m), m);
});

test('beside a price: never a found picture of nails, never a set the library ties to another price', () => {
  const { world } = type([
    words({ pic: 'found' }),
    words({ pic: 'set' }),
    words({ pic: 'set', head: '2,000' }),
  ]);
  const f = world.faults.join('\n');
  assert.ok(f.includes('page 1: found is a found picture of nails beside the price 750'));
  assert.ok(f.includes('page 2: set is the 2,000 set (library price); it never stands beside 750'));
  assert.ok(!f.includes('page 3'));
  assert.deepEqual(plain(world.parts.prices('ONE 1,200 or 99')), ['1,200']);
});

test('colours: ink or paper by contrast, the signature colour as an accent only where it reads, boxes that do not melt', () => {
  const { inkOn, accentOn, boxOn, contrast, PAL } = type([mask()]).world.parts;
  assert.equal(Math.round(contrast('#000000', '#ffffff')), 21);
  assert.equal(inkOn('ink'), PAL.paper);
  assert.equal(inkOn('signature'), PAL.ink);
  assert.equal(accentOn('ink'), PAL.signature);
  assert.equal(accentOn('paper'), PAL.ink);
  assert.equal(boxOn('paper', [{ bg: '#ffffff' }, { bg: '#89ddfa' }]).bg, '#89ddfa');
});

test('ink is measured with the letter-spacing canvas leaves out; the advance is the box the stage measures', () => {
  const { inkOf, advance } = type([mask()]).world.parts;
  assert.equal(inkOf('ABCD', 900, 'Montserrat', 100, -0.02).r, 240 - 6);
  assert.equal(inkOf('ABCD', 900, 'Montserrat', 100).fa, 95);
  assert.equal(+advance('ABCD', 900, 'Montserrat', -0.02).toFixed(4), 2.32);
});

test('the band runs from the format top to over the caption', () => {
  const { world, use } = type([mask()]);
  assert.deepEqual(plain(world.parts.band()), { top: 262, bottom: 1426 - 4 - 42, h: 1380 - 262 });
  use('feed');
  assert.deepEqual(plain(world.parts.band()), { top: 40, bottom: 1143 - 4 - 30, h: 1109 - 40 });
});

test('each line is set edge to edge by its advance, capped; the accent smaller', () => {
  const { world } = type([mask({ accent: 'mix it.' }), words()]);
  const { linesOf, spans } = world.parts;
  const [a, b, c] = linesOf(spans[0]);
  // ANY would fit at 574 px: capped at 440
  assert.deepEqual([a.t, a.mask, a.size], ['ANY', true, 440]);
  assert.equal(b.size, Math.floor(1000 / (7 * 0.58)));
  assert.deepEqual([c.accent, c.size], [true, 120]);
  const [o, h] = linesOf(spans[1]);
  assert.deepEqual([o.t, o.w, o.size], ['ONE PRICE.', 400, Math.floor(1000 / 5.8)]);
  assert.deepEqual([h.t, h.w], ['750', 900]);
});

test('lines are stacked ink to ink and clear of the stage box; a turned accent keeps its tilt clear', () => {
  const { world } = type([mask({ accent: 'mix it.' })]);
  const { stack, linesOf, spans, LOOK } = world.parts;
  const { lines, bottom } = stack(linesOf(spans[0]), 100, 28);
  const [a, b, c] = lines;
  // the first line's ink starts at the top
  assert.equal(a.base - a.q.a, 100);
  // ink to ink at least the gap
  assert.ok(b.base - b.q.a >= a.base + a.q.d + 28 - 1e-9);
  // the stage's middle three fifths of each box do not meet
  const mid = (l) => [
    l.base - l.q.fa + 0.2 * (l.q.fa + l.q.fd),
    l.base - l.q.fa + 0.8 * (l.q.fa + l.q.fd),
  ];
  assert.ok(mid(b)[0] > mid(a)[1]);
  assert.ok(mid(c)[0] - c.turn > mid(b)[1]);
  assert.ok(c.turn > 0 && LOOK.tilt === 5);
  assert.equal(bottom, c.base + c.q.d);
  // shrunk together by f
  assert.equal(stack(linesOf(spans[0]), 0, 28, 0.5).lines[0].size, 220);
});

test('layout: the window at the band top takes the room the lines leave; without one the lines stand mid-band', () => {
  const { world } = type([words(), words({ pic: undefined })]);
  const { layout, spans } = world.parts;
  const P = layout(spans[0]);
  assert.equal(P.win.x, 40);
  assert.equal(P.win.y, 262);
  assert.equal(P.win.w, 1000);
  // the lines take 456.4 px from their first ink: the window gets the rest less a gap
  assert.equal(+P.win.h.toFixed(1), 1118 - 456.4 - 28);
  assert.equal(+(P.lines[0].base - P.lines[0].q.a).toFixed(1), +(262 + P.win.h + 28).toFixed(1));
  const Q = layout(spans[1]);
  assert.equal(Q.win, null);
  const first = Q.lines[0].base - Q.lines[0].q.a,
    last = Q.lines[1].base + Q.lines[1].q.d;
  assert.equal(Math.round(first - 262), Math.round(1380 - last));
});

test('layout: a line too long to stand large, or lines that leave no window, is a fault', () => {
  const { world } = type([
    words({ head: 'A VERY MUCH TOO LONG LINE OF WORDS' }),
    words({ head: '750', over: 'O', under: 'X', accent: 'abc' }),
  ]);
  world.parts.layout(world.parts.spans[0]);
  assert.ok(
    world.faults.some((m) =>
      m.includes('"A VERY MUCH TOO LONG LINE OF WORDS" is too long to stand large'),
    ),
  );
  // only a brand that lets lines stand larger than the house cap can crowd the window out
  const brand = { ...BRAND, look: { ...BRAND.look, type: { cap: { feed: 1000 } } } };
  const { world: w2 } = type([words({ over: 'I', head: 'II' })], { brand, fmt: 'feed' });
  w2.parts.layout(w2.parts.spans[0]);
  assert.ok(w2.faults.some((m) => m.includes('page 1 (feed): its lines do not fit the frame')));
});

test('placeOf: a line stands at the side, its baseline where it was stacked; the accent ends at the right', () => {
  const { world } = type([mask({ accent: 'mix it.' })]);
  const { layout, placeOf, spans } = world.parts;
  const [a, , c] = layout(spans[0]).lines;
  const p = placeOf(a);
  assert.equal(p.left, 40);
  assert.equal(p.top, a.base - ((a.size - 1.2 * a.size) / 2 + 0.95 * a.size));
  assert.deepEqual(plain(p.ink), { x: 40, y: a.base - a.q.a, w: a.q.r, h: a.q.a + a.q.d });
  const q = placeOf(c);
  assert.ok(q.left + q.adv <= 1040 - 2);
});

test('frame: a photograph covers its box on its nails, grows slowly, never past its own pixels', () => {
  const { world } = type([words()]);
  const { frame, spans } = world.parts;
  const R = { x: 40, y: 262, w: 1000, h: 600 },
    q = frame(spans[0], R, 'w');
  assert.equal(q.cover, 1000 / 1200);
  assert.equal(q.k0, q.cover);
  assert.equal(+q.k1.toFixed(4), +((1000 / 1200) * 1.25).toFixed(4));
  assert.deepEqual(plain(q.kept), { at: [600, 650], k: 0.8333 });
  assert.deepEqual(plain(world.faults), []);
  // a whole photograph takes its cut-out's nails
  assert.deepEqual(plain(world.parts.nailBox('shelf')), [400, 500, 800, 800]);
  assert.equal(world.parts.nailBox('cup'), null);
});

test('frame: a kept crop (template lock) stands; too small a picture, or nails that cannot fit, is a fault', () => {
  const s = { ...words(), place: { story: { at: [640, 700], k: 0.9 } } };
  const { world } = type([s, words({ pic: 'tiny' }), words({ pic: 'wide' })]);
  const { frame, spans } = world.parts;
  const R = { x: 40, y: 262, w: 1000, h: 600 };
  const q = frame(spans[0], R, 'a');
  assert.equal(q.k0, 0.9);
  assert.deepEqual(plain(q.kept.at), [640, 700]);
  frame(spans[1], R, 'b');
  frame(spans[2], { x: 40, y: 262, w: 600, h: 600 }, 'c');
  assert.ok(
    world.faults.includes('b: tiny is too small for its box: it would be enlarged 3.33 times'),
  );
  assert.ok(
    world.faults.some((m) => m.startsWith('c: the nails of wide do not fit in the window')),
  );
});

test('standsApart: the share of a photograph inside a word that does not melt into the ground', () => {
  const sky = [137, 221, 250];
  const { world } = type([mask()], { pixels: () => sky });
  assert.equal(world.parts.standsApart('cup', 0, 0, 600, 300, 'signature'), 0);
  assert.equal(world.parts.standsApart('cup', 0, 0, 600, 300, 'ink'), 1);
  assert.equal(world.parts.standsApart('nothing', 0, 0, 600, 300, 'ink'), 1);
  // drawn on a canvas from the picture's own pixels (2400 wide: twice the sheet)
  let seen = null;
  type([mask()], {
    pixels: (img, ...r) => ((seen = [img.src, ...r]), [0, 0, 0]),
  }).world.parts.standsApart('cup', 10, 20, 300, 100, 'paper');
  assert.deepEqual(seen, ['../pictures/cup.jpg', 20, 40, 600, 200]);
});

test('a filled word: padded, the photograph clipped to its letters, loose for the stage, checked by the world', () => {
  const { world, calls } = type([mask()]);
  const html = world.draw(6);
  const t = texts(calls).find((x) => x.t === 'ANY');
  assert.equal(t.x, 40 - 80);
  assert.ok(t.o.style.includes('padding:0 80px'));
  assert.ok(t.o.style.includes('background:url(../pictures/cup.jpg)'));
  assert.ok(t.o.style.includes('background-clip:text'));
  assert.ok(html.includes('data-loose'));
  assert.deepEqual(plain(world.faults), []);
  const melt = type([mask()], { pixels: () => [137, 221, 250] }).world;
  melt.draw(6);
  assert.ok(
    melt.faults.includes(
      'page 1 (story): only 0% of cup inside "ANY" stands apart from the ground: another picture or ground',
    ),
  );
  const tight = type([mask()]);
  tight.ctx.F = { ...FMT.story, safe: [900, 1590] };
  tight.world.draw(6);
  assert.ok(tight.world.faults.includes('page 1 (story): "ANY" leaves the safe area'));
});

test('lines rise into place on their beats, eased; the accent is turned and wiped on', () => {
  const { world, calls } = type([mask({ accent: 'mix it.' })]);
  world.draw(0.4);
  // lead 0.15, rise 0.5: ANY is a half up at 0.4
  const any = texts(calls).find((x) => x.t === 'ANY');
  assert.equal(any.o.a, 0.5);
  assert.ok(!texts(calls).some((x) => x.t === 'COLOUR.'));
  calls.length = 0;
  world.draw(7);
  const acc = texts(calls).find((x) => x.t === 'mix it.');
  assert.ok(acc.o.style.includes('rotate(-5deg)'));
  assert.ok(acc.o.style.includes('clip-path:inset(-40% 0% -40% -10%)'));
  assert.equal(texts(calls).find((x) => x.t === 'COLOUR.').o.style, 'transform:translateY(0px)');
});

test('the window opens from its middle and its photograph comes slowly closer', () => {
  const { world, calls } = type([words()]);
  const html = world.draw(0.4);
  assert.ok(/clip-path:inset\([\d.]+px 40px [\d.]+px 40px\)/.test(html));
  const [, id, x, y, w, , o] = calls.find((c) => c[0] === 'photo');
  assert.deepEqual([id, x, y, w], ['hand', 40, 262, 1000]);
  calls.length = 0;
  world.draw(8.9);
  const late = calls.find((c) => c[0] === 'photo')[6];
  assert.ok(late.k > o.k && late.k <= 1.25);
});

test('caption and tag: boxes that do not melt; during a turn the tag keeps the ground it stands on', () => {
  const { world, calls } = type([
    words({ line: 'on sky' }),
    words({ line: 'on black' }),
    words({ line: 'on cream' }),
  ]);
  world.draw(5);
  world.draw(12);
  world.draw(22);
  // white melts into the cream ground only
  assert.deepEqual(
    calls.filter((c) => c[0] === 'say').map((c) => c[3].bg),
    ['#ffffff', '#ffffff', '#89ddfa'],
  );
  calls.length = 0;
  // 0.05 beats into the turn the black ground has not reached the tag yet: the tag stays black on sky
  world.draw(9.05);
  const tags = calls.filter((c) => c[0] === 'shop').map((c) => c[2].style);
  assert.ok(tags.at(-1).includes('background:#000000'));
  calls.length = 0;
  world.draw(9.45);
  assert.ok(
    calls
      .filter((c) => c[0] === 'shop')
      .at(-1)[2]
      .style.includes('background:#ffffff'),
  );
});

test('a turn: the ground rises over the page before; on a ground of the same colour the page before fades', () => {
  const { world } = type([
    words({ ground: 'ink' }),
    words({ ground: 'paper' }),
    words({ ground: 'paper', head: '1,000' }),
  ]);
  const rising = world.draw(9.25);
  assert.ok(rising.includes('top:960px;width:1080px;height:1920px;background:#f7f3ee'));
  assert.ok(rising.includes('background:#000000'));
  const fading = world.draw(18.25);
  assert.ok(fading.includes('opacity:0.5'));
  assert.ok(
    fading.indexOf('top:0px;width:1080px;height:1920px;background:#f7f3ee') <
      fading.indexOf('opacity:0.5'),
  );
});

test('the sign: word and punch at one size, the lines, the contact line on a bar of the signature colour', () => {
  const { world, calls } = type([{ scene: 'sign', beats: 8 }]);
  world.draw(7);
  const t = texts(calls);
  const w = t.find((x) => x.t === 'Shop'),
    p = t.find((x) => x.t === 'Nails');
  assert.equal(w.size, p.size);
  assert.ok(w.font.startsWith('400') && p.font.startsWith('900'));
  assert.ok(t.some((x) => x.t === 'Mall 2'));
  const name = t.find((x) => x.t === 'LINE'),
    rest = t.find((x) => x.t === 'Shop @mall');
  assert.equal(rest.o.align, 'r');
  assert.equal(name.colour, '#000000');
  assert.ok(calls.some((c) => c[0] === 'box' && c[5] === 'background:#89ddfa' && c[3] === 1000));
  assert.ok(!calls.some((c) => c[0] === 'say'));
  // the post's own end lines take the brand's place
  const { world: w2, calls: c2 } = type([{ scene: 'sign', beats: 8 }], { end: ['Open daily'] });
  w2.draw(7);
  assert.ok(
    texts(c2).some((x) => x.t === 'Open daily') && !texts(c2).some((x) => x.t === 'Mall 2'),
  );
});

test('places (template lock): the crop of every window and filled word, nothing for the sign', () => {
  const { world } = type([mask(), words(), { scene: 'sign', beats: 8 }]);
  const P = plain(world.places());
  assert.equal(P.length, 3);
  assert.deepEqual(Object.keys(P[0]), ['at', 'k']);
  assert.deepEqual(P[1].at, [600, 650]);
  assert.equal(P[2], null);
});

test('draw past the end holds the last page; another brand brings its own colours, faces and look', () => {
  const { world, calls } = type([mask()]);
  world.draw(99);
  assert.ok(texts(calls).some((x) => x.t === 'ANY'));
  const brand = {
    ...BRAND,
    colours: { paper: '#ffffff', signature: '#123456', ink: '#111111' },
    fonts: { headline: 'Inter', accent: 'Caveat' },
    look: { scenes: { tag: { bg: '#222222' } }, type: { tilt: 8, cap: { story: 300 } } },
  };
  const o = type([mask()], { brand }).world;
  assert.equal(o.parts.PAL.signature, '#123456');
  assert.equal(o.parts.LOOK.tilt, 8);
  assert.deepEqual(plain(o.parts.LOOK.cap), { story: 300, feed: 340 });
  assert.equal(o.parts.LOOK.tag.bg, '#222222');
  assert.deepEqual(plain(o.faces.map((f) => f[0])), [
    "900 100px 'Inter'",
    "400 100px 'Inter'",
    "400 100px 'Caveat'",
  ]);
  assert.equal(o.parts.linesOf(o.parts.spans[0])[0].size, 300);
});
