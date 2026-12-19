import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const SOURCE = readFileSync(new URL('../cover.js', import.meta.url), 'utf8');
const STORY = { w: 1080, h: 1920, y0: 262, label: 1426 },
  FEED = { w: 1080, h: 1350, y0: 40, label: 1143 };

// pictures as the library measures them: a cover sitter, the shop's hand cut out (its photo cut at the right and
// the foot), a photograph of nails, a portrait for the back
const LIB = {
  sit: {
    kind: 'stock',
    cut: true,
    h: 1800,
    box: [450, 158, 1068, 1796],
    face: [512, 455, 738, 680],
  },
  hand: {
    kind: 'work',
    cut: true,
    h: 1600,
    box: [722, 680, 1194, 1524],
    nailBox: [715, 675, 1130, 1360],
    finish: { skin: 'retouched', body: 'CLEAR' },
  },
  shot: { kind: 'work', cut: false, h: 2133, nailBox: [75, 575, 1025, 1542] },
  bow: {
    kind: 'stock',
    cut: true,
    h: 1798,
    box: [106, 232, 1180, 1794],
    face: [425, 441, 837, 853],
  },
};

// loads cover.js the way the stage does, with the stage's parts recorded instead of drawn
const CUTS = new WeakMap();
const load = ({ cut, lib = LIB, look, colours, F = STORY, px = 2400, document } = {}) => {
  const calls = [],
    rec =
      (name) =>
      (...a) => {
        calls.push([name, ...a]);
        return `<${name}>`;
      };
  const ctx = {
    W: {},
    POST: { cut },
    BRAND: {
      colours: colours ?? { paper: '#f7f3ee', ink: '#000000', signature: '#89ddfa' },
      look: look ? { cover: look } : {},
      fonts: { accent: 'Rock Salt' },
      shopLabel: 'Shop • Town',
      end: { word: 'Shop', punch: 'Nails', lines: ['Mall, 2nd floor', 'LINE: @shop'] },
    },
    LIB: lib,
    F: { ...F },
    keep: Object.keys(lib).flatMap((id) => [
      { src: `../pictures/${id}-cut.png`, naturalWidth: px },
      { src: `../pictures/${id}.jpg`, naturalWidth: px },
    ]),
    FACE: () => ({ headline: 'Montserrat', text: 'Montserrat', thai: 'Anuphan' }),
    SMALL: () => "'Montserrat','Anuphan'",
    // every letter half its size wide
    wide: (t) => String(t).length * 0.5,
    fit: (t, _f, max) => Math.floor(max / (String(t).length * 0.5)),
    cl: (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)),
    lerp: (a, b, x) => a + (b - a) * x,
    inOut: (x) => Math.min(1, Math.max(0, x)),
    mix: (a, b, x) => `mix(${a},${b},${x})`,
    go: (b, from, len, ease = (x) => x) => ease(Math.max(0, Math.min(1, (b - from) / len))),
    fill: rec('fill'),
    text: rec('text'),
    say: rec('say'),
    shop: rec('shop'),
    pic: rec('pic'),
    box: (x, y, w, h, style, inner = '') => {
      calls.push(['box', x, y, w, h, style]);
      return `<box style="${style}">${inner}</box>`;
    },
    ...(document ? { document } : {}),
  };
  vm.createContext(ctx);
  vm.runInContext(SOURCE, ctx);
  // the post's own scenes, for span()
  CUTS.set(ctx.W.cover, cut);
  return { world: ctx.W.cover, calls, ctx };
};

