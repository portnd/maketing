import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const SOURCE = readFileSync(new URL('../doodle.js', import.meta.url), 'utf8');
const STORY = { w: 1080, h: 1920, y0: 262, label: 1426 },
  FEED = { w: 1080, h: 1350, y0: 40, label: 1143 };

// loads doodle.js the way the stage does, with the stage's parts recorded instead of drawn
const load = ({ cut, lib = LIB, look, colours, F = STORY } = {}) => {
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
      look: look ? { doodle: look } : {},
      fonts: { accent: 'Rock Salt' },
      shopLabel: 'Shop • Town',
      end: { word: 'Shop', punch: 'Nails', lines: ['Mall, 2nd floor', 'LINE: @shop'] },
    },
    LIB: lib,
    F: { ...F },
    keep: Object.keys(lib).flatMap((id) => [
      { src: `../pictures/${id}-cut.png`, naturalWidth: 2400 },
      { src: `../pictures/${id}.jpg`, naturalWidth: 2400 },
    ]),
    FACE: () => ({ headline: 'Montserrat', text: 'Montserrat', thai: 'Anuphan' }),
    SMALL: () => "'Montserrat','Anuphan'",
    // every letter half its size wide
    wide: (t) => String(t).length * 0.5,
    fit: (t, _f, max) => Math.floor(max / (String(t).length * 0.5)),
    cl: (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)),
    lerp: (a, b, x) => a + (b - a) * x,
    inOut: (x) => Math.min(1, Math.max(0, x)),
    go: (b, from, len, ease = (x) => x) => ease(Math.max(0, Math.min(1, (b - from) / len))),
    fill: rec('fill'),
    text: rec('text'),
    say: rec('say'),
    shop: rec('shop'),
    pic: rec('pic'),
    photo: rec('photo'),
    box: (x, y, w, h, style, inner) => {
      calls.push(['box', x, y, w, h, style]);
      return `<box>${inner}</box>`;
    },
    svg: (inner) => `<svg>${inner}</svg>`,
  };
  vm.createContext(ctx);
  vm.runInContext(SOURCE, ctx);
  return { world: ctx.W.doodle, calls, ctx };
};

// a crouching sitter measured as jump-crouch is: body box, face, the floor under the feet and its height
const LIB = {
  sit: {
    kind: 'stock',
    cut: true,
    h: 1800,
    box: [174, 123, 1026, 1634],
    face: [530, 150, 700, 360],
    floor: [450, 1570],
    heightM: 1.05,
  },
  hand: {
    kind: 'work',
    cut: true,
    h: 1110,
    nailBox: [700, 130, 1150, 650],
    finish: { skin: 'retouched', body: 'CLEAR' },
  },
  shot: { kind: 'shop', h: 1600 },
};
const room = (o = {}) => ({
  scene: 'room',
  beats: 8,
  pic: 'sit',
  print: 'hand',
  head: 'Nails',
  accent: 'first.',
  line: 'แวะทำเล็บก่อน',
  ...o,
});
const print = (o = {}) => ({
  scene: 'print',
  beats: 9,
  pic: 'hand',
  head: '8 AM.',
  line: 'เปิดทุกวัน 8 โมงเช้า',
  ...o,
});
const FILM = [
  room(),
  print(),
  room({ pic: undefined, view: 'left', head: 'Work' }),
  { scene: 'sign', beats: 9, pic: 'sit' },
];

test('the film lays its scenes end to end, keys a story in each and a feed picture of each print and sitter', () => {
  const { world } = load({ cut: FILM });
  assert.deepEqual(
    world.scenes.map((s) => [...s]),
    [
      [8, 0, 8],
      [9, 8, 17],
      [8, 17, 25],
      [9, 25, 34],
    ],
  );
  assert.deepEqual([...world.keys], [7.6, 8 + 2.2, 16.6, 24.6, 25 + 9 * 0.85]);
  assert.deepEqual([...world.feed], [7.6, 16.6]);
  assert.deepEqual([...world.pictures], ['sit', 'hand']);
  assert.equal(world.push, false);
});

test('the camera projects in one point perspective: parallel floor lines meet at the horizon', () => {
  const { world } = load({ cut: FILM }),
    cam = world.parts.camera({ x: 0, y: 0.9, z: 0, f: 1400, px: 540, py: 945 });
  assert.deepEqual([...cam.p(0, 0.9, 5)], [540, 945, 5]);
  // far down two parallel floor lines, both come to the vanishing point
  const [a, b] = [cam.p(-1, 0, 1e6), cam.p(1, 0, 1e6)];
  assert.ok(Math.abs(a[0] - 540) < 0.01 && Math.abs(b[0] - 540) < 0.01);
  assert.ok(Math.abs(a[1] - 945) < 0.01);
  // twice as far, half as large
  assert.equal(cam.p(1, 0.9, 2)[0] - 540, 2 * (cam.p(1, 0.9, 4)[0] - 540));
});

