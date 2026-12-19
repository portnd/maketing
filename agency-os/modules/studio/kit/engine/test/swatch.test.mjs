import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const SOURCE = readFileSync(new URL('../swatch.js', import.meta.url), 'utf8');
const FMT = {
  story: { w: 1080, h: 1920, y0: 262, label: 1426 },
  feed: { w: 1080, h: 1350, y0: 40, label: 1143 },
};

// a shop photograph 2400 px wide on a 1200-wide sheet whose nails sit in nailBox, every pixel one colour
const hand = (o = {}) => ({
  kind: 'work',
  cut: false,
  h: 1100,
  nailBox: [600, 200, 1000, 600],
  ...o,
});

// loads swatch.js the way the stage does, with the stage's parts drawn as plain markup and canvas reads stubbed
const load = ({
  cut,
  lib = { h: hand() },
  brand = {},
  end,
  px = 2400,
  rgb = [190, 120, 130],
  head = true,
}) => {
  const reads = [],
    appended = [],
    photos = [];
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
    cl: (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)),
    lerp: (a, b, x) => a + (b - a) * x,
    go: (b, at, len = 0.5, ease = (x) => x) => ease(Math.max(0, Math.min(1, (b - at) / len))),
    back: (x) => x,
    inOut: (x) => x,
    box: (x, y, w, h, style = '', inner = '') =>
      `<div style="left:${x}px;top:${y}px;width:${w}px;height:${h}px;${style}">${inner}</div>`,
    fill: (c) => `<fill ${c}>`,
    // the stage's photograph: k is the enlargement over the box's cover; drawn here at the sheet scale it gives
    photo: (id, x, y, w, h, o) => {
      const kk = +(o.k * Math.max(w / 1200, h / lib[id].h)).toFixed(6);
      photos.push({ id, x, y, w, h, kk, cx: o.cx, cy: o.cy });
      return `<img data-pic="${id}" data-k=${kk} style="left:${x}px;top:${y}px;width:${w}px;height:${h}px">`;
    },
    grain: () => '<grain>',
    text: (t, x, y, size, font, colour, o = {}) =>
      (o.a ?? 1) <= 0
        ? ''
        : `<div class="t" data-role="${o.role || 'copy'}" data-a="${o.a ?? 1}" data-x="${x}" data-size="${size}">${t}</div>`,
    say: (t, ink, o = {}) => `<say bg="${o.bg}" in="${o.in}">${t}</say>`,
    shop: (ink, o = {}) => `<shop ink="${ink}" ${o.style}>`,
    document: {
      head: head ? { append: (e) => appended.push(e) } : null,
      getElementById: () => null,
      createElement: (tag) =>
        tag === 'style'
          ? { id: '', textContent: '' }
          : {
              getContext: () => ({
                filter: 'none',
                drawImage(img, sx, sy, sw, sh) {
                  reads.push({ src: img.src, sx, sy, sw, sh, filter: this.filter });
                },
                getImageData: (_x, _y, w, h) => {
                  const data = new Uint8ClampedArray(w * h * 4);
                  for (let i = 0; i < data.length; i += 4) data.set([...rgb, 255], i);
                  return { data };
                },
              }),
            },
    },
  };
  vm.createContext(ctx);
  vm.runInContext(SOURCE, ctx);
  // the stage keeps the pictures only after the world has loaded
  ctx.keep.push(
    ...Object.keys(lib).map((id) => ({ src: `../pictures/${id}.jpg`, naturalWidth: px })),
  );
  const draw = (b, fmt = 'story') => {
    ctx.F = FMT[fmt];
    return ctx.W.swatch.draw(b, fmt);
  };
  return { world: ctx.W.swatch, ctx, reads, appended, photos, draw };
};

