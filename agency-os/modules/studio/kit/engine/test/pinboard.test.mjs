import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const SOURCE = readFileSync(new URL('../pinboard.js', import.meta.url), 'utf8');
const FMT = {
  story: { w: 1080, h: 1920, y0: 262, label: 1426 },
  feed: { w: 1080, h: 1350, y0: 40, label: 1143 },
};

// a shop photograph 2400 px wide on a 1200-wide sheet whose nails sit in nailBox
const hand = (o = {}) => ({
  kind: 'work',
  cut: false,
  h: 1600,
  nailBox: [400, 500, 800, 1000],
  ...o,
});
// values made in the world's own realm, compared as plain data
const plain = (x) => JSON.parse(JSON.stringify(x));
const count = (html, s) => html.split(s).length - 1;

// loads pinboard.js the way the stage does, with the stage's parts drawn as plain markup
const load = ({
  cut,
  lib = { a: hand(), b: hand(), c: hand() },
  brand = {},
  end,
  px = 2400,
  head = true,
}) => {
  const photos = [],
    appended = [];
  const ctx = {
    W: {},
    POST: { cut, end },
    BRAND: {
      shopLabel: 'Shop • Town',
      name: 'Shop',
      end: { word: 'Shop', punch: 'Nails', lines: ['Mall floor 2', 'LINE: @shop'] },
      fonts: { accent: 'Rock Salt' },
      forbidden: ['best'],
      ...brand,
    },
    LIB: lib,
    F: FMT.story,
    keep: [],
    FACE: () => ({ headline: 'Montserrat', text: 'Montserrat', thai: 'Anuphan' }),
    SMALL: () => "'Montserrat','Anuphan'",
    fit: (t) => (String(t).length > 40 ? 20 : 100),
    wide: (t) => String(t).length * 0.6,
    cl: (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)),
    lerp: (a, b, x) => a + (b - a) * x,
    go: (b, at, len = 0.5, ease = (x) => x) => ease(Math.max(0, Math.min(1, (b - at) / len))),
    out: (x) => x,
    inOut: (x) => x,
    box: (x, y, w, h, style = '', inner = '') =>
      `<div style="left:${x}px;top:${y}px;width:${w}px;height:${h}px;${style}">${inner}</div>`,
    fill: (c) => `<fill ${c}>`,
    grain: () => '<grain>',
    svg: (inner, style) => `<svg style="${style}">${inner}</svg>`,
    photo: (id, x, y, w, h, o) => {
      photos.push({ id, x, y, w, h, ...o });
      return `<photo ${id} k=${o.k}>`;
    },
    text: (t, x, y, size, font, colour, o = {}) =>
      (o.a ?? 1) <= 0
        ? ''
        : `<div class="t" data-role="${o.role || 'copy'}" data-a="${o.a ?? 1}" data-size="${size}">${t}</div>`,
    say: (t, ink, o = {}) => `<say bg="${o.bg}" in="${o.in}">${t}</say>`,
    shop: (ink, o = {}) => `<shop ink="${ink}" ${o.style}>`,
    document: {
      head: head ? { append: (e) => appended.push(e) } : null,
      getElementById: () => null,
      createElement: () => ({ id: '', textContent: '' }),
    },
  };
  vm.createContext(ctx);
  vm.runInContext(SOURCE, ctx);
  ctx.keep.push(
    ...Object.keys(lib).map((id) => ({ src: `../pictures/${id}.jpg`, naturalWidth: px })),
  );
  const draw = (b, fmt = 'story') => {
    ctx.F = FMT[fmt];
    photos.length = 0;
    return ctx.W.pinboard.draw(b, fmt);
  };
  return { world: ctx.W.pinboard, ctx, photos, appended, draw };
};

const piece = (o = {}) => [
  {
    scene: 'drop',
    beats: 9,
    prints: [{ pic: 'a', note: 'all ten' }, { pic: 'b', note: 'bows' }, { pic: 'c' }],
    head: '18 looks.',
    accent: 'Holiday.',
    line: 'มี 18 แบบ',
    ...o.drop,
  },
  {
    scene: 'offer',
    beats: 14,
    pic: 'a',
    head: 'Full set.',
    price: '2,000',
    unit: 'บาท',
    accent: 'this one.',
    line: 'ทั้งเซ็ต 2,000 บาท',
    ...o.offer,
  },
  { scene: 'close', beats: 9, pic: 'b', line: 'รวมล้างสีเก่า', ...o.close },
  { scene: 'sign', beats: 12, ...o.sign },
];