test('a segment is cut where it passes the near plane, and one wholly behind it is dropped', () => {
  const { world } = load({ cut: FILM }),
    { clipSeg } = world.parts;
  assert.equal(clipSeg([0, 0, -1], [1, 0, 0.05], 0), null);
  const [a, b] = clipSeg([0, 0, -1], [0, 0, 1], 0);
  assert.ok(Math.abs(a[2] - 0.12) < 1e-9);
  assert.deepEqual(b, [0, 0, 1]);
});

test('the side floor lines stop above the Thai line, and the sign is seen from further back', () => {
  const { world, ctx } = load({ cut: FILM }),
    wide = world.parts.camOf('wide'),
    back = world.parts.camOf('back');
  // where a floor line meets the camera's floorNear it stands at least 40 px above the Thai line
  assert.ok(wide.p(1, 0, wide.floorNear)[1] <= ctx.F.label - 40 + 1e-6);
  assert.ok(back.z < wide.z);
  assert.equal(world.parts.camOf('right').x, 0.3);
  // a view given as numbers
  assert.equal(world.parts.camOf({ x: 0.1, z: 0.2 }).z, 0.2);
});

test('the paper, the line and the colouring are the brand colours, and look.doodle sets any house value', () => {
  const brandOwn = load({
    cut: FILM,
    colours: { paper: '#fffaf0', ink: '#111111', signature: '#ff0000' },
  });
  assert.equal(brandOwn.world.parts.LOOK.paper, '#fffaf0');
  assert.equal(brandOwn.world.parts.LOOK.colour, '#ff0000');
  // the Thai line's box takes the signature colour, the tag the ink
  assert.equal(brandOwn.world.parts.LOOK.caption.bg, '#ff0000');
  assert.equal(brandOwn.world.parts.LOOK.tag.bg, '#111111');
  const set = load({ cut: FILM, look: { dolly: 0.1, caption: { size: 40 } } });
  assert.equal(set.world.parts.LOOK.dolly, 0.1);
  assert.equal(set.world.parts.LOOK.caption.size, 40);
  assert.equal(set.world.parts.LOOK.caption.every, true);
  // a brand with only a ground list still draws in its colours
  const ground = load({ cut: FILM, colours: { ground: ['#eeeeee', '#00ff00', '#000000'] } });
  assert.equal(ground.world.parts.LOOK.paper, '#eeeeee');
  assert.equal(ground.world.parts.LOOK.colour, '#00ff00');
});

test('the room draws one object a beat, and a room after a room or a print is drawn already', () => {
  const { world } = load({ cut: FILM }),
    { progress } = world.parts,
    first = { ...FILM[0] },
    p = progress(first, 2.3);
  assert.equal(p.room, 1);
  assert.equal(p.window, 1);
  assert.ok(p.desk > 0 && p.desk < 1);
  assert.equal(p.chair, 0);
  // no frame without a print, no rug without a sitter
  const bare = progress({ ...first, print: undefined, pic: undefined }, 99);
  assert.equal(bare.frame, 0);
  assert.equal(bare.rug, 0);
  assert.equal(bare.chair, 1);
  const after = progress({ ...first, before: FILM[1] }, 0);
  assert.ok(Object.values(after).every((v) => v === 1));
});

test('the drawing is the same every frame, and a moving camera keeps the weight of its lines', () => {
  const { world } = load({ cut: FILM }),
    { drawRoom, camOf } = world.parts,
    html = (cam) => {
      const p = drawRoom(cam, {});
      return [...p.L.fill, ...p.L.shadow, ...p.L.ink].join('');
    };
  assert.equal(html(camOf('wide')), html(camOf('wide')));
  const near = html(camOf('wide', 0.3)),
    widths = (s) =>
      [
        ...new Set(
          [
            ...s.matchAll(/<path d="M[^"]*" fill="none" stroke="#000000" stroke-width="([\d.]+)"/g),
          ].map((m) => m[1]),
        ),
      ].sort();
  assert.deepEqual(widths(near), widths(html(camOf('wide'))));
  // drawn on: a stroke half drawn is dashed to half its length; a stroke not yet started is not drawn
  const half = drawRoom(camOf('wide'), {
      on: { room: 0.5, window: 0, desk: 0, chair: 0, frame: 0, rug: 0 },
    }),
    ink = half.L.ink.join('');
  assert.match(ink, /stroke-dashoffset="0.500"/);
  assert.equal(half.L.fill.length, 0);
});

