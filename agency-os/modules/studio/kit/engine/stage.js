// The stage every world plays on. A world is a file in worlds/: it owns its colours, type, layout and way of moving.
// Time is counted in beats of its song. Layouts live in a box that starts at F.y0, so one drawing serves the feed and the story.
const W = {},
  FMT = {
    feed: { w: 1080, h: 1350, y0: 40, label: 1143, safe: [40, 1310] },
    story: { w: 1080, h: 1920, y0: 262, label: 1426, safe: [250, 1590] },
  };
let BRAND,
  LIB,
  POST,
  GRAIN,
  F = FMT.story;
const r = document.getElementById('r');
const cl = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const out = (x) => 1 - Math.pow(1 - cl(x), 4),
  inOut = (x) => {
    x = cl(x);
    return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
  };
const back = (x) => {
  x = cl(x);
  const c = 1.4;
  return 1 + (c + 1) * Math.pow(x - 1, 3) + c * Math.pow(x - 1, 2);
};
const lerp = (a, b, x) => a + (b - a) * x;
// how far an entrance has come: go(b, 4) starts on beat 4 and takes half a beat
const go = (b, at, len = 0.5, ease = out) => ease((b - at) / len);
const mix = (a, b, x) => {
  const p = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16)),
    A = p(a),
    B = p(b);
  return (
    '#' +
    A.map((v, i) =>
      Math.round(lerp(v, B[i], cl(x)))
        .toString(16)
        .padStart(2, '0'),
    ).join('')
  );
};
const box = (x, y, w, h, style = '', inner = '') =>
  `<div style="left:${x}px;top:${y}px;width:${w}px;height:${h}px;${style}">${inner}</div>`;
const fill = (c, inner = '') => `<div style="inset:0;background:${c}">${inner}</div>`;
const svg = (inner, style = '') =>
  `<svg style="left:0;top:0;width:${F.w}px;height:${F.h}px;overflow:visible;${style}" viewBox="0 0 ${F.w} ${F.h}">${inner}</svg>`;
