import test from 'node:test';
import assert from 'node:assert/strict';
import { load, texts, plain, METRIC, BRAND } from './stage-stub.mjs';

// pictures on 1200-wide sheets: a hand cut-out, a whole photograph, a found sitter with gloves, a found hand, a
// set the library ties to a price
const LIB = {
  hand: {
    kind: 'work',
    cut: true,
    h: 1200,
    box: [100, 100, 1100, 1200],
    touches: 'B',
    nailBox: [400, 200, 800, 500],
  },
  shot: { kind: 'work', h: 1500, nailBox: [500, 600, 700, 800] },
  corner: { kind: 'work', h: 1500, nailBox: [0, 0, 300, 300] },
  sitter: {
    kind: 'stock',
    cut: true,
    h: 1800,
    face: [500, 300, 700, 500],
    box: [300, 200, 900, 1800],
    touches: 'B',
    headX: 600,
    nails: 'gloved',
  },
  slim: {
    kind: 'stock',
    cut: true,
    h: 1800,
    face: [550, 300, 650, 400],
    box: [500, 200, 700, 1800],
    touches: 'LR',
    headX: 600,
    nails: 'hidden',
  },
  found: { kind: 'stock', h: 1200, nailBox: [100, 100, 300, 300] },
  set: {
    kind: 'work',
    h: 1500,
    nailBox: [500, 600, 700, 800],
    price: '2,000 baht for the set (set-2000); never beside 750',
  },
  tiny: { kind: 'work', h: 1500 },
  nobox: { kind: 'stock', cut: true, h: 1800, face: [500, 300, 700, 500] },
};
const WIDTHS = {
  hand: 2400,
  shot: 2400,
  corner: 2400,
  sitter: 2400,
  slim: 2400,
  set: 2400,
  tiny: 300,
};
const grid = (cut, o = {}) => load('grid.js', { cut, lib: LIB, widths: WIDTHS, ...o });
const page = (cells, beats = 9, more = {}) => ({ scene: 'page', beats, cells, ...more });

test('the grid: 2 columns and 4 rows inside the margin, the same cells in the story and the feed', () => {
  const { world, use } = grid([page([])]);
  const { rect } = world.parts;
  assert.deepEqual(plain(rect([0, 0])), { x: 40, y: 40, w: 492, h: 448 });
  assert.deepEqual(plain(rect([1, 2])), { x: 548, y: 968, w: 492, h: 448 });
  assert.deepEqual(plain(rect([0, 0, 2, 2])), { x: 40, y: 40, w: 1000, h: 912 });
  use('feed');
  assert.deepEqual(plain(rect([1, 3])), { x: 548, y: 1007, w: 497, h: 308 });
  assert.equal(world.parts.geo().m, 35);
});

test('colours: ink or paper by contrast, the signature colour as an accent only where it reads', () => {
  const { inkOn, accentOn, boxOn, contrast, PAL } = grid([page([])]).world.parts;
  assert.equal(Math.round(contrast('#000000', '#ffffff')), 21);
  assert.equal(inkOn('ink'), PAL.paper);
  assert.equal(inkOn('signature'), PAL.ink);
  assert.equal(accentOn('ink'), PAL.signature);
  // sky on cream reads too faintly for an accent
  assert.equal(accentOn('paper'), PAL.ink);
  const boxes = [{ bg: '#ffffff' }, { bg: '#89ddfa' }];
  assert.equal(boxOn('paper', boxes).bg, '#89ddfa');
  assert.equal(boxOn('signature', boxes).bg, '#ffffff');
});

test('ink is measured with the letter-spacing canvas leaves out, and a line is fitted and placed by its ink', () => {
  const { world, calls } = grid([page([])]);
  const { inkOf, fitInk, inkLine } = world.parts;
  const q = inkOf('ABCD', 800, 'Montserrat', 100, -0.02);
  assert.equal(q.r, 4 * 60 + 3 * -0.02 * 100);
  assert.equal(fitInk('ABCD', 800, 'Montserrat', 480), 200);
  inkLine('AB', {
    x: 100,
    base: 500,
    size: 100,
    weight: 800,
    family: 'Montserrat',
    colour: '#000',
  });
  const [t] = texts(calls);
  // the ink's left edge at x, the baseline at `base` inside a line box as tall as the size
  assert.equal(t.x, 100);
  assert.equal(t.y, 500 - ((100 - (95 + 25)) / 2 + 95));
});