test('a sitter stands by its measured floor point and height, and a sitter without them is guessed', () => {
  const { world } = load({ cut: FILM }),
    { sitterOf, stand, camOf } = world.parts,
    s = sitterOf('sit');
  assert.equal(s.guessed, false);
  assert.ok(Math.abs(s.perM - 1447 / 1.05) < 1e-9);
  const cam = camOf('wide'),
    at = stand(s, cam, 0.3, 2.5);
  // the floor point lies on the drawn floor at that depth
  assert.deepEqual([at.x, at.y], [...cam.p(0.3, 0, 2.5).slice(0, 2)]);
  // as tall on the screen as heightM metres at that depth
  assert.ok(Math.abs(at.y - at.body[1] - (1.05 * cam.f) / 2.5) < 1e-6);
  // further back, smaller
  assert.ok(stand(s, cam, 0.3, 3).k < at.k);
  // the face is placed with the body
  assert.ok(at.face[1] > at.body[1] && at.face[3] < at.body[3]);
  const guess = load({
    cut: FILM,
    lib: { ...LIB, tall: { kind: 'stock', cut: true, h: 1800, box: [400, 100, 800, 1800] } },
  }).world.parts.sitterOf('tall');
  assert.equal(guess.guessed, true);
  assert.deepEqual([...guess.floor], [600, 1800]);
  assert.equal(guess.heightM, 1.6);
});

test('the engine stands the sitter clear of the words, the face and the print, and a template keeps its place', () => {
  const { world } = load({ cut: FILM }),
    q = world.parts.placed(FILM[0]);
  assert.equal(world.parts.costAt(FILM[0], q.s, q.X), q.rug ? 0 : 1);
  assert.deepEqual([...world.faults], []);
  assert.deepEqual(JSON.parse(JSON.stringify(world.places())), [
    { X: q.X },
    null,
    null,
    { X: world.parts.placed(FILM[3]).X },
  ]);
  // a place the template kept is used as it is, and judged the same way
  const kept = load({ cut: [{ ...FILM[0], place: { story: { X: -0.5 } } }, ...FILM.slice(1)] }),
    k = kept.world.parts.placed(kept.ctx.POST.cut[0]);
  assert.equal(k.X, -0.5);
  assert.ok(
    kept.world.faults.some((f) => f.includes("at the template's place")),
    String(kept.world.faults),
  );
});

test('a sitter that cannot clear the words anywhere is a fault that names the cause', () => {
  const lib = { ...LIB, huge: { ...LIB.sit, heightM: 3 } },
    { world } = load({ lib, cut: [room({ pic: 'huge' }), ...FILM.slice(1)] });
  world.parts.placed(room({ pic: 'huge' }));
  assert.ok(
    world.faults.some((f) =>
      /huge \(story\): at every place tried .*(runs off the frame|stands on the sitter)/.test(f),
    ),
    String(world.faults),
  );
});

test('a print fills the card round its nails, cuts closer only as far as every nail stays inside', () => {
  const { world } = load({ cut: FILM }),
    { cardRect, fitIn, nailsIn, nailZoom, printShot, headLayout, LOOK } = world.parts,
    c = FILM[1],
    r = cardRect(c);
  // the card stands under the headline and above the Thai line
  assert.ok(r.y >= headLayout(c).bottom + LOOK.card.gap - 1e-9);
  assert.ok(r.y + r.h <= STORY.label - LOOK.card.foot + 1e-9);
  const q = fitIn('hand', r, 1),
    n = nailsIn('hand', r, q);
  assert.ok(n[0] >= r.x && n[2] <= r.x + r.w && n[1] >= r.y && n[3] <= r.y + r.h);
  const z = nailZoom('hand', r, 5);
  assert.ok(z > 1 && z < 5);
  const at = nailsIn('hand', r, fitIn('hand', r, z));
  assert.ok(at[0] >= r.x + 16 - 1e-6 && at[2] <= r.x + r.w - 16 + 1e-6);
  assert.ok(printShot(c).z <= z + 1e-9);
  assert.deepEqual([...world.faults], []);
  // a picture with no nails comes as close as it is asked
  assert.equal(nailZoom('shot', r, 1.4), 1.4);
});

test('a print whose nails cannot stay inside the card is a fault', () => {
  const lib = { ...LIB, wide: { kind: 'work', cut: true, h: 1110, nailBox: [0, 0, 1200, 1110] } },
    { world } = load({ lib, cut: [room(), print({ pic: 'wide' }), ...FILM.slice(2)] });
  world.draw(10);
  assert.ok(
    world.faults.some((f) => f.includes('a nail runs out of the print')),
    String(world.faults),
  );
});

test('the accent stands beside the headline when there is room, else under its end', () => {
  const { world } = load({ cut: FILM }),
    { headLayout } = world.parts,
    beside = headLayout({ head: 'Nails', accent: 'first.' }),
    under = headLayout({ head: 'Nails first ok', accent: 'every day.' });
  assert.ok(beside.accent.x >= beside.x + beside.w);
  assert.ok(Math.abs(beside.accent.y - (beside.y + beside.size * 0.5)) < 1e-9);
  assert.ok(under.accent.y > under.y + under.size * 0.9);
  assert.ok(under.bottom >= under.accent.y + under.accent.h);
});