// put the point (ax, ay) of a picture, measured on its 1200-wide sheet, at (x, y) on the canvas
const pic = (id, x, y, k, o = {}) => {
  const p = LIB[id],
    [ax, ay] = o.at || [600, p.h / 2],
    src = `../pictures/${id}${o.photo || !p.cut ? '.jpg' : '-cut.png'}`;
  const t = `translate(${x}px,${y}px) rotate(${o.turn || 0}deg) scale(${k * (o.flip ? -1 : 1)},${k}) translate(${-ax}px,${-ay}px)`;
  const i = (f, c = '') =>
    `<img data-pic="${id}" ${c} decoding="sync" src="${src}" style="left:0;top:0;width:1200px;transform-origin:0 0;transform:${t};filter:${f};${o.clip ? `clip-path:${o.clip};` : ''}${o.style || ''}">`;
  return (
    (o.shadow
      ? `<div style="left:0;top:0;transform:translate(${o.shadow[0]}px,${o.shadow[1]}px);filter:blur(${o.shadow[2]}px) opacity(${o.shadow[3]})">${i('brightness(0)', 'data-shadow')}</div>`
      : '') + i(o.filter || p.tone || 'none', `data-k=${k}`)
  );
};
// a photograph that fills a box; when its cut-out has retouched skin, that skin lies exactly over the photograph: (cx, cy) of the sheet sits in the middle of it
const photo = (id, x, y, w, h, o = {}) => {
  const p = LIB[id],
    k = (o.k || 1) * Math.max(w / 1200, h / p.h),
    cx = cl(o.cx ?? 600, w / 2 / k, 1200 - w / 2 / k),
    cy = cl(o.cy ?? p.h / 2, h / 2 / k, p.h - h / 2 / k);
  return box(
    x,
    y,
    w,
    h,
    `overflow:hidden;${o.style || ''}`,
    pic(id, w / 2, h / 2, k, { ...o, at: [cx, cy], photo: true, style: '' }) +
      (p.cut && p.finish?.skin === 'retouched'
        ? pic(id, w / 2, h / 2, k, { ...o, at: [cx, cy], style: '' })
        : ''),
  );
};
// a photograph placed by hand whose plain wall, cloth or fur runs on past its own top or bottom edge: the last strip is drawn out and softened, so no copy of anything shows
const tall = (id, sx, y, k, o = {}) => {
  const h = LIB[id].h,
    end = y + h * k,
    T = y > 0,
    B = end < F.h,
    opt = { ...o, photo: true },
    fade = o.fade || 150,
    Z = 24 * k;
  const strip = (from, top, height) =>
    `<div style="left:-140px;top:${top}px;width:${F.w + 280}px;height:${height}px;overflow:hidden;filter:blur(60px)"><div style="left:140px;top:0;width:${F.w}px;height:${Z}px;overflow:hidden;transform-origin:0 0;transform:scaleY(${height / Z})">${pic(id, 540, 0, k, { ...opt, at: [sx, from] }).replace(/data-k=\S+/g, 'data-ext')}</div></div>`;
  const mask = `linear-gradient(180deg,${T ? `transparent ${y + 2}px,#000 ${y + fade}px` : '#000 0'},${B ? `#000 ${end - fade}px,transparent ${end - 2}px` : '#000 100%'})`;
  return (
    (T ? strip(0, -140, y + fade + 140) : '') +
    (B ? strip(h - 24, end - fade, F.h - end + fade + 140) : '') +
    `<div style="inset:0;-webkit-mask-image:${mask}">${pic(id, 540, y, k, { ...opt, at: [sx, 0] })}</div>`
  );
};
const wide = (t, f, ls = 0) => {
  const s = document.createElement('span');
  s.style.cssText = `position:absolute;white-space:nowrap;font:${f.replace(/(\d+)px/, '100px')};letter-spacing:${ls}em;${fitStyle}`;
  s.textContent = t;
  document.body.append(s);
  const w = s.getBoundingClientRect().width;
  s.remove();
  return w / 100;
};
let fitStyle = '';
// the size at which a line is exactly `max` wide
const fit = (t, f, max, ls = 0, style = '') => {
  const key = [t, f, max, ls, style].join('|');
  if (!fit.m[key]) {
    fitStyle = style;
    fit.m[key] = Math.floor(max / wide(t, f, ls));
    fitStyle = '';
  }
  return fit.m[key];
};
fit.m = {};
// text. role: headline | label | copy | shop. font is a CSS font shorthand with any px size, e.g. "800 1px Unbounded"
const text = (t, x, y, size, font, colour, o = {}) => {
  const a = o.align || 'l',
    op = o.a ?? 1;
  if (op <= 0) return '';
  return `<div class="t" data-role="${o.role || 'copy'}" data-a="${op}" style="left:${a == 'c' ? x - 2000 : a == 'r' ? x - 4000 : x}px;top:${y}px;${a == 'l' ? '' : `width:4000px;text-align:${a == 'c' ? 'center' : 'right'};`}font:${font.replace(/(\d+)px/, size + 'px/1')};letter-spacing:${o.ls || 0}em;color:${colour};opacity:${op};${o.lh ? `line-height:${o.lh};` : ''}${o.style || ''}"><span>${t}</span></div>`;
};
// the brand's own faces: brand.fonts { headline, text, thai }, each a Google font
const FACE = () => ({
    headline: 'Bodoni Moda',
    text: 'Montserrat',
    thai: 'Anuphan',
    ...BRAND.fonts,
  }),
  SMALL = () => `'${FACE().text}','${FACE().thai}'`,
  SIGN = () => `500 1px '${FACE().headline}'`;
// the constant: the shop's name always stands in the same corner, in the same face, black or white, without a box
const shop = (ink, o = {}) =>
  text(BRAND.shopLabel, 56, F.label + 100, 40, `600 1px ${SMALL()}`, ink, { role: 'shop', ...o });
