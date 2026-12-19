import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// values made inside the world's own context: compared by what they hold
const eq = (a, b, m) => assert.deepEqual(JSON.parse(JSON.stringify(a)), b, m);
const SOURCE = readFileSync(new URL('../chat.js', import.meta.url), 'utf8');
const STORY = { w: 1080, h: 1920 },
  FEED = { w: 1080, h: 1350 };

// the shop's own hand, as the library keeps real-hand: a cut-out whose photograph runs off its left and foot
const HAND = {
  kind: 'work',
  cut: true,
  h: 1110,
  px: 2178,
  nailBox: [700, 130, 1150, 650],
  box: [2, 158, 1128, 1106],
  touches: 'LB',
};
const LIB = {
  hand: HAND,
  photo: { kind: 'work', h: 1600, px: 1800, nailBox: [300, 400, 900, 900] },
  found: { kind: 'stock', h: 1200, px: 1200 },
};

// loads chat.js the way the stage does, with the stage's parts as plain functions that return their arguments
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
    POST: { cut, campaign: o.campaign },
    BRAND: {
      name: 'Shop Nails',
      shopLabel: 'Shop • Town',
      colours: {
        paper: '#f7f3ee',
        ink: '#000000',
        signature: '#89ddfa',
        campaign: { coral: '#ec695c' },
      },
      fonts: { accent: 'Rock Salt' },
      look: { caption: { tag: '#000000', tagText: '#ffffff' } },
      end: { word: 'Shop', punch: 'Nails' },
    },
    LIB: o.lib || LIB,
    F: o.F || STORY,
    keep: [],
    FACE: () => ({ headline: 'Montserrat', text: 'Montserrat', thai: 'Anuphan' }),
    SMALL: () => "'Montserrat','Anuphan'",
    // every letter half a size wide, so a test can count the room a line takes
    wide: (t) => [...t].length * 0.5,
    fit: (t, f, max) => Math.floor(max / ([...t].length * 0.6)),
    cl: (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)),
    out: (x) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 4),
    back: (x) => Math.min(1, Math.max(0, x)),
    inOut: (x) => Math.min(1, Math.max(0, x)),
    lerp: (a, b, x) => a + (b - a) * x,
    go: (b, at, len = 0.5, ease = (v) => Math.min(1, Math.max(0, v))) => ease((b - at) / len),
    fill: rec('fill'),
    text: rec('text'),
    pic: rec('pic'),
    sign: rec('sign'),
  };
  vm.createContext(ctx);
  vm.runInContext(SOURCE, ctx);
  return { w: ctx.W.chat, ctx, calls };
};
const CUT = [
  {
    scene: 'chat',
    beats: 6,
    lines: [{ me: 'สวัสดีค่ะ', at: 0.2 }, { me: 'ล้างสีเก่าต้องจ่ายเพิ่มไหมคะ' }],
    head: 'Extra\ncharge?',
    headAt: 2,
  },
  {
    scene: 'chat',
    beats: 8,
    lines: [
      { shop: 'ไม่ต้องจ่ายเพิ่มเลยค่ะ', at: 0.3 },
      { pic: 'hand', at: 1.2 },
      { shop: 'typing', at: 4 },
      { shop: 'ค่ะ', at: 5 },
    ],
    accent: { text: 'None.', on: 0 },
  },
  { scene: 'sign', beats: 9 },
];

test('the chat lays its scenes end to end and times each line one beat after the one before', () => {
  const { w } = load(CUT);
  eq(w.scenes, [
    [6, 0, 6],
    [8, 6, 14],
    [9, 14, 23],
  ]);
  const { items } = w.parts;
  eq(
    items.map((x) => [x.who, x.kind, x.at]),
    [
      ['me', 'text', 0.2],
      ['me', 'text', 1.2],
      ['shop', 'text', 6.3],
      ['shop', 'pic', 7.2],
      ['shop', 'typing', 10],
      ['shop', 'text', 11],
    ],
  );
  // a typing bubble shows until the answer comes
  assert.equal(items[4].until, 11);
  assert.equal(items[0].until, Infinity);
  eq(w.pictures, ['hand']);
  eq(w.faults, []);
});