test('the words of a scene are boxes the engine keeps things off: the tag, the Thai line, the headline, the accent', () => {
  const { world } = load({ cut: FILM }),
    z = world.parts.zones(room());
  assert.deepEqual(
    [...z.map((x) => x.name)],
    ['the tag', 'the Thai line', 'the headline', 'the accent word'],
  );
  assert.deepEqual([...world.parts.zones({ scene: 'sign' }).map((x) => x.name)], ['the tag']);
});

test('every scene draws: a room with its sitter and print, a print on its card, the sign with its place and LINE', () => {
  const { world, calls } = load({ cut: FILM });
  const html = world.draw(7.6);
  assert.match(html, /<svg>/);
  assert.ok(calls.some(([n, id]) => n === 'pic' && id === 'sit'));
  // the print in the frame: a cut-out on the signature colour
  assert.ok(calls.some(([n, , , , , style]) => n === 'box' && /background:#89ddfa/.test(style)));
  calls.length = 0;
  world.draw(8 + 6);
  assert.ok(calls.some(([n, id]) => n === 'pic' && id === 'hand'));
  assert.ok(calls.some(([n, t]) => n === 'text' && t === '8 AM.'));
  calls.length = 0;
  world.draw(25 + 8);
  const said = calls.filter(([n]) => n === 'text').map(([, t]) => t);
  assert.deepEqual(said, ['Shop Nails', 'Mall, 2nd floor', 'LINE: @shop']);
  assert.ok(calls.some(([n]) => n === 'shop'));
  assert.ok(!calls.some(([n]) => n === 'say'));
  assert.deepEqual([...world.faults], []);
});

test('a photograph that must not stand cut out fills its print as the photograph', () => {
  const lib = { ...LIB, flower: { kind: 'work', cut: true, close: 'photo', h: 1600 } },
    { world, calls } = load({ lib, cut: [room(), print({ pic: 'flower' }), ...FILM.slice(2)] });
  world.draw(12);
  assert.ok(calls.some(([n, id]) => n === 'photo' && id === 'flower'));
});

test('the look asks an accent word in the piece and a Thai line on every room and print; the sign carries none', () => {
  const none = load({ cut: FILM.map(({ accent, ...c }) => c) }).world.faults;
  assert.ok(none.some((f) => f.includes('accent word')));
  const mute = load({ cut: [room({ line: '' }), ...FILM.slice(1)] }).world.faults;
  assert.ok(mute.some((f) => f.includes('no Thai line')));
  const sign = load({ cut: [...FILM.slice(0, 3), { scene: 'sign', beats: 9, line: 'ทัก LINE' }] })
    .world.faults;
  assert.ok(sign.some((f) => f.includes('the sign carries no Thai line')));
  const off = load({ cut: FILM.map(({ accent, ...c }) => c), look: { accent: { every: false } } })
    .world.faults;
  assert.ok(!off.some((f) => f.includes('accent word')));
  const lost = load({ cut: [room({ print: 'gone' }), ...FILM.slice(1)] }).world.faults;
  assert.ok(lost.some((f) => f.includes('no picture "gone"')));
  const headless = load({ cut: [room(), print({ head: undefined }), ...FILM.slice(2)] }).world
    .faults;
  assert.ok(headless.some((f) => f.includes('a print has no headline ("hand")')));
});

test('a room whose floor line would run through its words, or words on its print, is a fault', () => {
  const lineThrough = load({
    cut: [room({ pic: undefined, view: { x: 0, z: 0, py: 120 } }), ...FILM.slice(1)],
  });
  lineThrough.world.draw(1);
  assert.ok(
    lineThrough.world.faults.some((f) => f.includes('floor line runs through')),
    String(lineThrough.world.faults),
  );
  const onPrint = load({
    cut: [room({ pic: undefined, view: { x: 0, z: 1.2 } }), ...FILM.slice(1)],
  });
  onPrint.world.draw(1);
  assert.ok(
    onPrint.world.faults.some(
      (f) => f.includes('stands on the print on the wall') || f.includes('drawn window or frame'),
    ),
    String(onPrint.world.faults),
  );
});

test('the feed is laid out for its own frame: a nearer sitter and a longer camera', () => {
  const { world } = load({ cut: FILM, F: FEED }),
    q = world.parts.placed(FILM[0]);
  assert.equal(q.Z, world.parts.LOOK.sitter.feedZ);
  assert.equal(world.parts.camOf('wide').f, world.parts.LOOK.cam.feed.f);
  world.draw(7.6);
  world.draw(16.6);
  assert.deepEqual([...world.faults], []);
});