// the Thai line. Its face belongs to the world; a box is the exception, not the rule
const say = (t, ink, o = {}) => {
  const e = o.in ?? 1,
    s = o.size || 54;
  return `<div class="t" data-role="label" data-a="${e}" style="left:${o.x ?? 56}px;top:${o.y ?? F.label - 4}px;font:${(o.font || `600 1px ${SMALL()}`).replace(/(\d+)px/, s + 'px/1.5')};color:${ink};${o.bg ? `background:${o.bg};padding:0 24px;` : ''}clip-path:inset(-20% ${(1 - e) * 100}% -20% 0);${o.style || ''}"><span>${t}</span></div>`;
};
// every film closes on the same sign, in the colours of its own world
const sign = (b, c) => {
  const [word, punch] = [BRAND.end.word, BRAND.end.punch],
    size = Math.min(
      300,
      fit(word, SIGN(), 1000, -0.05),
      punch ? fit(punch, 'italic ' + SIGN(), 1000, -0.05) : 300,
    ),
    u = (a) => {
      const x = go(b, a, 0.6);
      return `opacity:${x};transform:translateY(${(1 - x) * 40}px)`;
    },
    y = F.h / 2 - 440,
    f = SIGN(),
    v = "font-variation-settings:'opsz' 30;";
  return (
    fill(c.bg) +
    text(word, 540, y - 14, size, f, c.ink, {
      align: 'c',
      ls: -0.05,
      role: 'headline',
      style: v + u(-0.3),
    }) +
    (punch
      ? text(punch, 540, y + 266, size, 'italic ' + f, c.accent || c.ink, {
          align: 'c',
          ls: -0.05,
          role: 'headline',
          style: v + u(0.3),
        })
      : '') +
    box(
      540 - 34,
      y + 604,
      68,
      14,
      `background:${c.dot || BRAND.colours?.ground?.[0] || c.ink};transform:scaleX(${go(b, 0.8, 0.6)})`,
    ) +
    (POST.end || BRAND.end.lines)
      .map((l, i) =>
        text(l, 540, y + 672 + i * 70, 44, `500 1px ${SMALL()}`, c.ink, {
          align: 'c',
          a: go(b, 1, 0.6),
        }),
      )
      .join('')
  );
};
// a soft shadow rising from the foot of a photograph, so that small words can be read on it
const shade = (a = 0.6, from = 52) =>
  `<div style="inset:0;background:linear-gradient(180deg,rgba(0,0,0,0) ${from}%,rgba(0,0,0,${a}) 88%)"></div>`;
const grain = (a = 0.5, mode = 'multiply') =>
  `<div style="inset:0;background:url(${GRAIN});opacity:${a};mix-blend-mode:${mode}"></div>`;
const makeGrain = () => {
  const c = document.createElement('canvas');
  c.width = c.height = 320;
  const x = c.getContext('2d'),
    d = x.createImageData(320, 320);
  let s = 7;
  for (let i = 0; i < d.data.length; i += 4) {
    s = (s * 16807) % 2147483647;
    const v = 205 + (s % 50);
    d.data[i] = d.data[i + 1] = d.data[i + 2] = v;
    d.data[i + 3] = 255;
  }
  x.putImageData(d, 0, 0);
  return c.toDataURL();
};
// The parts a world draws with (guide/START.md). A world is a script loaded after this one and calls them by name,
// so they are put on the page's global object, where every later script finds them.
Object.assign(globalThis, {
  cl,
  out,
  inOut,
  back,
  lerp,
  go,
  mix,
  box,
  fill,
  svg,
  pic,
  photo,
  tall,
  fit,
  text,
  shop,
  say,
  sign,
  shade,
  grain,
});