const SW = [
  { name: 'Rose Base', at: [700, 300], where: 'cuticle' },
  { name: 'Sheer Pink', at: [800, 300], where: 'mid nail' },
  { name: 'Pearl Tip', at: [900, 300], where: 'tip' },
];
const piece = (o = {}) => [
  {
    scene: 'hook',
    beats: 8,
    pic: 'h',
    head: 'Which one?',
    accent: 'hmm.',
    line: 'เลือกไม่ลง',
    swatches: SW,
    ...o.hook,
  },
  {
    scene: 'offer',
    beats: 11,
    pic: 'h',
    head: 'Any colour.',
    name: 'Sheer pink',
    what: 'สีเจล',
    price: '750',
    unit: 'บาท',
    accent: 'flat.',
    line: 'สีเจล 750 บาท',
    ...o.offer,
  },
  { scene: 'close', beats: 8, pic: 'h', line: 'รวมถอดเจลเก่า', ...o.close },
  { scene: 'sign', beats: 10, ...o.sign },
];
const count = (html, s) => html.split(s).length - 1;
// values made in the world's own realm, compared as plain data
const plain = (x) => JSON.parse(JSON.stringify(x));

test('the deck lays its scenes end to end, keys five story stills and feeds the photograph only', () => {
  const { world } = load({ cut: piece() });
  assert.deepEqual(plain(world.scenes), [
    [8, 0, 8],
    [11, 8, 19],
    [8, 19, 27],
    [10, 27, 37],
  ]);
  assert.deepEqual(plain(world.keys), [
    6.4,
    8 + 11 * 0.4,
    8 + 11 * 0.85,
    19 + 8 * 0.6,
    27 + 10 * 0.85,
  ]);
  // the close shows the offer's own picture: one picture is not shown twice in a set, so it stays in the film
  assert.deepEqual(plain(world.feed), [8 + 11 * 0.85]);
  assert.deepEqual(plain(world.pictures), ['h']);
  assert.deepEqual(plain(world.faults), []);
  assert.equal(world.google.length, 0);
  assert.ok(world.faces.some(([f]) => f.includes('Rock Salt')));
  assert.ok(world.faces.some(([f]) => f.includes('800 100px') && f.includes('Montserrat')));
});

test('a close of another picture is fed too', () => {
  const { world } = load({ cut: piece({ close: { pic: 'g' } }), lib: { h: hand(), g: hand() } });
  assert.deepEqual(plain(world.feed), [8 + 11 * 0.85, 19 + 8 * 0.6]);
  assert.deepEqual(plain(world.pictures), ['h', 'g']);
});

test('a deck with nothing cut draws its paper alone', () => {
  const { world, draw } = load({ cut: [] });
  assert.ok(draw(0).startsWith('<fill #f7f3ee>'));
  assert.ok(!draw(0).includes('sd-card'));
  assert.deepEqual(plain(world.keys), []);
  assert.deepEqual(plain(world.places()), []);
});

test('every swatch colour is read from the photograph at its point on the nails, once, when first drawn', () => {
  const { reads, draw } = load({ cut: piece(), rgb: [10, 20, 30] });
  assert.equal(reads.length, 0, 'nothing is read before the stage has kept the pictures');
  const html = draw(2);
  assert.equal(count(html, 'background:rgb(10,20,30)'), 3 + 3, 'three strips and three shut bands');
  // the 1200-wide sheet point scaled to the 2400 px file, a 12 px patch round it
  assert.deepEqual(
    reads.map((r) => [r.sx, r.sy, r.sw]),
    [
      [1388, 588, 24],
      [1588, 588, 24],
      [1788, 588, 24],
    ],
  );
  draw(3);
  assert.equal(reads.length, 3, 'each colour is read once');
});

test('a picture the stage did not keep gives no colour, and the strip stays neutral', () => {
  const { ctx, draw } = load({ cut: piece() });
  ctx.keep.length = 0;
  assert.ok(draw(2).includes('background:#ddd'));
});

test('the library tone is applied when a colour is read, as the stage shows the picture', () => {
  const { reads, draw } = load({ cut: piece(), lib: { h: hand({ tone: 'brightness(1.1)' }) } });
  draw(1);
  assert.equal(reads[0].filter, 'brightness(1.1)');
});