const cover = (o = {}) => ({
  scene: 'cover',
  beats: 7,
  pic: 'sit',
  lines: [{ big: '18', head: 'Holiday looks' }],
  accent: 'nails.',
  line: 'มี 18 แบบ',
  ...o,
});
const spread = (o = {}) => ({
  scene: 'spread',
  beats: 13,
  pic: 'hand',
  head: 'Full set.',
  accent: 'all in.',
  big: '2,000',
  body: 'Old gel off, prep and Care Gel.',
  line: 'ทั้งเซ็ต 2,000 บาท',
  ...o,
});
const FILM = [
  cover(),
  spread(),
  spread({
    pic: 'shot',
    head: '8 AM.',
    accent: 'daily.',
    big: undefined,
    body: undefined,
    line: 'เปิด 8 โมง',
    beats: 9,
  }),
  { scene: 'back', beats: 8, pic: 'bow' },
];
// a scene of a loaded film as the world keeps it: with where it starts and ends and the scene before
const span = (world, i) => ({
  ...CUTS.get(world)[i],
  from: world.scenes[i][1],
  to: world.scenes[i][2],
  before: CUTS.get(world)[i - 1],
});

test('the film lays its pages end to end: a story of the cover, two of a cut-out spread, one of a photograph and the back', () => {
  const { world } = load({ cut: FILM });
  assert.deepEqual(
    world.scenes.map((s) => [...s]),
    [
      [7, 0, 7],
      [13, 7, 20],
      [9, 20, 29],
      [8, 29, 37],
    ],
  );
  assert.deepEqual([...world.keys], [6.6, 7 + 13 * 0.36 - 0.3, 19.6, 28.6, 29 + 8 * 0.85]);
  assert.deepEqual([...world.feed], [6.6, 19.6, 28.6]);
  assert.deepEqual([...world.pictures], ['sit', 'hand', 'shot', 'bow']);
  assert.equal(world.push, false);
  assert.deepEqual([...world.faults], []);
});

test('the paper, the panel and the back cover are the brand colours; look.cover sets any house value', () => {
  const own = load({
    cut: FILM,
    colours: { paper: '#fffaf0', ink: '#111111', signature: '#ff0000' },
  }).world.parts.LOOK;
  assert.equal(own.paper, '#fffaf0');
  assert.equal(own.colour, '#ff0000');
  assert.equal(own.caption.bg, '#ff0000');
  assert.equal(own.caption.onColour, '#ffffff');
  assert.equal(own.tag.bg, '#111111');
  assert.equal(own.table, '#111111');
  const set = load({ cut: FILM, look: { turn: 1, spread: { closer: 1.5 } } }).world.parts.LOOK;
  assert.equal(set.turn, 1);
  assert.equal(set.spread.closer, 1.5);
  assert.equal(set.spread.fill, 0.72);
});

test('a body of copy breaks into lines no wider than its measure', () => {
  const { wrap } = load({ cut: FILM }).world.parts;
  assert.deepEqual(
    [...wrap('Old gel off, prep and Care Gel.', '', 30, 380)],
    ['Old gel off, prep and', 'Care Gel.'],
  );
  assert.deepEqual([...wrap('one', '', 30, 10)], ['one']);
});

test('the masthead is the brand word set as wide as the page, under the issue line when there is one', () => {
  const { world } = load({ cut: FILM }),
    M = world.parts.mastLayout(cover());
  assert.equal(M.t, 'Shop');
  assert.equal(M.size, 300);
  assert.equal(M.y, STORY.y0);
  assert.equal(world.parts.mastLayout(cover({ mast: 'Faculty' })).size, Math.floor(988 / 3.5));
  assert.equal(world.parts.mastLayout(cover({ issue: ['Holiday'] })).y, STORY.y0 + 46);
});

test('the cover lines stack down the left under the masthead, a rule between two', () => {
  const { world } = load({ cut: FILM }),
    c = cover({
      lines: [
        { big: '18', head: 'Holiday looks' },
        { head: 'All in.', body: 'Old gel off, prep and Care Gel.' },
      ],
    }),
    L = world.parts.linesLayout(c),
    M = world.parts.mastLayout(c);
  assert.deepEqual([...L.map((l) => l.kind)], ['big', 'head', 'rule', 'head', 'body', 'body']);
  assert.ok(L[0].y >= M.ink[3]);
  assert.ok(L.every((l, i) => !i || l.y >= L[i - 1].y));
  assert.ok(L.filter((l) => l.w).every((l) => l.w <= 340 + 1e-9));
  assert.equal(L[1].t, 'HOLIDAY LOOKS');
});