test('the board lays its scenes end to end and keys five story stills, the feed on the photographs', () => {
  const { world } = load({ cut: piece() });
  assert.deepEqual(plain(world.scenes), [
    [9, 0, 9],
    [14, 9, 23],
    [9, 23, 32],
    [12, 32, 44],
  ]);
  assert.deepEqual(plain(world.keys), [
    9 * 0.85,
    9 + 14 * 0.4,
    9 + 14 * 0.85,
    23 + 9 * 0.6,
    32 + 12 * 0.85,
  ]);
  assert.deepEqual(plain(world.feed), [9 + 14 * 0.85, 23 + 9 * 0.6]);
  assert.deepEqual(plain(world.pictures), ['a', 'b', 'c']);
  assert.deepEqual(plain(world.faults), []);
  assert.ok(world.faces.some(([f]) => f.includes('Rock Salt')));
});

test('a close of the offer’s own picture stays out of the feed: one picture is not shown twice in a set', () => {
  const { world } = load({ cut: piece({ close: { pic: 'a' } }) });
  assert.deepEqual(plain(world.feed), [9 + 14 * 0.85]);
});

test('a board with nothing cut draws its paper alone', () => {
  const { world, draw } = load({ cut: [] });
  assert.ok(draw(0).startsWith('<fill #f7f3ee>'));
  assert.ok(!draw(0).includes('pb-print'));
  assert.deepEqual(plain(world.places()), []);
});