test('a Thai line breaks only between words, never inside one, and keeps every letter', () => {
  const { w } = load(CUT);
  const t = 'สีเจลมือ 750 บาท รวมล้างสีเก่าเตรียมเล็บและ Care Gel แล้วค่ะ',
    lines = w.parts.wrap(t, 'f', 48, 380),
    seg = new Intl.Segmenter('th', { granularity: 'word' }),
    ends = new Set([...seg.segment(t)].map((s) => s.index + s.segment.length));
  assert.ok(lines.length > 1);
  assert.equal(lines.join(''), t);
  let at = 0;
  for (const l of lines.slice(0, -1)) {
    at += l.length;
    assert.ok(ends.has(at), `"${l}" ends inside a word`);
    assert.ok([...l.trimEnd()].length * 0.5 * 48 <= 380, `"${l}" is wider than the bubble`);
  }
});

test('a line breaks where the worker wrote \\n first', () => {
  const { w } = load(CUT);
  eq(w.parts.wrap('รวมล้างสีเก่า\nเตรียมเล็บ', 'f', 48, 2000), ['รวมล้างสีเก่า', 'เตรียมเล็บ']);
});

test('a word wider than a bubble, or a bubble of more than four lines, is a fault', () => {
  const { w } = load([
    {
      scene: 'chat',
      beats: 4,
      lines: [{ me: 'Supercalifragilistic'.repeat(4) }, { shop: 'ก\nข\nค\nง\nจ' }],
    },
    { scene: 'sign', beats: 6 },
  ]);
  w.parts.items.forEach((it) => w.parts.measure(it));
  assert.ok(w.faults.some((f) => f.includes('wider than a bubble')));
  assert.ok(w.faults.some((f) => f.includes('takes 5 lines')));
});

test('a text bubble is as wide as its longest line and as tall as its lines', () => {
  const { w } = load(CUT);
  const it = w.parts.items[0],
    m = w.parts.measure(it),
    L = w.parts.LOOK;
  assert.equal(m.w, Math.ceil([...'สวัสดีค่ะ'].length * 0.5 * 48 + 2 * L.padX));
  assert.equal(m.h, Math.ceil(48 * L.lh + L.padY[0] + L.padY[1]));
  eq(w.parts.measure(w.parts.items[3]), { w: L.story.pic, h: L.story.pic });
});

test('pictures in the chat are the shop own: a found picture, a customer picture or a missing one is a fault', () => {
  const { w } = load([
    {
      scene: 'chat',
      beats: 4,
      lines: [{ pic: 'found' }, { me: 'x', pic: 'hand' }, { pic: 'none' }],
    },
    { scene: 'sign', beats: 6 },
  ]);
  assert.ok(w.faults.some((f) => f.startsWith('found: a picture the shop sends is the shop')));
  assert.ok(w.faults.some((f) => f.includes('the customer never sends a picture')));
  assert.ok(w.faults.some((f) => f.includes('no picture "none"')));
});

test('a chat opens with a chat scene and closes on the sign', () => {
  const { w } = load([
    { scene: 'sign', beats: 6 },
    { scene: 'chat', beats: 4, lines: [{ me: 'x' }] },
  ]);
  assert.ok(w.faults.some((f) => f.includes('no closing sign')));
  assert.ok(w.faults.some((f) => f.includes('opens with a chat scene')));
});

test('the thread stands on its foot: the newest line at the bottom, the customer right, the shop left', () => {
  const { w } = load(CUT);
  const { list, room } = w.parts.layout(5);
  assert.equal(list.length, 2);
  const [a, b] = list;
  assert.equal(b.y + b.h, room.bottom);
  assert.equal(a.y + a.h + w.parts.LOOK.gap, b.y);
  assert.equal(a.x + a.w, 1080 - 60);
  const shop = w.parts.layout(13).list.find((q) => q.it.who === 'shop');
  assert.equal(shop.x, 60);
});