test('the cover sitter stands with its head over the masthead foot, clear of every word, and a template keeps its place', () => {
  const { world } = load({ cut: FILM }),
    c = span(world, 0),
    q = world.parts.coverPlaced(c),
    M = world.parts.mastLayout(c);
  assert.equal(world.parts.coverCost(c, q) < 10, true);
  assert.ok(Math.abs(q.y - (M.ink[1] + (M.ink[3] - M.ink[1]) * 0.55)) < 1e-9);
  // big enough to run off the foot of the frame
  assert.ok(q.y + (1796 - 158) * q.k >= STORY.h);
  assert.deepEqual(JSON.parse(JSON.stringify(world.places())), [
    { fx: q.fx, km: q.km },
    null,
    null,
    null,
  ]);
  const kept = load({ cut: [cover({ place: { story: { fx: 0.7, km: 1.1 } } }), ...FILM.slice(1)] }),
    k = kept.world.parts.coverPlaced(span(kept.world, 0));
  assert.deepEqual([k.fx, k.km], [0.7, 1.1]);
});

test('a cover whose sitter cannot keep its face off the words is a fault that names them', () => {
  // a face as wide as the sheet: it lies under the cover lines wherever it stands
  const lib = { ...LIB, wide: { ...LIB.sit, face: [0, 300, 1200, 1700] } },
    { world } = load({ lib, cut: [cover({ pic: 'wide' }), ...FILM.slice(1)] });
  world.parts.coverPlaced(span(world, 0));
  assert.ok(
    world.faults.some((f) =>
      /cover .*at every place tried .*(the sitter stands under|the face covers)/.test(f),
    ),
    String(world.faults),
  );
});

test('a sitter measured row by row is judged by its own outline, not its box', () => {
  // the opaque body: a narrow column in the middle of the sheet
  let drawn = null;
  const document = {
    createElement: () => ({
      getContext: () => ({
        drawImage(_i, _x, _y, w, h) {
          drawn = { w, h };
        },
        getImageData: () => {
          const { w, h } = drawn,
            data = new Uint8ClampedArray(w * h * 4);
          for (let y = 0; y < h; y++)
            for (let x = Math.floor(w * 0.45); x < Math.ceil(w * 0.55); x++)
              data[4 * (y * w + x) + 3] = 255;
          return { data };
        },
      }),
    }),
  };
  const { world } = load({ cut: FILM, document }),
    { shapeOf, onBody } = world.parts,
    rows = shapeOf('sit');
  assert.ok(rows.length > 100);
  assert.ok(rows.every(([, , x0, x1]) => x0 >= 520 && x1 <= 680));
  const q = { id: 'sit', k: 1, x: 0, y: 0, at: [0, 0] };
  assert.equal(onBody('sit', q, [455, 500, 500, 600]), false);
  assert.equal(onBody('sit', q, [500, 500, 700, 600]), true);
  // without a picture to measure, the box stands for the body
  assert.equal(load({ cut: FILM }).world.parts.onBody('sit', q, [455, 500, 500, 600]), true);
});

test('a spread lays its panel under the headline, its column on the left, and the nails right of it above the Thai line', () => {
  const { world } = load({ cut: FILM }),
    c = span(world, 1),
    { panelOf, headLayout, columnLayout, roomOf, spreadZones } = world.parts,
    P = panelOf(c),
    R = roomOf(c),
    col = columnLayout(c);
  assert.ok(P.y > headLayout(c).bottom);
  assert.equal(P.x, 40);
  assert.equal(P.y + P.h, STORY.label + 166);
  assert.deepEqual([...col.map((l) => l.kind)], ['big', 'rule', 'body', 'body']);
  assert.ok(R[0] >= Math.max(...col.map((l) => l.x + l.w)));
  const line = spreadZones(c).find((z) => z.name === 'the Thai line');
  assert.ok(R[3] <= line.r[1]);
  // in the feed the panel runs off the foot of the frame
  const feed = load({ cut: FILM, F: FEED }).world;
  const fp = feed.parts.panelOf(span(feed, 1));
  assert.equal(fp.y + fp.h, FEED.h);
});