window.setup = async (brand, lib, post) => {
  BRAND = brand;
  LIB = lib;
  POST = post;
  GRAIN = makeGrain();
  await new Promise((ok, no) => {
    const s = document.createElement('script');
    // a house world is the engine's own (house.js: `cut` from the brand's scenes, `doodle` its drawn room); any
    // other is the workshop's
    s.src = Object.hasOwn(HOUSE_WORLDS, post.world)
      ? HOUSE_WORLDS[post.world]
      : `../worlds/${post.world}.js`;
    s.onload = ok;
    s.onerror = () => no(new Error('no world ' + post.world));
    document.head.append(s);
  });
  const w = W[post.world],
    face = FACE(),
    fams = [
      ...(brand.google || [
        'Bodoni+Moda:ital,opsz,wght@0,6..96,400..700;1,6..96,400..700',
        'Montserrat:wght@400..700',
        'Anuphan:wght@400..700',
      ]),
      ...w.google,
    ];
  for (const f of fams)
    await new Promise((ok, no) => {
      const l = document.createElement('link');
      l.rel = 'stylesheet';
      l.href = `https://fonts.googleapis.com/css2?family=${f}&display=block`;
      l.onload = ok;
      l.onerror = () => no(new Error('font not served: ' + f));
      document.head.append(l);
    });
  const miss = [];
  for (const [f, t] of [
    [`500 100px '${face.headline}'`, 'Ag8'],
    [`600 100px '${face.text}'`, 'Ag8'],
    [`600 100px '${face.thai}'`, 'กั้8'],
    ...w.faces,
  ]) {
    const got = await document.fonts.load(f, t + ' Ag8');
    if (!got.length) miss.push(f + ' for ' + t);
  }
  window.keep = [];
  for (const p of w.pictures)
    for (const u of lib[p].cut
      ? [`../pictures/${p}-cut.png`, `../pictures/${p}.jpg`]
      : [`../pictures/${p}.jpg`]) {
      const i = new Image();
      i.src = u;
      await i.decode().catch(() => miss.push('picture ' + u));
      keep.push(i);
    }
  return {
    missing: miss,
    scenes: w.scenes,
    keys: w.keys,
    feed: w.feed,
    pictures: w.pictures,
    nailsAt: w.nailsAt,
  };
};
// while a page waits to be read, its photographs come 3% closer, each inside its own frame; `still` names pictures that must not move
window.draw = (b, f = 'story', push = 0) => {
  F = FMT[f];
  r.style.width = F.w + 'px';
  r.style.height = F.h + 'px';
  const w = W[POST.world];
  r.innerHTML = w.draw(b, f);
  if (push > 0 && w.push !== false)
    for (const i of r.querySelectorAll('img')) {
      if ((w.still || []).includes(i.dataset.pic) || 'ext' in i.dataset) continue;
      const p = i.parentElement,
        x = (p.offsetWidth || F.w) / 2,
        y = (p.offsetHeight || F.h) / 2;
      i.style.transform =
        `translate(${x}px,${y}px) scale(${1 + 0.03 * push}) translate(${-x}px,${-y}px) ` +
        i.style.transform;
    }
};
// every picture decoded and drawn before a frame is taken: a picture new to the frame was captured as bare ground
// for a frame or two at each page change (reviewer, 19 Dec 2026)
window.ready = () =>
  Promise.all(
    [...document.images].map((i) =>
      (i.complete
        ? Promise.resolve()
        : new Promise((q) => i.addEventListener('load', q, { once: true }))
      ).then(() => i.decode().catch(() => 0)),
    ),
  )
    .then(() => document.fonts.ready)
    .then(() => new Promise((q) => requestAnimationFrame(() => requestAnimationFrame(() => q(1)))));