test('the hook shows the deck shut: bands of the set, the print of the offer it opens on, no photograph or price', () => {
  const { draw } = load({ cut: piece() });
  const html = draw(1);
  assert.equal(count(html, '<img'), 0);
  assert.ok(html.includes('Sheer pink'), 'the offer’s name is printed on the shut card');
  assert.ok(!html.includes('>750<'));
  assert.ok(html.includes('Which one?') && html.includes('เลือกไม่ลง'));
  // the turn word lands a third of the way in
  assert.ok(!draw(2.7).includes('hmm.'));
  assert.ok(draw(3.5).includes('hmm.'));
});

test('the first strip swings out on the hook’s beat; the fan opens on the offer and spreads at the close', () => {
  const { draw } = load({ cut: piece() });
  const angles = (html) =>
    [...html.matchAll(/class="sd-card"[^>]*rotate\((-?[\d.]+)deg\)/g)].map((m) => +m[1]);
  assert.deepEqual(angles(draw(0)).slice(0, 3), [-3, -2, -1]);
  assert.deepEqual(angles(draw(2)).slice(0, 3), [-28, -2, -1]);
  assert.deepEqual(angles(draw(10)).slice(0, 3), [-46, -30, -14]);
  assert.deepEqual(angles(draw(22)).slice(0, 3), [-52, -36, -20]);
});

test('the offer opens the window on the photograph, then prints the price and the turn word', () => {
  const { draw } = load({ cut: piece() });
  const opening = draw(8.4);
  assert.ok(opening.includes('clip-path:inset(0 0 '), 'the bands slide away like a shutter');
  assert.ok(!opening.includes('>750<'), 'no price until the window is open');
  const open = draw(14);
  assert.equal(count(open, 'data-pic="h"'), 1);
  assert.ok(open.includes('data-loose') && open.includes('>750<') && open.includes('>บาท<'));
  assert.ok(open.includes('flat.') && open.includes('Any colour.'));
});

test('the window is the stage’s photograph in the window’s box, every nail inside it, never past its pixels', () => {
  const { draw, photos } = load({ cut: piece() });
  draw(17.9);
  assert.equal(photos.length, 1);
  const { w, h, kk, cx, cy } = photos[0];
  assert.equal(w, 520);
  assert.equal(h, 620);
  // the sheet seen through the window holds the whole nail box with its margin, and still every nail under the
  // stage's push-in
  for (const [P, m] of [
    [1, 16 / kk],
    [1.03, 0],
  ]) {
    const hw = w / 2 / (kk * P),
      hh = h / 2 / (kk * P);
    assert.ok(cx - hw <= 600 - m && cx + hw >= 1000 + m, `x ${cx - hw}..${cx + hw} at ${P}`);
    assert.ok(cy - hh <= 200 - m && cy + hh >= 600 + m, `y ${cy - hh}..${cy + hh} at ${P}`);
  }
  // never drawn past its own pixels (2400 px file, 0.97 with the push-in on top), never past the sheet's edge
  assert.ok(kk <= (0.97 * 2) / 1.03 + 1e-6);
  assert.ok(cx - w / 2 / kk >= -1e-6 && cx + w / 2 / kk <= 1200 + 1e-6);
});

test('the offer cuts closer half way through, and the card turns as it does', () => {
  const { draw } = load({ cut: piece() });
  const k = (html) => +html.match(/data-k=([\d.]+)/)[1],
    a = (html) => +[...html.matchAll(/rotate\((-?[\d.]+)deg\) scale/g)].at(-1)[1];
  const before = draw(8 + 5),
    after = draw(8 + 6);
  assert.ok(k(after) / k(before) >= 1.12, 'the cut grows enough to be seen');
  assert.equal(a(before), 6);
  assert.equal(a(after), -3);
});

test('a retouched cut-out is the stage’s to lay: the window draws the picture once, through photo()', () => {
  const { draw, photos } = load({
    cut: piece(),
    lib: { h: hand({ cut: true, finish: { skin: 'retouched' } }) },
  });
  draw(14);
  assert.deepEqual(
    photos.map((p) => p.id),
    ['h'],
  );
});