test("a cut-out's cut sides lie past the panel's edges, its nails inside their room, and it cuts closer in steps", () => {
  const { world } = load({ cut: FILM }),
    c = span(world, 1),
    { cutSides, spreadShot, panelOf, roomOf, cutsOf } = world.parts;
  assert.deepEqual({ ...cutSides('hand') }, { l: false, t: false, r: true, b: true });
  const { shots } = spreadShot(c),
    P = panelOf(c),
    R = roomOf(c);
  assert.ok(shots.length >= 2);
  for (const q of shots) {
    const E = [
      q.x + (0 - q.at[0]) * q.k,
      q.y + (0 - q.at[1]) * q.k,
      q.x + (1200 - q.at[0]) * q.k,
      q.y + (1600 - q.at[1]) * q.k,
    ];
    assert.ok(
      E[2] >= P.x + P.w - 1 && E[3] >= P.y + P.h - 1,
      'the cut edges lie outside the panel',
    );
    assert.ok(q.nails[0] >= R[0] + 16 - 1e-6 && q.nails[2] <= R[2] - 16 + 1e-6);
    assert.ok(q.nails[1] >= R[1] + 16 - 1e-6 && q.nails[3] <= R[3] - 16 + 1e-6);
  }
  // each step at least 8% larger, never past the picture's own pixels
  shots.forEach((q, i) => i && assert.ok(q.k >= shots[i - 1].k * 1.08 - 1e-9));
  assert.ok(shots.every((q) => q.k <= (0.97 * 2400) / 1200));
  assert.equal(cutsOf(c, shots).length, shots.length - 1);
  assert.deepEqual([...world.faults], []);
});

test('a spread whose nails cannot stay in their room is a fault', () => {
  const lib = {
      ...LIB,
      flat: { kind: 'work', cut: true, h: 400, box: [0, 0, 1200, 400], nailBox: [0, 0, 1200, 400] },
    },
    { world } = load({ lib, cut: [cover(), spread({ pic: 'flat' }), ...FILM.slice(2)] });
  world.parts.spreadShot(span(world, 1));
  assert.ok(
    world.faults.some((f) => /cut edge of flat shows|a nail of flat runs out/.test(f)),
    String(world.faults),
  );
});

test('a photograph fills its whole panel, its nails clear of the words; a column on it is a fault', () => {
  const { world } = load({ cut: FILM }),
    c = span(world, 2),
    { photoAt, panelOf } = world.parts,
    P = panelOf(c),
    q = photoAt(c, 0.8);
  // never smaller than the panel
  assert.ok(q.k >= Math.max(P.w / 1200, P.h / 2133) - 1e-9);
  assert.ok(q.cx - P.w / 2 / q.k >= -1e-9 && q.cx + P.w / 2 / q.k <= 1200 + 1e-9);
  const col = load({ cut: [cover(), spread(), spread({ pic: 'shot' }), FILM[3]] });
  col.world.parts.spreadShot(span(col.world, 2));
  assert.ok(col.world.faults.some((f) => f.includes('a photograph fills its panel')));
  // a photograph too small to fill the panel without being enlarged
  const small = load({ cut: FILM, px: 600 });
  small.world.parts.photoAt(span(small.world, 2), 1);
  assert.ok(small.world.faults.some((f) => f.includes('too small to fill its panel')));
});

test('the back cover sets the name, the place and LINE, and a portrait under them', () => {
  const { world } = load({ cut: FILM }),
    c = span(world, 3),
    B = world.parts.backLayout(c),
    q = world.parts.backPlaced(c);
  assert.equal(B.word, 'Shop Nails');
  assert.deepEqual([...B.lines], ['Mall, 2nd floor', 'LINE: @shop']);
  assert.ok(q.y >= B.foot);
  assert.ok(q.y + (1794 - 232) * q.k >= STORY.h);
  const lib = { ...LIB, low: { ...LIB.bow, face: [425, 1500, 837, 1790] } },
    low = load({ lib, cut: [...FILM.slice(0, 3), { scene: 'back', beats: 8, pic: 'low' }] });
  low.world.parts.backPlaced(span(low.world, 3));
  assert.ok(low.world.faults.some((f) => f.includes("the portrait's face")));
});