test('a sheet is read once: cells open one a beat, a cell the page before had stays, a block splits into its cells', () => {
  const block = { kind: 'word', cell: [0, 0, 2, 1], word: 'HELLO' };
  const { world } = grid([
    page([
      block,
      { kind: 'photo', cell: [0, 1, 1, 2], pic: 'shot' },
      { kind: 'number', cell: [1, 1], big: '18' },
    ]),
    page(
      [
        { kind: 'number', cell: [0, 0], big: '2,000', ground: 'ink' },
        { kind: 'word', cell: [1, 0], word: 'ALL' },
        { kind: 'photo', cell: [0, 1, 1, 2], pic: 'shot' },
      ],
      9,
    ),
    { scene: 'sign', beats: 8 },
  ]);
  const [a, b] = world.parts.spans;
  assert.deepEqual(
    a.cells.map((c) => c.beat),
    [0, 1, 2],
  );
  // the photograph stays put from page 1 to the end of page 2
  assert.equal(b.cells[2].stays, true);
  assert.equal(b.cells[2].since, 1);
  assert.equal(a.cells[1].until, 18);
  // the two cells of page 2's top row grow out of page 1's block, and open once it has split
  assert.equal(b.cells[0].parent, a.cells[0]);
  assert.equal(b.cells[1].parent, a.cells[0]);
  assert.equal(b.cells[0].beat, 9 + world.parts.LOOK.split);
  assert.deepEqual(plain(world.faults), []);
});

test('a sheet that cannot be drawn is a fault, named by page and cell', () => {
  const { world } = grid([
    page(
      [
        { kind: 'poster', cell: [0, 0] },
        { kind: 'word', cell: [1, 3, 2, 1], word: 'X' },
        { kind: 'photo', cell: [0, 1], pic: 'nothing' },
        { kind: 'number', cell: [0, 2] },
        { kind: 'list', cell: [1, 2], items: [] },
        { kind: 'word', cell: [1, 1] },
        { kind: 'cutout', cell: [0, 3], pic: 'shot' },
      ],
      3,
    ),
    page(
      [
        { kind: 'empty', cell: [0, 0, 2, 2] },
        { kind: 'empty', cell: [1, 1] },
      ],
      2,
    ),
    { scene: 'sign', beats: 0, pic: 'shot' },
    { scene: 'chorus', beats: 2 },
  ]);
  // and the world still draws every page it can
  for (let b = 0; b < 8; b += 0.5) world.draw(b);
  const f = world.faults.join('\n');
  for (const m of [
    'page 1 cell 1: no kind "poster"',
    'page 1 cell 2: its cell [col, row, cols, rows] must lie in the 2 x 4 grid',
    'page 1 cell 3: no picture "nothing"',
    'page 1 cell 4: a number cell needs its number (big)',
    'page 1 cell 5: a list needs its items',
    'page 1 cell 6: a word cell needs its word',
    'page 1 cell 7: shot has no cut-out',
    'page 1: its last cell opens after the page ends',
    'page 2: cells 1 and 2 share a square of the grid',
    "page 3: the sign's foot takes a cut-out",
    'page 3: a scene needs beats',
    'page 4: no scene "chorus"',
  ])
    assert.ok(f.includes(m), m);
});

test('words lie in a band: under the safe top in the story, above the caption, inside their cell', () => {
  const { world, use } = grid([page([])]);
  const { band, rect } = world.parts;
  assert.deepEqual(plain(band(rect([0, 0]))), { top: 262, bottom: 456, h: 194 });
  assert.equal(band(rect([0, 3])).bottom, 1426 - 4 - 28);
  use('feed');
  assert.equal(band(rect([0, 0])).top, 67);
});