test('the close carries the set’s print without its price, comes forward, then cuts closer', () => {
  const { draw } = load({ cut: piece() });
  const html = draw(19 + 1);
  assert.ok(html.includes('Sheer pink') && !html.includes('>750<') && !html.includes('flat.'));
  assert.ok(!html.includes('Any colour.'), 'a close says its line alone');
  assert.ok(html.includes('รวมถอดเจลเก่า'));
  const k = (b) => +draw(b).match(/data-k=([\d.]+)/)[1];
  assert.ok(k(19 + 5) / k(19 + 1) >= 1.12);
  // in the feed the card comes down as it comes forward, clear of the frame's top
  const top = (b, f) =>
    +draw(b, f).match(
      /class="sd-card" style="left:[^;]+;top:(-?[\d.]+)px[^"]*rotate\(-?[\d.]+deg\) scale\(1\.1/,
    )[1];
  assert.equal(top(19 + 2, 'feed'), 1085 - (960 - 46) + 60);
  assert.equal(top(19 + 2, 'story'), 1310 - (920 - 46));
});

test('the sign swings the brand card up with its word, punch and lines; the last window waits under it', () => {
  const { draw } = load({ cut: piece() });
  const early = draw(27.2),
    late = draw(27 + 8.5);
  assert.ok(early.includes('data-pic="h"'), 'the window stays until it is covered');
  assert.ok(!late.includes('data-pic="h"'));
  for (const w of ['>Shop<', '>Nails<', 'Mall floor 2', 'LINE: @shop'])
    assert.ok(late.includes(w), w);
  assert.ok(late.includes('background:#89ddfa'));
  assert.ok(late.includes('<shop'), 'the shop tag stays on');
});

test('the post’s own closing lines replace the brand’s on the sign', () => {
  const { draw } = load({ cut: piece(), end: ['Open daily'] });
  const html = draw(36);
  assert.ok(html.includes('Open daily') && !html.includes('Mall floor 2'));
});

test('a closing line too long for the card is a fault', () => {
  const { world, draw } = load({ cut: piece(), end: ['x'.repeat(60)] });
  draw(36);
  assert.ok(world.faults.some((f) => f.includes('too long for the brand card')));
});

test('the brand’s look sets the deck’s colours, faces and sizes, key by key', () => {
  const { draw } = load({
    cut: piece(),
    brand: {
      colours: { paper: '#ffffff', ink: '#111111', signature: '#ff0000' },
      look: {
        swatch: { caption: { bg: '#00ff00' }, tag: { ink: '#eeeeee' }, open: [-40, -20, -10] },
      },
    },
  });
  const html = draw(10);
  assert.ok(html.startsWith('<fill #ffffff>'));
  assert.ok(html.includes('bg="#00ff00"'));
  assert.ok(html.includes('<shop ink="#eeeeee" background:#111111'));
  assert.ok(/rotate\(-40deg\)/.test(html));
  assert.ok(draw(36).includes('background:#ff0000'));
});

test('without colours of its own a brand gets cream, black and sky blue, the caption box in sky blue', () => {
  const { draw } = load({ cut: piece() });
  const html = draw(10);
  assert.ok(html.startsWith('<fill #f7f3ee>'));
  assert.ok(html.includes('bg="#89ddfa"'));
  assert.ok(html.includes('<shop ink="#ffffff" background:#000000'));
});

test('a line already on screen does not wipe in again; a new one does', () => {
  const { draw } = load({ cut: piece({ close: { line: 'สีเจล 750 บาท' } }) });
  assert.ok(draw(19.05).includes('in="1"'));
  assert.ok(draw(8.05).includes('in="0"'));
});