// The part of an element's box `g` (on the page; `w` x `h` its own CSS size) that a clip-path leaves on show, as
// [left, top, right, bottom]: inset() in px or % of its own box, a polygon() by the bounds of its points; any other
// shape (a circle, a url()) is taken as the whole box, never less. A transform on the element only scales it here.
const clipPathBox = (cp, g, w, h) => {
  const all = [g.left, g.top, g.right, g.bottom];
  if (!cp || cp === 'none') return all;
  const sx = w ? g.width / w : 1,
    sy = h ? g.height / h : 1,
    len = (v, of) => (v.endsWith('%') ? (parseFloat(v) / 100) * of : parseFloat(v) || 0),
    m = cp.match(/^\s*(inset|polygon)\((.*)\)\s*$/);
  if (!m) return all;
  if (m[1] === 'inset') {
    const v = m[2]
        .split(/\s+round\s+/)[0]
        .trim()
        .split(/\s+/),
      [t, r = t, b = t, l = r] = v;
    return [
      g.left + len(l, w) * sx,
      g.top + len(t, h) * sy,
      g.right - len(r, w) * sx,
      g.bottom - len(b, h) * sy,
    ];
  }
  const pts = m[2]
    .replace(/^\s*(nonzero|evenodd)\s*,/, '')
    .split(',')
    .map((q) => q.trim().split(/\s+/));
  const xs = pts.map(([x]) => g.left + len(x, w) * sx),
    ys = pts.map(([, y]) => g.top + len(y, h) * sy);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};