test('a new line pushes the ones before it up by its own height', () => {
  const { w } = load(CUT);
  const before = w.parts.layout(6.9).list.find((q) => q.it.j === 0 && q.it.scene === 1),
    after = w.parts.layout(9).list.find((q) => q.it.j === 0 && q.it.scene === 1);
  assert.equal(Math.round(before.y - after.y), w.parts.LOOK.story.pic + w.parts.LOOK.gap);
});

test('a headline takes the foot of the room while it stands and gives it back in the next scene', () => {
  const { w } = load(CUT);
  const full = w.parts.room(1).bottom,
    held = w.parts.room(5).bottom,
    after = w.parts.room(7).bottom;
  assert.ok(held < full - 200, 'the room shrinks under the headline');
  assert.equal(after, full);
});

test('a typing bubble shrinks away as the answer comes in', () => {
  const { w } = load(CUT);
  const typing = w.parts.items[4];
  assert.equal(w.parts.grow(typing, 10.6), 1);
  assert.ok(w.parts.grow(typing, 11.1) < 1);
  assert.equal(w.parts.grow(typing, 11.3), 0);
  assert.ok(!w.parts.shown(11.3).includes(typing));
});

test('a picture is cropped round its nails, a margin in, and never past its own pixels', () => {
  const { w } = load(CUT);
  const it = w.parts.items[3],
    side = 600,
    q = w.parts.crop(it, side),
    nb = HAND.nailBox,
    X = (x) => side / 2 + (x - q.at[0]) * q.k,
    Y = (y) => side / 2 + (y - q.at[1]) * q.k;
  assert.ok(q.k <= (0.97 * HAND.px) / 1200);
  for (const v of [X(nb[0]), Y(nb[1])]) assert.ok(v >= 0.03 * side);
  for (const v of [X(nb[2]), Y(nb[3])]) assert.ok(v <= side - 0.03 * side);
  // the photograph's own left edge (it touches L) stays out of the bubble
  assert.ok(q.at[0] - side / 2 / q.k >= HAND.box[0] + 2);
  eq(w.faults, []);
});

test('a crop that would show a cut-out edge or lose a nail is a fault', () => {
  const tight = { ...HAND, touches: 'LRTB', box: [650, 100, 1200, 700] };
  const { w } = load(
    [
      { scene: 'chat', beats: 4, lines: [{ pic: 'hand' }] },
      { scene: 'sign', beats: 6 },
    ],
    { lib: { hand: tight } },
  );
  w.parts.crop(w.parts.items[0], 600);
  assert.ok(w.faults.some((f) => f.includes('straight edge')));
  const off = load([
    { scene: 'chat', beats: 4, lines: [{ pic: 'photo', focus: [100, 100] }] },
    { scene: 'sign', beats: 6 },
  ]).w;
  off.parts.crop(off.parts.items[0], 600);
  assert.ok(off.faults.some((f) => f.includes('a nail runs out of its bubble')));
});

test('a picture slides under the header only until its nails reach it', () => {
  const { w } = load(CUT);
  const q = w.parts.layout(9).list.find((x) => x.it.kind === 'pic'),
    text = w.parts.layout(9).list.find((x) => x.it.kind === 'text');
  assert.ok(w.parts.edgeOf(q) > 0 && w.parts.edgeOf(q) < q.h / 2);
  assert.equal(w.parts.edgeOf(text), 0);
});

test('the accent stands beside its bubble, or is a fault when there is no room', () => {
  const { w } = load(CUT);
  const q = w.parts.layout(9).list.find((x) => x.it.scene === 1 && x.it.j === 0),
    a = w.parts.accentAt(w.parts.spans[1], q);
  assert.ok(a.x >= q.x + q.w);
  const long = load([
    {
      scene: 'chat',
      beats: 4,
      lines: [{ shop: 'ก'.repeat(30) }],
      accent: { text: 'Absolutely.', on: 0 },
    },
    { scene: 'sign', beats: 6 },
  ]).w;
  const q2 = long.parts.layout(3).list[0];
  assert.equal(long.parts.accentAt(long.parts.spans[0], q2), null);
  assert.ok(long.faults.some((f) => f.includes('no room beside its bubble')));
});