test('the deck reports what it cannot draw cleanly', () => {
  const faults = (o, extra = {}) => load({ cut: piece(o), ...extra }).world.faults.join('\n');
  assert.match(faults({ offer: { line: '' } }), /page has no Thai line/);
  assert.match(faults({ close: { pic: undefined } }), /needs its picture/);
  assert.match(faults({ close: { pic: 'nope' } }), /nope: not in the library/);
  assert.match(faults({ sign: { line: 'ทัก LINE' } }), /sign carries the brand card alone/);
  assert.match(faults({ offer: { name: 'Set 2' } }), /"Set 2": print on a card carries no numbers/);
  assert.match(faults({ offer: { what: 'the best' } }), /forbidden words: best/);
  assert.match(
    faults({ hook: { accent: undefined }, offer: { accent: undefined } }),
    /no page carries the accent word/,
  );
  assert.match(faults({ hook: { swatches: [] } }), /the deck has no swatches/);
  assert.match(
    faults({ hook: { swatches: [{ name: 'Far', at: [10, 10] }] } }),
    /not on the nails of h/,
  );
  assert.match(
    faults({ hook: { swatches: [{ name: 'A very long swatch', at: [700, 300] }] } }),
    /a name of 1 to 14 letters/,
  );
  assert.match(faults({ hook: { swatches: [{ name: 'Lost' }] } }), /no point \(at\)/);
  assert.match(faults({ hook: { scene: 'page' } }), /the deck plays hook, offer, close, sign only/);
  assert.match(
    faults({}, { lib: { h: hand({ nailBox: undefined }) } }),
    /no nailBox, so a swatch cannot be shown to come from the nails/,
  );
  assert.match(
    faults({}, { lib: { h: hand({ kind: 'stock' }) } }),
    /a found picture is never shown with a price/,
  );
  // a brand whose look lets the accent and the line go
  assert.equal(
    faults(
      { hook: { accent: undefined, line: '' }, offer: { accent: undefined } },
      { brand: { look: { swatch: { accent: { every: false }, caption: { every: false } } } } },
    ),
    '',
  );
});

test('the window reports nails it cannot hold, a small photograph and a focus off the nails', () => {
  const at = (lib, o = {}) => {
    const { world, draw } = load({
      cut: piece(o),
      lib: { h: lib },
      ...(lib.px ? { px: lib.px } : {}),
    });
    draw(14);
    return world.faults.join('\n');
  };
  assert.match(
    at(hand({ nailBox: [0, 0, 1200, 1100] })),
    /a nail is cut by the window at every crop/,
  );
  assert.match(at(hand(), { offer: { at: [10, 10] } }), /looks at 10,10, off the nails/);
  assert.match(at(hand({ nailBox: undefined })), /cannot keep every nail inside it/);
  const small = load({ cut: piece(), px: 300 });
  small.draw(14);
  assert.match(small.world.faults.join('\n'), /too small to fill the window/);
  // a nail box at the sheet's edge cannot be centred: the photograph's edge pushes a nail out
  assert.match(
    at(hand({ nailBox: [1100, 200, 1200, 1100] })),
    /a nail runs out of the window|cut by the window/,
  );
});

test('places keeps where each window stood in each frame size, and a template’s place is used as kept', () => {
  const { world, draw } = load({ cut: piece() });
  draw(14, 'feed');
  const feed = world.places();
  assert.equal(feed[0], null, 'the hook shows no photograph');
  assert.equal(feed[3], null);
  assert.deepEqual(plain(feed[1].at), [800, 400]);
  assert.ok(feed[1].k1 > feed[1].k);
  draw(14, 'story');
  assert.notDeepEqual(plain(world.places()[1]), plain(feed[1]));
  const kept = load({
    cut: piece({ offer: { place: { story: { at: [800, 400], k: 0.7, k1: 0.9 } } } }),
  });
  const html = kept.draw(8 + 2);
  assert.ok(html.includes('data-k=0.7'));
  assert.deepEqual(plain(kept.world.places()[1]), { at: [800, 400], k: 0.7, k1: 0.9 });
});

test('the deck’s paper and print are styled once, and nothing breaks without a document head', () => {
  const { appended } = load({ cut: piece() });
  assert.equal(appended.length, 1);
  assert.equal(appended[0].id, 'sd-style');
  assert.ok(appended[0].textContent.includes('.sd-card'));
  assert.doesNotThrow(() => load({ cut: piece(), head: false }));
});
