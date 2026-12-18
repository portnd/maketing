// The house world: a film cut from the brand's own scenes, never drawn anew. The post's `cut` lists the scenes
// in order; the brand's look (brand.json `look`) sets every colour, face, size and place. A worker chooses the
// scenes, the pictures and the words; the look does the rest, the same way on every piece.
//
// The grammar is the one the founder locked for Faculty Nails (A2, 18 Dec 2026): a page with a big headline the
// person stands in front of, an accent word and the Thai line; then a cut closer on the same picture; then the
// next page; the closing sign last. The frame changes every one to three seconds without anything being drawn.
//
// post.cut: [{ scene, beats, ... }]
//   page:  { pic, head, accent?, line?, at?, k?, x?, flip? }  a cut-out person in front of the headline; a photo
//          with its own background stands in a window under the headline instead
//   close: { pic, at?, zoom? }                                the same picture closer, on its focus point
//   sign:  {}                                                 the brand's closing sign
// `at` is the focus point on the picture's 1200-wide sheet (its anchor for a page, its centre for a close).
W.cut = (() => {
  // the house defaults; brand.json `look.scenes` sets the brand's own, key by key (Faculty Nails: ground #89ddfa)
  const LOOK = {
    ground: '#eeeeee',
    ink: '#000000',
    glow: 0.35, // a soft light in the middle of the ground, as on a studio wall
    headline: { weight: 600, upper: false, size: 320, width: 980, top: -20 },
    accent: { size: 150, x: 60, above: 30 },
    // where a person cut out stands: the top of the body this far under the headline's top, its middle at x
    person: { top: 230, x: 600, bleed: 80, slide: 0.4, focusMax: 0.64 },
    caption: { size: 46, bg: '#ffffff', ink: '#000000' },
    tag: { bg: '#000000', ink: '#ffffff' },
    zoom: 1.6, // a close page
    closer: 1.3, // the cut inside a page
    cutAt: 0.5,
    accentAt: 0.12,
    // the largest a picture is drawn on its 1200-wide sheet, leaving room for the stage's 3% push-in
    sharp: 0.97,
    step: 1.12, // the least a cut closer must grow to be seen as a cut
  };
  for (const [k, v] of Object.entries(BRAND.look?.scenes || {}))
    LOOK[k] = v && typeof v === 'object' && !Array.isArray(v) ? { ...LOOK[k], ...v } : v;
  const CUT = POST.cut || [];
  const accentFace = () => `400 1px '${BRAND.fonts?.accent || 'Rock Salt'}'`;
  const headFace = () => `${LOOK.headline.weight} 1px '${FACE().headline}'`;
  let at = 0;
  const spans = CUT.map((c, i) => {
    const s = { ...c, from: at, to: at + c.beats, before: CUT[i - 1] };
    at += c.beats;
    return s;
  });
  const ground = () =>
    fill(LOOK.ground) +
    (LOOK.glow
      ? `<div style="inset:0;background:radial-gradient(ellipse 70% 45% at 50% 45%,rgba(255,255,255,${LOOK.glow}),rgba(255,255,255,0) 70%)"></div>`
      : '');
  const head = (t, b) => {
    const w = LOOK.headline.upper ? t.toUpperCase() : t,
      size = Math.min(LOOK.headline.size, fit(w, headFace(), LOOK.headline.width, -0.03)),
      x = go(b, 0, 0.4);
    return text(w, 540, F.y0 + LOOK.headline.top, size, headFace(), LOOK.ink, {
      align: 'c',
      ls: -0.03,
      role: 'headline',
      a: x,
      style: `transform:translateY(${(1 - x) * 30}px)`,
    });
  };
  const accent = (t, b, start) => {
    const x = go(b, start, 0.35),
      s = LOOK.accent.size;
    return text(
      t,
      LOOK.accent.x,
      F.label - LOOK.accent.above - s * 1.25,
      s,
      accentFace(),
      LOOK.ink,
      {
        role: 'headline',
        a: x,
        style: `transform:translateY(${(1 - x) * 24}px)`,
      },
    );
  };
  const line = (t, b) =>
    (t
      ? say(t, LOOK.caption.ink, {
          bg: LOOK.caption.bg,
          size: LOOK.caption.size,
          in: go(b, 0.15, 0.4),
        })
      : '') +
    shop(LOOK.tag.ink, { style: `background:${LOOK.tag.bg};padding:6px 24px 8px;margin-left:4px` });
  // the box of what is not transparent in a cut-out, on its 1200-wide sheet, measured once from its pixels
  const bodies = {};
  const body = (id) => {
    if (bodies[id]) return bodies[id];
    const img = keep.find((i) => i.src.endsWith(`/pictures/${id}-cut.png`)),
      p = LIB[id],
      W2 = 300,
      H2 = Math.round((W2 * p.h) / 1200),
      cv = document.createElement('canvas');
    cv.width = W2;
    cv.height = H2;
    const g = cv.getContext('2d');
    g.drawImage(img, 0, 0, W2, H2);
    const d = g.getImageData(0, 0, W2, H2).data;
    let [x0, y0, x1, y1] = [W2, H2, 0, 0];
    for (let y = 0; y < H2; y++)
      for (let x = 0; x < W2; x++)
        if (d[4 * (y * W2 + x) + 3] > 128) {
          x0 = Math.min(x0, x);
          x1 = Math.max(x1, x);
          y0 = Math.min(y0, y);
          y1 = Math.max(y1, y);
        }
    const u = 1200 / W2;
    // the leftmost opaque point of the rows between sy0 and sy1 of the sheet, or Infinity when they are empty
    const left = (sy0, sy1) => {
      let m = Infinity;
      for (let y = Math.max(0, Math.floor(sy0 / u)); y < Math.min(H2, Math.ceil(sy1 / u)); y++)
        for (let x = 0; x < W2 && x < m / u; x++)
          if (d[4 * (y * W2 + x) + 3] > 128) {
            m = Math.min(m, x * u);
            break;
          }
      return m;
    };
    return (bodies[id] = {
      x: x0 * u,
      y: y0 * u,
      w: (x1 - x0 + 1) * u,
      h: (y1 - y0 + 1) * u,
      left,
    });
  };
  // what a cut-out shows: a person stands in front of the headline; hands and work stand under it, never over it
  const subject = (id) => LIB[id].subject || (LIB[id].kind === 'work' ? 'hands' : 'person');
  const headBottom = () => F.y0 + LOOK.headline.top + LOOK.headline.size * 0.95;
  // how far right the Thai line and the shop's tag reach
  const captionRight = (t) => {
    const f = `600 1px ${SMALL()}`;
    return (
      56 + Math.max(t ? wide(t, f) * LOOK.caption.size + 48 : 0, wide(BRAND.shopLabel, f) * 40 + 52)
    );
  };
  // where a cut-out stands on a page: k its scale, `at` the point of its sheet put at (x, top). It moves right,
  // up to `slide` of its width, until the Thai line and the tag stand on the ground and not on skin or cloth
  const placed = (c) => {
    const o = body(c.pic),
      person = subject(c.pic) === 'person',
      high = person ? F.y0 + LOOK.headline.top + LOOK.person.top : headBottom() + 40,
      fill = (F.h + LOOK.person.bleed - high) / o.h,
      nail = !person && LIB[c.pic].nailPx ? 75 / LIB[c.pic].nailPx : 0,
      k = Math.min(Math.max(fill, nail) * (c.k ?? 1), LOOK.sharp),
      top = Math.max(high, F.h + LOOK.person.bleed - o.h * k),
      at = [o.x + o.w / 2, o.y];
    let x = c.x ?? LOOK.person.x;
    if (c.x === undefined) {
      const band = [F.label - 20, F.label + 160].map((Y) => at[1] + (Y - top) / k),
        l = o.left(band[0], band[1]),
        need = captionRight(c.line) + 28 - (l - at[0]) * k;
      // never so far that the face or the nails leave the middle of the frame
      const f = focus(c),
        far = LOOK.person.focusMax * F.w - (f[0] - at[0]) * k;
      if (l < Infinity && need > x)
        x = Math.max(x, Math.min(need, x + LOOK.person.slide * o.w * k, far));
    }
    return { k, top, at, x };
  };
  // the focus of a cut-out: the upper third of a person, the middle of hands, or c.at
  const focus = (c) => {
    const o = body(c.pic);
    return c.at || [o.x + o.w / 2, o.y + o.h * (subject(c.pic) === 'person' ? 0.28 : 0.5)];
  };
  // the cut-out on a page; from `cut` on, the same picture closer, its focus held where it stood
  const figure = (c, b, cut) => {
    const q = placed(c),
      f = focus(c),
      z = cut ? closer(c) : 1,
      px = q.x + (f[0] - q.at[0]) * q.k,
      py = q.top + (f[1] - q.at[1]) * q.k,
      x = go(b, 0, 0.6);
    return `<div style="inset:0;opacity:${x};transform:translateY(${(1 - x) * 60}px)">${pic(c.pic, px, py, Math.min(q.k * z, LOOK.sharp), { at: f, flip: c.flip })}</div>`;
  };
  // a photograph with its own background: a window under the headline
  const windowed = (c, cut) => {
    const top = headBottom() + 40,
      bottom = F.label - 30;
    return photo(c.pic, 60, top, 960, bottom - top, {
      cx: c.at?.[0],
      cy: c.at?.[1],
      k: cut ? c.zoom || LOOK.closer : 1,
    });
  };
  // how much closer the picture can come at the cut and stay sharp; below LOOK.step the cut is left out and the
  // page must be short (pages under 3.5 s, as A2's are), or the picture needs a bigger master
  const closer = (c) => {
    const p = LIB[c.pic],
      want = c.zoom || LOOK.closer,
      can = p.cut ? Math.min(want, LOOK.sharp / placed(c).k) : want;
    return can >= LOOK.step ? can : 1;
  };
  // a page: the headline, the picture, the accent word and the Thai line. Part way through (c.cut of its beats)
  // the picture cuts closer, so the frame changes while the page is read. A person stands in front of the
  // headline; at the cut the headline and the accent leave, as in A2, and the Thai line stays. Hands and photos
  // stand under the headline, which stays
  const page = (c, b) => {
    const cut = c.cut !== 0 && closer(c) > 1 && b >= c.beats * (c.cut ?? LOOK.cutAt),
      p = LIB[c.pic],
      person = p.cut && subject(c.pic) === 'person',
      words = !(person && cut);
    return (
      ground() +
      (p.cut
        ? person
          ? (words ? head(c.head, b) : '') + figure(c, b, cut)
          : figure(c, b, cut) + head(c.head, b)
        : windowed(c, cut) + head(c.head, b)) +
      (c.accent && words ? accent(c.accent, b, c.beats * LOOK.accentAt) : '') +
      line(c.line, b)
    );
  };
  // a page of no words: the same picture closer still, the Thai line of the page before kept on
  const close = (c) => {
    const p = LIB[c.pic],
      z = c.zoom || LOOK.zoom,
      said = c.line ?? c.before?.line ?? '';
    if (!p.cut) {
      const f = c.at || [600, p.h / 2];
      return photo(c.pic, 0, 0, F.w, F.h, { cx: f[0], cy: f[1], k: z }) + line(said, 1);
    }
    return (
      ground() +
      pic(c.pic, 540, F.h * 0.42, Math.min(placed(c).k * z, LOOK.sharp), {
        at: focus(c),
        flip: c.flip,
      }) +
      line(said, 1)
    );
  };
  const scene = (b) => spans.find((s) => b < s.to) || spans[spans.length - 1];
  return {
    google: [],
    faces: [[`400 100px '${BRAND.fonts?.accent || 'Rock Salt'}'`, 'Ag8']],
    pictures: [...new Set(CUT.filter((c) => c.pic).map((c) => c.pic))],
    scenes: spans.map((s) => [s.beats, s.from, s.to]),
    // a story of every page and close once its words are in, and the sign once it is whole
    keys: spans.flatMap((s) =>
      s.scene === 'page'
        ? [s.from + s.beats * 0.45, s.from + s.beats * 0.85]
        : [s.from + s.beats * (s.scene === 'sign' ? 0.85 : 0.6)],
    ),
    feed: spans.filter((s) => s.scene === 'page').map((s) => s.from + s.beats * 0.45),
    draw(b) {
      const s = scene(b),
        t = b - s.from;
      if (s.scene === 'page') return page(s, t);
      if (s.scene === 'close') return close(s);
      return sign(t, { bg: LOOK.ground, ink: LOOK.ink });
    },
  };
})();