test('every frame carries the example label, which no post can take away', () => {
  const { w, ctx } = load(CUT);
  ctx.POST.label = false;
  for (const b of [0.5, 9, 13]) assert.ok(w.draw(b).includes('ตัวอย่างการทักถาม'));
  assert.equal(w.parts.LABEL, 'ตัวอย่างการทักถาม');
  // and it is not a word on the page: no role, so the reading and caption rules leave it alone
  assert.ok(!/class="t"[^>]*>ตัวอย่าง/.test(w.draw(9)));
});

test('the shop name stands in every chat frame; the sign closes the film', () => {
  const { w, calls } = load(CUT);
  w.draw(9);
  assert.ok(
    calls.some(([n, t, , , , , , o]) => n === 'text' && t === 'Shop • Town' && o.role === 'shop'),
  );
  calls.length = 0;
  w.draw(20);
  assert.ok(calls.some(([n]) => n === 'sign'));
});

test('a campaign swaps the shop bubble for its campaign colour', () => {
  assert.equal(load(CUT).w.parts.LOOK.shop, '#89ddfa');
  assert.equal(load(CUT, { campaign: 'coral' }).w.parts.LOOK.shop, '#ec695c');
});

test('the stills: one where each picture has come in, the headline whole, every scene end and the sign', () => {
  const { w } = load(CUT);
  eq(w.keys, [3.2, 5.95, 8.1, 13.95, 21.65]);
  assert.ok(w.keys.length >= 5);
  // the feed holds the scene that sent a picture
  eq(w.feed, [13.95]);
});

test('a feed frame lays the thread in its own sizes', () => {
  const { w, ctx } = load(CUT);
  ctx.F = FEED;
  assert.equal(w.parts.measure(w.parts.items[3]).w, w.parts.LOOK.feed.pic);
  assert.ok(w.parts.room(9).bottom < 1350);
});

test('places keeps each chat scene own picture crops, nothing for the sign', () => {
  const { w } = load(CUT);
  const p = w.places();
  assert.equal(p.length, 3);
  eq(p[0], []);
  assert.equal(p[1].length, 1);
  assert.equal(p[1][0].line, 1);
  assert.ok(p[1][0].k > 0);
  assert.equal(p[2], null);
});

test('a headline too long to stand large is a fault', () => {
  const { w } = load([
    { scene: 'chat', beats: 4, lines: [{ me: 'x' }], head: 'Absolutely no extra charge at all' },
    { scene: 'sign', beats: 6 },
  ]);
  w.draw(3.5);
  assert.ok(w.faults.some((f) => f.includes('too long to stand large')));
});

test('a frame draws each bubble: words escaped, a picture inside its rounded box, typing as three dots', () => {
  const { w, calls } = load([
    {
      scene: 'chat',
      beats: 6,
      lines: [
        { me: 'a <b> & c', at: 0 },
        { pic: 'hand', at: 1 },
        { shop: 'typing', at: 2 },
      ],
    },
    { scene: 'sign', beats: 6 },
  ]);
  const html = w.draw(4);
  assert.ok(calls.some(([n, t]) => n === 'text' && t === 'a &lt;b&gt; &amp; c'));
  assert.ok(calls.some(([n, id]) => n === 'pic' && id === 'hand'));
  assert.match(html, /overflow:hidden;border-radius:46px 46px 46px 12px/);
  assert.equal(html.match(/border-radius:50%/g).length, 3);
});

test('at the sign the thread lifts away before the sign comes in', () => {
  const { w, calls } = load(CUT);
  const lifting = w.draw(14.3);
  assert.match(lifting, /translateY\(-\d/);
  assert.ok(!calls.some(([n]) => n === 'sign'));
  w.draw(15);
  assert.ok(calls.some(([n]) => n === 'sign'));
});
