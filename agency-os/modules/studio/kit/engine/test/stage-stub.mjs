// A stand-in for the stage (stage.js) that a house world is loaded into for its tests: the stage's helpers are
// recorded instead of drawn, and text is measured by a fixed, simple model of a typeface, so every number a test
// expects can be worked out by hand.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

export const FMT = {
  feed: { w: 1080, h: 1350, y0: 40, label: 1143, safe: [40, 1310] },
  story: { w: 1080, h: 1920, y0: 262, label: 1426, safe: [250, 1590] },
};

// the type model, per pixel of size: every letter 0.6 wide with no side bearing, capitals 0.7 tall, descenders
// (g j p q y) 0.2 deep; the font's own box 0.95 up and 0.25 down; the accent face is the same but 0.9 up, 0.5 down
export const METRIC = {
  adv: 0.6,
  cap: 0.7,
  desc: 0.2,
  fa: 0.95,
  fd: 0.25,
  accent: { fa: 0.9, fd: 0.5 },
};
export const measure = (t, font) => {
  const size = +font.match(/([\d.]+)px/)[1],
    accent = /Rock Salt/.test(font),
    n = [...t].length;
  return {
    actualBoundingBoxLeft: 0,
    actualBoundingBoxRight: n * METRIC.adv * size,
    actualBoundingBoxAscent: METRIC.cap * size,
    actualBoundingBoxDescent: /[gjpqy,]/.test(t) ? METRIC.desc * size : 0,
    fontBoundingBoxAscent: (accent ? METRIC.accent.fa : METRIC.fa) * size,
    fontBoundingBoxDescent: (accent ? METRIC.accent.fd : METRIC.fd) * size,
  };
};

export const BRAND = {
  name: 'Shop',
  shopLabel: 'Shop • Town',
  contact: 'LINE',
  colours: { paper: '#f7f3ee', signature: '#89ddfa', ink: '#000000' },
  fonts: { headline: 'Montserrat', text: 'Montserrat', thai: 'Anuphan', accent: 'Rock Salt' },
  end: { word: 'Shop', punch: 'Nails', lines: ['Mall 2', 'LINE: Shop @mall'] },
  look: {
    scenes: {
      ground: '#89ddfa',
      caption: { alt: '#89ddfa' },
      tag: { alt: { bg: '#ffffff', ink: '#000000' } },
    },
  },
  facts: { 'set-2000': { numbers: ['2,000'] }, 'gel-750': { numbers: ['750'] } },
};

/**
 * Loads a world file the way the stage does. `pixels(img, sx, sy, sw, sh)` gives the [r, g, b] a canvas reads from
 * a picture (default mid grey). Returns the world, the recorded calls and the context, whose F can be changed.
 */
export function load(
  file,
  { cut, lib, brand = BRAND, fmt = 'story', end, pixels = () => [128, 128, 128], widths = {} },
) {
  const calls = [];
  const rec =
    (name, html = () => `<${name}>`) =>
    (...a) => {
      calls.push([name, ...a]);
      return html(...a);
    };
  const keep = Object.keys(lib).flatMap((id) => [
    ...(lib[id].cut
      ? [{ src: `../pictures/${id}-cut.png`, naturalWidth: widths[id] ?? 1200 }]
      : []),
    { src: `../pictures/${id}.jpg`, naturalWidth: widths[id] ?? 1200 },
  ]);
  const canvas = () => {
    let font = '',
      drawn = null;
    return {
      width: 0,
      height: 0,
      getContext: () => ({
        set font(f) {
          font = f;
        },
        get font() {
          return font;
        },
        measureText: (t) => measure(t, font),
        drawImage: (img, sx, sy, sw, sh, dx, dy, w, h) => {
          drawn = { img, sx, sy, sw, sh, w, h };
        },
        getImageData: (_x, _y, w, h) => {
          const data = new Uint8ClampedArray(w * h * 4),
            [r, g, b] = pixels(drawn.img, drawn.sx, drawn.sy, drawn.sw, drawn.sh);
          for (let i = 0; i < data.length; i += 4) data.set([r, g, b, 255], i);
          return { data };
        },
      }),
    };
  };
  const cl = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const ctx = {
    W: {},
    POST: { cut, ...(end ? { end } : {}) },
    BRAND: brand,
    LIB: lib,
    F: FMT[fmt],
    keep,
    FACE: () => ({ headline: 'Montserrat', text: 'Montserrat', thai: 'Anuphan', ...brand.fonts }),
    SMALL: () => "'Montserrat','Anuphan'",
    // the advance of a line per pixel of size, as the model above
    wide: (t, _f, ls = 0) => [...t].length * (METRIC.adv + ls),
    fit: (t, _f, max, ls = 0) => Math.floor(max / ([...t].length * (METRIC.adv + ls))),
    cl,
    lerp: (a, b, x) => a + (b - a) * x,
    inOut: (x) => cl(x),
    go: (b, at, len = 0.5, ease = (x) => cl(x)) => ease((b - at) / len),
    mix: (a, b, x) => (x <= 0 ? a : x >= 1 ? b : `mix(${a},${b},${x.toFixed(2)})`),
    box: rec(
      'box',
      (x, y, w, h, style = '', inner = '') => `<box ${x},${y},${w},${h} ${style}>${inner}</box>`,
    ),
    fill: rec('fill', (c) => `<fill ${c}>`),
    text: rec(
      'text',
      (t, x, y, size, font, colour, o = {}) =>
        `<div class="t" data-x="${x}" data-y="${y}" style="${o.style || ''}">${t}</div>`,
    ),
    say: rec('say', (t) => `<say ${t}>`),
    shop: rec('shop', () => '<shop>'),
    pic: rec('pic'),
    photo: rec('photo'),
    document: { createElement: canvas },
  };
  vm.createContext(ctx);
  vm.runInContext(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'), ctx);
  return { world: Object.values(ctx.W)[0], calls, ctx, use: (f) => (ctx.F = FMT[f]) };
}

// plain data from the world's own realm, for deepEqual
export const plain = (x) => JSON.parse(JSON.stringify(x));
export const texts = (calls) =>
  calls
    .filter((c) => c[0] === 'text')
    .map(([, t, x, y, size, font, colour, o]) => ({ t, x, y, size, font, colour, o: o || {} }));