// what is left of a box [l, t, r, b] inside every clip [l, t, r, b] and the frame, as [l, t, r, b]; an empty box
// has its right at its left and its foot at its top
const clipTo = (box, clips, fw, fh) => {
  const [l, t, r, b] = [...clips, [0, 0, fw, fh]].reduce(
    (a, c) => [
      Math.max(a[0], c[0]),
      Math.max(a[1], c[1]),
      Math.min(a[2], c[2]),
      Math.min(a[3], c[3]),
    ],
    box,
  );
  return [l, t, Math.max(l, r), Math.max(t, b)];
};
// the clips a picture lies under: its own clip-path and those of the boxes round it, and every box round it that
// hides what overflows it (a grid cell, a type window, a film frame, a chat bubble), up to the canvas
const clipsOf = (e) => {
  const out = [];
  for (let p = e; p && p !== r; p = p.parentElement) {
    const cs = getComputedStyle(p),
      g = p.getBoundingClientRect();
    if (cs.clipPath && cs.clipPath !== 'none')
      out.push(clipPathBox(cs.clipPath, g, p.offsetWidth, p.offsetHeight));
    if (p !== e) {
      const ox = cs.overflowX !== 'visible',
        oy = cs.overflowY !== 'visible';
      if (ox || oy)
        out.push([
          ox ? g.left : -Infinity,
          oy ? g.top : -Infinity,
          ox ? g.right : Infinity,
          oy ? g.bottom : Infinity,
        ]);
    }
  }
  return out;
};
// what stands on the canvas now: words with the box of their letters, pictures with their enlargement
window.seen = () => {
  const words = [...r.querySelectorAll('.t')]
    .filter((e) => {
      for (let p = e; p && p !== r; p = p.parentElement)
        if (+getComputedStyle(p).opacity < 0.9) return false;
      return +e.dataset.a > 0.9;
    })
    .map((e, i) => {
      const q = e.querySelector('span').getBoundingClientRect(),
        g = e.getBoundingClientRect(),
        tag = e.dataset.role == 'label' || e.dataset.role == 'shop';
      e.dataset.n = i;
      return {
        n: [...r.querySelectorAll('.t')].indexOf(e),
        role: e.dataset.role,
        text: e.textContent,
        colour: getComputedStyle(e).color,
        size: parseFloat(getComputedStyle(e).fontSize),
        loose: e.hasAttribute('data-loose'),
        x: tag ? g.left : q.left,
        y: tag ? g.top : q.top,
        w: tag ? g.width : q.width,
        h: tag ? g.height : q.height,
      };
    })
    .filter((w) => w.x + w.w > 0 && w.x < F.w && w.y + w.h > 0 && w.y < F.h);
  const nailsOn = (e, g) => {
    const n = LIB[e.dataset.pic]?.nailBox;
    if (!Array.isArray(n) || !g.width) return null;
    const flip = e.style.transform.includes('scale(-'),
      sx = g.width / 1200,
      sy = g.height / (e.offsetHeight || g.height / sx),
      xs = [n[0], n[2]].map((v) => (flip ? g.right - v * sx : g.left + v * sx)),
      ys = [n[1], n[3]].map((v) => g.top + v * sy);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].map(Math.round);
  };
  const pics = [...r.querySelectorAll('img[data-k]')].map((e) => {
    const g = e.getBoundingClientRect();
    let seen = true;
    for (let p = e; p && p !== r; p = p.parentElement)
      if (+getComputedStyle(p).opacity < 0.5 || getComputedStyle(p).visibility === 'hidden')
        seen = false;
    // how much of the frame the picture covers where it can be seen, 0 when it is off the page: only what its
    // cell, window or frame leaves on show counts, not the whole picture behind them
    const [cl0, ct0, cr0, cb0] = clipTo([g.left, g.top, g.right, g.bottom], clipsOf(e), F.w, F.h),
      w = cr0 - cl0,
      h = cb0 - ct0;
    return {
      id: e.dataset.pic,
      k: g.width && (+e.dataset.k * 1200) / e.naturalWidth,
      share: seen ? (w * h) / (F.w * F.h) : 0,
      // where it stands and how big, push-in included, so a rule can see a crop change or a hold
      box: [g.left, g.top, g.width, g.height].map(Math.round),
      // where the library's nailBox (on the 1200-wide sheet, which is the picture's own CSS box) stands in the frame
      nails: nailsOn(e, g),
    };
  });
  return { words, pics, h: F.h };
};
// what the post's world could not place cleanly, once its frames are drawn (a world may keep none)
window.faults = () => W[POST.world]?.faults || [];
// where the post's world stood each cut-out in the frame last drawn (a world may keep none)
window.places = () => W[POST.world]?.places?.() || [];
window.only = (n, cls) => {
  r.querySelectorAll('.on').forEach((e) => e.classList.remove('on'));
  if (n !== null) r.querySelectorAll('.t')[n].classList.add('on');
  document.body.className = cls;
};
window.pixels = async (b64) => {
  const i = new Image();
  i.src = 'data:image/png;base64,' + b64;
  await i.decode();
  const c = document.createElement('canvas');
  c.width = i.width;
  c.height = i.height;
  const x = c.getContext('2d');
  x.drawImage(i, 0, 0);
  return x.getImageData(0, 0, c.width, c.height);
};
const lum = (d, i) => {
  const f = (v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(d[i]) + 0.7152 * f(d[i + 1]) + 0.0722 * f(d[i + 2]);
};
// w.near: other words in the same colour, whose letters may reach into this word's box and are not its ink
// share of a word's ink that stands out 3:1 from what lies around it, and whether all of it is on show
window.stands = async (full, bare, w) => {
  const a = await pixels(full),
    b = await pixels(bare),
    m = w.colour.match(/[\d.]+/g).map(Number),
    L = lum(m, 0);
  let n = 0,
    g = 0;
  for (let y = Math.max(0, w.y | 0); y < Math.min(a.height, w.y + w.h); y++)
    for (let x = Math.max(0, w.x | 0); x < Math.min(a.width, w.x + w.w); x++) {
      const i = 4 * (y * a.width + x);
      if (
        Math.abs(a.data[i] - m[0]) +
          Math.abs(a.data[i + 1] - m[1]) +
          Math.abs(a.data[i + 2] - m[2]) >
        60
      )
        continue;
      if (
        Math.abs(a.data[i] - b.data[i]) +
          Math.abs(a.data[i + 1] - b.data[i + 1]) +
          Math.abs(a.data[i + 2] - b.data[i + 2]) <
        12
      ) {
        if (!(w.near || []).some((o) => x >= o.x && x < o.x + o.w && y >= o.y && y < o.y + o.h))
          n++;
        continue;
      }
      n++;
      const q = lum(b.data, i);
      if ((Math.max(L, q) + 0.05) / (Math.min(L, q) + 0.05) >= 3) g++;
    }
  return n ? g / n : 0;
};