test('every page draws, the tag stays through every turn, and the turns show both pages', () => {
  const { world, calls } = load({ cut: FILM }),
    tags = () => calls.filter(([n]) => n === 'shop').length;
  world.draw(6.6);
  assert.ok(
    calls.some(([n, t, , , , , , o]) => n === 'text' && t === 'Shop' && /uppercase/.test(o.style)),
  );
  assert.ok(calls.some(([n, id]) => n === 'pic' && id === 'sit'));
  assert.equal(tags(), 1);
  calls.length = 0;
  let html = world.draw(7.3);
  // the cover folds away over the spread under it
  assert.match(html, /rotateY\(/);
  assert.ok(calls.some(([n, id]) => n === 'pic' && id === 'sit'));
  assert.ok(calls.some(([n, id]) => n === 'pic' && id === 'hand'));
  assert.equal(tags(), 1);
  calls.length = 0;
  world.draw(15);
  assert.ok(calls.some(([n, , , , , style]) => n === 'box' && /background:#89ddfa/.test(style)));
  assert.ok(calls.some(([n, t]) => n === 'text' && t === '2,000'));
  // the Thai line on the panel takes the white box
  assert.ok(
    calls.some(([n, t, , o]) => n === 'say' && t === 'ทั้งเซ็ต 2,000 บาท' && o.bg === '#ffffff'),
  );
  calls.length = 0;
  html = world.draw(29.2);
  assert.match(html, /perspective\(4000px\)/);
  assert.equal(tags(), 1);
  calls.length = 0;
  world.draw(36);
  assert.deepEqual(
    calls.filter(([n]) => n === 'text').map(([, t]) => t),
    ['Shop Nails', 'Mall, 2nd floor', 'LINE: @shop'],
  );
  assert.ok(!calls.some(([n]) => n === 'say'));
  assert.ok(calls.some(([n, c]) => n === 'fill' && c === '#89ddfa'));
  assert.deepEqual([...world.faults], []);
});

test('the look asks an accent word, a Thai line on the cover and every spread, none on the back', () => {
  const faults = (cut, look) => [...load({ cut, look }).world.faults];
  assert.ok(faults(FILM.map(({ accent, ...c }) => c)).some((f) => f.includes('accent word')));
  assert.ok(
    !faults(
      FILM.map(({ accent, ...c }) => c),
      { accent: { every: false } },
    ).some((f) => f.includes('accent word')),
  );
  assert.ok(
    faults([cover({ line: '' }), ...FILM.slice(1)]).some((f) => f.includes('no Thai line')),
  );
  assert.ok(
    faults([...FILM.slice(0, 3), { scene: 'back', beats: 8, line: 'ทัก LINE' }]).some((f) =>
      f.includes('the back cover carries no Thai line'),
    ),
  );
  assert.ok(
    faults([cover(), spread({ head: undefined }), ...FILM.slice(2)]).some((f) =>
      f.includes('a spread has no headline ("hand")'),
    ),
  );
  assert.ok(
    faults([cover({ pic: 'shot' }), ...FILM.slice(1)]).some((f) =>
      f.includes('shot is not cut out'),
    ),
  );
  assert.ok(
    faults([...FILM, { scene: 'room', beats: 4 }]).some((f) => f.includes('no scene "room"')),
  );
  assert.ok(
    faults([cover({ pic: 'gone' }), ...FILM.slice(1)]).some((f) => f.includes('no picture "gone"')),
  );
});

test('the feed is laid out for its own frame and draws clean', () => {
  const { world } = load({ cut: FILM, F: FEED });
  for (const b of world.feed) world.draw(b);
  assert.deepEqual([...world.faults], []);
});