test('the drop lets its prints fall in one by one across the first half, each taped down once it lies', () => {
  const { draw } = load({ cut: piece() });
  assert.equal(count(draw(0.2), 'pb-print'), 0);
  assert.equal(count(draw(0.4), 'pb-print'), 1);
  // three prints over 9 beats: one every 1.8 beats
  assert.equal(count(draw(2.0), 'pb-print'), 1);
  assert.equal(count(draw(2.2), 'pb-print'), 2);
  assert.equal(count(draw(4.2), 'pb-print'), 3);
  const falling = draw(0.4);
  assert.ok(
    /translateY\(-[\d.]+px\) scale\(1\.0[1-9]/.test(falling),
    'still in the air: above and larger',
  );
  assert.equal(count(falling, 'pb-tape"'), 0);
  const lying = draw(8);
  assert.equal(count(lying, 'class="pb-tape"'), 3);
  assert.ok(lying.includes('rgba(137,221,250,0.55)'), 'tape in the brand’s own colour');
  assert.ok(lying.includes('all ten') && lying.includes('bows'));
  assert.ok(lying.includes('18 looks.') && lying.includes('มี 18 แบบ'));
});

test('the turn word of a drop lands a third of the way in, with no arrow; the offer’s draws its arrow', () => {
  const { draw } = load({ cut: piece() });
  assert.ok(!draw(3).includes('Holiday.'));
  assert.ok(draw(3.5).includes('Holiday.'));
  assert.ok(!draw(8).includes('<svg'));
  const offer = draw(9 + 3);
  assert.ok(offer.includes('this one.'));
  assert.ok(
    offer.includes('stroke-dashoffset="0"') && count(offer, '<path') === 2,
    'the arrow is drawn with its head',
  );
  assert.ok(/stroke-dashoffset="[1-9]/.test(draw(9 + 1.7)), 'half drawn');
});

test('every print shows its photograph with every nail inside, never past its pixels', () => {
  const { draw, photos } = load({ cut: piece() });
  draw(8);
  assert.equal(photos.length, 3);
  for (const p of photos) {
    const kk = p.k * Math.max(p.w / 1200, p.h / 1600);
    // the nails with their margin before the stage's push-in, every nail still inside under it
    for (const [P, m] of [
      [1, 16 / kk],
      [1.03, 0],
    ]) {
      const hw = p.w / 2 / (kk * P),
        hh = p.h / 2 / (kk * P);
      assert.ok(
        p.cx - hw <= 400 - m && p.cx + hw >= 800 + m,
        `x ${p.cx - hw}..${p.cx + hw} at ${P}`,
      );
      assert.ok(
        p.cy - hh <= 500 - m && p.cy + hh >= 1000 + m,
        `y ${p.cy - hh}..${p.cy + hh} at ${P}`,
      );
    }
    assert.ok(kk <= (0.97 * 2) / 1.03 + 1e-9);
    assert.ok(
      p.cx - p.w / 2 / kk >= -1e-9 && p.cy + p.h / 2 / kk <= 1600 + 1e-9,
      'inside the sheet',
    );
  }
});

test('the offer’s square print lands, the price on its foot, and cuts closer as it turns', () => {
  const { draw, photos } = load({ cut: piece() });
  const early = draw(9 + 0.5);
  assert.ok(!early.includes('>2,000<'), 'the price is written once the print lies');
  const html = draw(9 + 3);
  assert.ok(html.includes('>2,000<') && html.includes('>บาท<'));
  assert.ok(html.includes('Full set.') && html.includes('ทั้งเซ็ต 2,000 บาท'));
  const hero = () => photos.find((p) => p.id === 'a' && p.w > 500);
  draw(9 + 6.5);
  const before = hero().k;
  const a0 = +draw(9 + 6.5).match(/width:690px[^"]*rotate\((-?[\d.]+)deg/)[1];
  draw(9 + 8);
  assert.ok(hero().k / before >= 1.12);
  const a1 = +draw(9 + 8).match(/width:690px[^"]*rotate\((-?[\d.]+)deg/)[1];
  assert.equal(a0, 2.5);
  assert.equal(a1, 2.5 - 6);
});

test('the prints of the drop move aside for the offer, smaller', () => {
  const { draw, photos } = load({ cut: piece() });
  draw(9 + 2);
  const small = photos.filter((p) => p.w < 300);
  assert.equal(small.length, 2, 'two prints fit the story’s side column');
  draw(9 + 2, 'feed');
  assert.equal(photos.filter((p) => p.w < 300).length, 1, 'one in the feed');
});

test('an offer after no drop stands alone', () => {
  const { draw, photos } = load({ cut: piece().slice(1) });
  draw(3);
  assert.equal(photos.length, 1);
});

test('the close lifts one print close to the lens and cuts closer half way', () => {
  const { draw, photos } = load({ cut: piece() });
  const html = draw(23 + 2);
  assert.ok(html.includes('รวมล้างสีเก่า') && !html.includes('Full set.'));
  const k0 = photos[0].k;
  draw(23 + 6);
  assert.ok(photos[0].k / k0 >= 1.12);
  assert.ok(
    Math.abs(photos[0].w - (800 - (2 * 5 * 800) / 72)) < 1e-9,
    "the square print's picture: 62 of its 72 mm",
  );
});

test('the sign is a taped card with the brand’s word, punch and lines, and no photograph', () => {
  const { draw, photos } = load({ cut: piece() });
  const html = draw(32 + 10);
  assert.equal(photos.length, 0);
  for (const w of ['>Shop<', '>Nails<', 'Mall floor 2', 'LINE: @shop', '<shop'])
    assert.ok(html.includes(w), w);
  assert.equal(count(html, 'class="pb-tape"'), 3);
  assert.ok(!draw(32.05).includes('class="pb-tape"'), 'no tape while the card falls');
});

test('the post’s own closing lines replace the brand’s, and a line too long for the card is a fault', () => {
  const own = load({ cut: piece(), end: ['Open daily'] });
  assert.ok(own.draw(42).includes('Open daily'));
  const long = load({ cut: piece(), end: ['x'.repeat(60)] });
  long.draw(42);
  assert.ok(long.world.faults.some((f) => f.includes('too long for the closing card')));
});

test('the brand’s look sets the board’s colours and faces, key by key', () => {
  const { draw } = load({
    cut: piece(),
    brand: {
      colours: { paper: '#ffffff', ink: '#111111', signature: '#ff0000' },
      look: { pinboard: { caption: { bg: '#00ff00' }, print: '#fafafa' } },
    },
  });
  const html = draw(8);
  assert.ok(html.startsWith('<fill #ffffff>'));
  assert.ok(html.includes('rgba(255,0,0,0.55)'));
  assert.ok(html.includes('bg="#00ff00"'));
  assert.ok(html.includes('background:#fafafa'));
  assert.ok(html.includes('<shop ink="#ffffff" background:#111111'));
});

test('the board reports what it cannot draw cleanly', () => {
  const faults = (o, extra = {}) => load({ cut: piece(o), ...extra }).world.faults.join('\n');
  assert.match(faults({ close: { line: '' } }), /page has no Thai line/);
  assert.match(faults({ drop: { prints: [] } }), /a drop needs its prints/);
  assert.match(
    faults({ drop: { prints: [{ pic: 'a' }, { pic: 'b' }, { pic: 'c' }, { pic: 'a' }] } }),
    /three prints at most/,
  );
  assert.match(faults({ offer: { pic: undefined } }), /the offer needs its picture/);
  assert.match(faults({ close: { pic: 'nope' } }), /nope: not in the library/);
  assert.match(faults({ sign: { line: 'ทัก LINE' } }), /sign carries the brand card alone/);
  assert.match(faults({ drop: { prints: [{ pic: 'a', note: 'set 2' }] } }), /carries no numbers/);
  assert.match(
    faults({ drop: { prints: [{ pic: 'a', note: 'a very long note here' }] } }),
    /16 letters at most/,
  );
  assert.match(
    faults({ drop: { prints: [{ pic: 'a', note: 'the best' }] } }),
    /forbidden words: best/,
  );
  assert.match(
    faults({ drop: { scene: 'page' } }),
    /the board plays drop, offer, close, sign only/,
  );
  assert.match(
    faults({ drop: { accent: undefined }, offer: { accent: undefined } }),
    /no page carries the accent word/,
  );
  assert.match(
    faults({}, { lib: { a: hand({ kind: 'stock' }), b: hand(), c: hand() } }),
    /a found picture is never shown with a price/,
  );
  assert.equal(
    faults(
      { drop: { accent: undefined, line: '' }, offer: { accent: undefined } },
      { brand: { look: { pinboard: { accent: { every: false }, caption: { every: false } } } } },
    ),
    '',
  );
});

test('a print reports nails it cannot hold, a small photograph and a focus off the nails', () => {
  const at = (lib, o = {}, px) => {
    const { world, draw } = load({ cut: piece(o), lib: { a: lib, b: hand(), c: hand() }, px });
    draw(9 + 3);
    return world.faults.join('\n');
  };
  assert.match(
    at(hand({ nailBox: [0, 0, 1200, 1600] })),
    /a nail is cut by the print's edge at every crop/,
  );
  assert.match(at(hand(), { offer: { at: [10, 10] } }), /looks at 10,10, off the nails/);
  assert.match(at(hand({ nailBox: undefined })), /cannot keep every nail inside it/);
  assert.match(at(hand(), {}, 300), /too small to fill the print/);
  assert.match(
    at(hand({ nailBox: [1100, 0, 1200, 1600] })),
    /a nail runs out of the print|cut by the print's edge/,
  );
});

test('places keeps each print’s crop per frame size, and a template’s place is used as kept', () => {
  const { world, draw } = load({ cut: piece() });
  draw(8, 'feed');
  const feed = plain(world.places());
  assert.equal(feed[0].length, 3);
  assert.deepEqual(feed[0][0].at, [600, 750]);
  assert.equal(feed[1], null, 'the offer is not drawn yet');
  assert.equal(feed[3], null);
  draw(9 + 3, 'story');
  assert.ok(plain(world.places())[1].k1 >= plain(world.places())[1].k);
  const kept = load({
    cut: piece({ offer: { place: { story: { at: [600, 750], k: 0.5, k1: 0.6 } } } }),
  });
  kept.draw(9 + 3);
  const hero = kept.photos.find((p) => p.id === 'a' && p.w > 500);
  assert.ok(Math.abs(hero.k * Math.max(hero.w / 1200, hero.h / 1600) - 0.5) < 1e-9);
});

test('the board’s prints and tape are styled once, and nothing breaks without a document head', () => {
  const { appended } = load({ cut: piece() });
  assert.equal(appended.length, 1);
  assert.equal(appended[0].id, 'pb-style');
  assert.ok(appended[0].textContent.includes('.pb-tape'));
  assert.doesNotThrow(() => load({ cut: piece(), head: false }));
});