test('word lines are stacked ink to ink and by the stage box, the accent under them; too long is a fault', () => {
  const { world, calls } = grid([
    page([{ kind: 'word', cell: [0, 0, 2, 2], word: 'HOW/MANY', accent: 'nails?' }]),
  ]);
  world.draw(5);
  const t = texts(calls),
    how = t.find((x) => x.t === 'HOW'),
    many = t.find((x) => x.t === 'MANY'),
    acc = t.find((x) => x.t === 'nails?');
  // both lines at one size: at most the one that fits the longer to the cell's inside (936 px), then shrunk till
  // the two lines and the accent stand in the band
  assert.equal(how.size, many.size);
  assert.ok(
    many.size < Math.floor((936 * 100) / (4 * 60 + 3 * -2)) && many.size >= world.parts.LOOK.least,
  );
  // each line's box (0.95 up, 0.25 down) inside the cell, and HOW above MANY above the accent
  for (const x of [how, many, acc]) assert.ok(x.y >= 40 && x.y + x.size <= 952, x.t);
  assert.ok(how.y < many.y && many.y < acc.y);
  assert.ok(acc.o.style.includes('rotate(-4deg)'));
  const { world: w2 } = grid([
    page([{ kind: 'word', cell: [0, 0], word: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ' }]),
  ]);
  w2.draw(5);
  assert.ok(w2.faults.some((m) => m.includes('does not fit its cell')));
});

test('stack gives each line a baseline inside its cell, or null when the lines do not fit', () => {
  const { stack, inkOf, rect } = grid([page([])]).world.parts;
  const q = inkOf('AB', 800, 'Montserrat', 100);
  const set = stack(rect([0, 1]), [{ q }, { q }], 8);
  assert.equal(set[1], 504 + 448 - 32);
  assert.equal(set[0], set[1] - 70 - 8 - 0 > set[1] - 100 - 25 + 0 ? set[0] : set[0]);
  assert.ok(set[0] < set[1] - 70);
  const big = inkOf('AB', 800, 'Montserrat', 400);
  assert.equal(stack(rect([0, 1]), [{ q: big }, { q: big }], 8), null);
});

test('numbers ending on one row share one size; the label stands above, the unit on the baseline', () => {
  const { world, calls } = grid([
    page([
      { kind: 'number', cell: [0, 1], big: '1,200', label: 'two', unit: 'baht' },
      { kind: 'number', cell: [1, 1], big: '9', label: 'one' },
    ]),
  ]);
  world.draw(5);
  const t = texts(calls),
    a = t.find((x) => x.t === '1,200'),
    b = t.find((x) => x.t === '9'),
    unit = t.find((x) => x.t === 'baht');
  assert.equal(a.size, b.size);
  assert.ok(a.size >= world.parts.LOOK.least);
  // the unit's ink ends at the cell's inside right edge
  assert.equal(Math.round(unit.x + 4 * 0.6 * unit.size), 532 - 32);
  assert.ok(t.find((x) => x.t === 'two').y < a.y);
  assert.ok(world.parts.numberAt(world.parts.spans[0].cells[0], a.size) !== null);
});

test('a list draws a rule and an accent square before each item, one item a beat', () => {
  const { world, calls } = grid([
    page([{ kind: 'list', cell: [1, 1, 1, 2], title: 'All in', items: ['one', 'two', 'three'] }]),
  ]);
  world.draw(1.2);
  const t = texts(calls);
  assert.equal(t.find((x) => x.t === 'one').o.a, 1);
  assert.ok(t.find((x) => x.t === 'two').o.a < 1);
  assert.equal(t.find((x) => x.t === 'three').o.a, 0);
  assert.ok(calls.some((c) => c[0] === 'box' && c[4] === 2));
});

test('a photograph fills its cell on its nails, never past its own pixels, every nail inside the cell', () => {
  const { world } = grid([page([{ kind: 'photo', cell: [0, 1, 1, 2], pic: 'shot' }])]);
  const { spans, rect, photoPlace, nailBox, onFrame } = world.parts;
  const c = spans[0].cells[0],
    R = rect(c.cell),
    q = photoPlace(c, R, 'w');
  // cover first, then 2% a beat over its 9 beats
  assert.equal(q.k0, 912 / 1500);
  assert.equal(+q.k1.toFixed(4), +((912 / 1500) * 1.18).toFixed(4));
  const [x, y] = q.centre(q.k1),
    n = onFrame(nailBox('shot'), x, y, R.x + R.w / 2, R.y + R.h / 2, q.k1);
  assert.ok(
    n.x >= R.x + 12 &&
      n.x + n.w <= R.x + R.w - 12 &&
      n.y >= R.y + 12 &&
      n.y + n.h <= R.y + R.h - 12,
  );
  assert.deepEqual(plain(world.faults), []);
  assert.deepEqual(plain(q.kept), { at: [600, 700], k: +(912 / 1500).toFixed(4) });
});

test('a photograph whose nails cannot fit its cell, or too small for it, is a fault', () => {
  const lib = { ...LIB, wide: { kind: 'work', h: 1500, nailBox: [0, 100, 1200, 300] } };
  const { world } = load('grid.js', {
    cut: [
      page([
        { kind: 'photo', cell: [0, 0], pic: 'wide' },
        { kind: 'photo', cell: [1, 0], pic: 'tiny' },
      ]),
    ],
    lib,
    widths: WIDTHS,
  });
  world.draw(5);
  assert.ok(world.faults.some((m) => m.includes('the nails of wide do not fit in its cell')));
  assert.ok(world.faults.some((m) => m.includes('tiny is too small for its cell')));
});

test('a kept place (template lock) is honoured: the crop a template proved stays', () => {
  const c0 = page([{ kind: 'photo', cell: [0, 1, 1, 2], pic: 'shot' }]);
  c0.place = { story: { cells: [{ at: [620, 720], k: 0.7 }] } };
  const { world } = grid([c0]);
  const { spans, rect, photoPlace } = world.parts;
  const q = photoPlace(spans[0].cells[0], rect([0, 1, 1, 2]), 'w');
  assert.equal(q.k0, 0.7);
  assert.deepEqual(plain(q.kept.at), [620, 720]);
  assert.deepEqual(plain(world.places()[0].cells[0]), { at: [620, 720], k: 0.7 });
});

test('a person stands in a cell by the face, the photograph cut edges out of it; a hand grows on its nails', () => {
  const { world } = grid([
    page([
      { kind: 'cutout', cell: [1, 1, 1, 2], pic: 'sitter' },
      { kind: 'cutout', cell: [0, 1, 1, 2], pic: 'hand' },
    ]),
  ]);
  const { spans, rect, cutPlace, onFrame } = world.parts;
  const [p, h] = spans[0].cells;
  const R = rect(p.cell),
    q = cutPlace(p, R, 'w');
  assert.equal(+q.k.toFixed(4), +((492 * 0.3) / 200).toFixed(4));
  const face = onFrame(LIB.sitter.face, q.ax, q.ay, q.x, q.y, q.k1);
  assert.ok(face.x >= R.x && face.x + face.w <= R.x + R.w && face.y >= R.y);
  // its body runs past the cell's foot, where the photograph cut it
  assert.ok(onFrame(LIB.sitter.box, q.ax, q.ay, q.x, q.y, q.k).y + 1600 * q.k > R.y + R.h);
  const H = rect(h.cell),
    r = cutPlace(h, H, 'w');
  // the nails' room: (492 - 24) / 400; the hand opens on beat 1 of 9, so it starts 16% smaller and grows to it
  assert.equal(h.until - h.since, 8);
  assert.equal(+r.k1.toFixed(4), +(468 / 400).toFixed(4));
  assert.equal(+r.k.toFixed(4), +(468 / 400 / 1.16).toFixed(4));
  assert.deepEqual(plain(world.faults), []);
});

test('a cut-out whose cut edges show, that has no box, or whose face its cell cuts is a fault', () => {
  const { world } = grid([
    page([
      { kind: 'cutout', cell: [0, 0], pic: 'slim' },
      { kind: 'cutout', cell: [1, 0], pic: 'nobox' },
    ]),
  ]);
  world.draw(5);
  assert.ok(world.faults.some((m) => m.includes("a straight edge of slim's photograph shows")));
  assert.ok(world.faults.some((m) => m.includes('nobox has no box')));
});

test('beside a price: never a found picture of nails, never a set the library ties to another price', () => {
  const { world, ctx } = grid([
    page([
      { kind: 'number', cell: [0, 0], big: '750' },
      { kind: 'photo', cell: [0, 1, 1, 2], pic: 'found' },
      { kind: 'photo', cell: [1, 1, 1, 2], pic: 'set' },
    ]),
    page([
      { kind: 'number', cell: [0, 0], big: '2,000' },
      { kind: 'cutout', cell: [1, 1, 1, 2], pic: 'sitter' },
      { kind: 'photo', cell: [0, 1, 1, 2], pic: 'set' },
    ]),
  ]);
  assert.ok(ctx);
  assert.deepEqual(plain(world.parts.prices(world.parts.spans[0])), ['750']);
  const f = world.faults.join('\n');
  assert.ok(f.includes('page 1: found is a found picture of nails beside the price 750'));
  assert.ok(f.includes('page 1: set is the 2,000 set (library price); it never stands beside 750'));
  assert.ok(!f.includes('page 2'));
});

test('the caption and the tag take the box that does not melt into the cell under them', () => {
  const { world, calls } = grid([
    page([], 4, { line: 'on cream' }),
    page([{ kind: 'number', cell: [0, 3, 2, 1], big: '1', ground: 'signature' }], 4, {
      line: 'on sky',
    }),
    page([{ kind: 'number', cell: [0, 3, 2, 1], big: '1', ground: 'ink' }], 4, {
      line: 'on black',
    }),
  ]);
  const says = () => calls.filter((c) => c[0] === 'say').map((c) => c[3].bg);
  const tags = () => calls.filter((c) => c[0] === 'shop').map((c) => c[2].style);
  world.draw(3);
  world.draw(7);
  world.draw(11);
  assert.deepEqual(says(), ['#89ddfa', '#ffffff', '#ffffff']);
  assert.ok(tags()[0].includes('background:#000000'));
  assert.ok(tags()[2].includes('background:#ffffff'));
  // both moved onto the grid's text line, 72 px from the edge
  assert.equal(world.parts.captionAt().x, 72);
  assert.equal(
    world.parts.under(world.parts.spans[2].cells, 80, 1500),
    world.parts.spans[2].cells[0],
  );
  assert.equal(world.parts.under([], 80, 1500), null);
});

test('no words on nails: the Thai line over a photograph of nails is a fault', () => {
  const { world } = grid([
    page([{ kind: 'photo', cell: [0, 3, 2, 1], pic: 'corner' }], 4, { line: 'abc' }),
  ]);
  world.draw(3);
  assert.ok(
    world.faults.some((m) => m.includes('corner (story): the Thai line stands on its nails')),
  );
});

test('keys: half a page open and all of it, the sign once whole; the feed at each page full', () => {
  const { world } = grid([
    page(
      [
        { kind: 'word', cell: [0, 0, 2, 1], word: 'A' },
        { kind: 'photo', cell: [0, 1, 1, 2], pic: 'shot' },
        { kind: 'number', cell: [1, 1], big: '1' },
        { kind: 'empty', cell: [1, 2] },
      ],
      10,
    ),
    page(
      [
        { kind: 'photo', cell: [0, 1, 1, 2], pic: 'shot' },
        { kind: 'empty', cell: [1, 2] },
      ],
      6,
    ),
    { scene: 'sign', beats: 8, pic: 'sitter' },
  ]);
  assert.deepEqual(plain(world.keys), [1.55, 9, 15.4, 22.8]);
  assert.deepEqual(plain(world.feed), [9, 15.4]);
  assert.deepEqual(plain(world.scenes), [
    [10, 0, 10],
    [6, 10, 16],
    [8, 16, 24],
  ]);
  assert.deepEqual(plain(world.pictures), ['shot', 'sitter']);
  assert.equal(world.push, false);
  assert.equal(world.places()[2], null);
});

test('keys wait for a cell to be whole: a list once its last item is in', () => {
  const { world } = grid([
    page(
      [
        { kind: 'word', cell: [0, 0, 2, 1], word: 'A' },
        { kind: 'list', cell: [0, 1, 1, 2], items: ['one', 'two', 'three', 'four'] },
        { kind: 'photo', cell: [1, 1, 1, 2], pic: 'shot' },
      ],
      10,
    ),
  ]);
  const [a, l, p] = world.parts.spans[0].cells;
  assert.deepEqual([a.whole, l.whole, p.whole], [0.5, 1 + 0.5 + 3, 2.5]);
  // two of three cells whole: the word and the photograph, not the list caught after its first item
  assert.deepEqual(plain(world.keys), [2.55, 9]);
});

test('draw: a split block grows its cells out of it with the gutters closed, its colour turning', () => {
  const { world, calls } = grid([
    page([{ kind: 'word', cell: [0, 0, 2, 1], word: 'A' }], 4),
    page(
      [
        { kind: 'number', cell: [0, 0], big: '1', ground: 'ink' },
        { kind: 'word', cell: [1, 0], word: 'B', ground: 'signature' },
      ],
      4,
    ),
  ]);
  const { closed, rect } = world.parts;
  // the right cell starts half a gutter wider on its left, where it meets its sibling
  assert.deepEqual(plain(closed(rect([0, 0, 2, 1]), rect([1, 0]))), {
    x: 540,
    y: 40,
    w: 500,
    h: 448,
  });
  world.draw(4);
  const grounds = calls.filter((c) => c[0] === 'box' && /background:/.test(c[5]));
  assert.ok(grounds.some((c) => c[1] === 540 && c[3] === 500 && c[5].includes('#000000')));
  calls.length = 0;
  world.draw(4.6);
  assert.ok(calls.some((c) => c[0] === 'box' && c[1] === 548 && c[5].includes('#89ddfa')));
});

test('draw: the sign merges the cells into one frame of ink with the brand words, a sitter in its foot', () => {
  const { world, calls } = grid([
    page([{ kind: 'word', cell: [0, 0], word: 'A', ground: 'signature' }], 4),
    { scene: 'sign', beats: 8, pic: 'sitter' },
  ]);
  world.draw(4.3);
  assert.ok(calls.some((c) => c[0] === 'box' && /mix\(#89ddfa,#000000/.test(c[5])));
  calls.length = 0;
  world.draw(10);
  const t = texts(calls);
  assert.ok(
    calls.some(
      (c) =>
        c[0] === 'box' && c[1] === 40 && c[3] === 1000 && c[4] === 1376 && c[5].includes('#000000'),
    ),
  );
  assert.equal(t.find((x) => x.t === 'Shop').colour, '#f7f3ee');
  assert.equal(t.find((x) => x.t === 'Nails').colour, '#89ddfa');
  assert.equal(t.find((x) => x.t === 'LINE: Shop @mall').colour, '#89ddfa');
  assert.ok(calls.some((c) => c[0] === 'pic' && c[1] === 'sitter'));
  assert.deepEqual(plain(world.faults), []);
});

test('wipe, grown and seenOf: the small parts the cells are drawn with', () => {
  const { world } = grid([page([{ kind: 'photo', cell: [0, 1], pic: 'shot' }], 40)]);
  const { wipe, rect, grown, seenOf, inkOf, spans } = world.parts;
  assert.equal(wipe(rect([0, 0]), 0.5), 'clip-path:inset(40px 794px 1432px 40px)');
  // 2% a beat over a 40-beat stay is capped at 25%, and never past `top`
  assert.equal(grown(spans[0].cells[0], 1, 9), 1.25);
  assert.equal(grown(spans[0].cells[0], 1, 1.1), 1.1);
  const v = seenOf(inkOf('A', 800, 'Montserrat', 100), 500);
  assert.deepEqual(plain(v), { top: 405, bottom: 525, mid: [429, 501] });
});

test('another brand: its colours, faces and caption come from its own brand.json', () => {
  const brand = {
    ...BRAND,
    colours: { paper: '#ffffff', signature: '#123456', ink: '#111111' },
    fonts: { headline: 'Inter', thai: 'Sarabun', accent: 'Caveat' },
    look: { scenes: { caption: { bg: '#eeeeee', alt: '#123456' } }, grid: { gutter: 20 } },
  };
  const { world } = grid([page([])], { brand });
  assert.equal(world.parts.PAL.signature, '#123456');
  assert.equal(world.parts.LOOK.gutter, 20);
  assert.equal(world.parts.LOOK.caption.bg, '#eeeeee');
  assert.equal(world.faces[0][0], "800 100px 'Inter'");
  assert.equal(world.faces[1][0], "400 100px 'Caveat'");
  assert.equal(world.parts.sharpOf('shot', false), (0.97 * 2400) / 1200);
  assert.equal(METRIC.adv, 0.6);
});
