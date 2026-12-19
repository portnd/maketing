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
// The engine places every cut-out itself: big enough to run off the foot, never past its own pixels, its photo's
// cut edges off the frame, its focus held still at the cut. It then moves or mirrors it, and moves the words
// between the caption spots, until the Thai line, the tag and the accent do not melt
// into cloth of their own colour (a white box on white takes the brand's `caption.alt`, the black tag on black its `tag.alt`). Set x, flip or spot in
// the post only to overrule it.
W.cut = (() => {
  // the house defaults; brand.json `look.scenes` sets the brand's own, key by key (Faculty Nails: ground #89ddfa)
  const LOOK = {
    ground: '#eeeeee',
    ink: '#000000',
    glow: 0.35, // a soft light in the middle of the ground, as on a studio wall
    headline: { weight: 600, upper: false, size: 320, width: 980, top: -20 },
    accent: { size: 150, x: 60, above: 30 },
    // the share of the ring round a box that may be cloth of the box's own colour (the brand rule allows 12%; the engine's boxes are estimates, so it keeps a margin)
    melt: 0.08,
    // how far in from the frame's edges every painted nail of a hand picture stands (founder, 19 Dec 2026: nails
    // ran off the frame)
    nailMargin: 16,
    // how far below its place a page's picture still is when it is half faded in (figure: 60 px at the start)
    rise: 30,
    // how far a person may be lowered, step by step, when dark hair or a glove would stand behind the headline
    drops: [0, 80, 160, 240, 320],
    // caption spots: [share of the room to the right, dy]; the first is the house place
    spots: [
      [0, 0],
      [1, 0],
      [0, -130],
      [1, -130],
      [0, -260],
      [1, -260],
      [0, -390],
      [1, -390],
    ],
    // where a person cut out stands: the top of the body this far under the headline's top, its middle at x,
    // its foot this far past the frame, its focus kept within this band of the frame's width
    person: { top: 230, x: 600, bleed: 80, focusBand: [0.3, 0.68] },
    // alt: the box on white or cream (unset: always bg)
    caption: { size: 46, bg: '#ffffff', ink: '#000000', alt: null },
    // alt: { bg, ink } of the tag on black cloth (unset: always black)
    tag: { bg: '#000000', ink: '#ffffff', alt: null },
    zoom: 1.6, // a close page
    closer: 1.3, // the cut inside a page
    cutAt: 0.62,
    accentAt: 0.04,
    // the largest a picture is drawn, as a share of its own pixels, leaving room for the stage's 3% push-in
    sharp: 0.97,
    emptyBand: 0.12, // the deepest band of bare ground a close may leave over its picture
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
  // the box the headline's letters take, for the engine to keep dark hair and gloves out from behind them
  const headBox = (t) => {
    const w = LOOK.headline.upper ? t.toUpperCase() : t,
      size = Math.min(LOOK.headline.size, fit(w, headFace(), LOOK.headline.width, -0.03)),
      half = (wide(w, headFace()) * size * 0.97) / 2,
      y = F.y0 + LOOK.headline.top;
    return [540 - half, y + size * 0.12, 540 + half, y + size * 0.95];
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
  // the words of a page moved together to one of the caption spots, [dx, dy] from the house place
  const at2 = (spot, html) =>
    spot && (spot[0] || spot[1])
      ? `<div style="inset:0;transform:translate(${spot[0]}px,${spot[1]}px)">${html}</div>`
      : html;
  // alt: { line, tag }, which of the two boxes take the brand's other colour here
  const line = (t, b, alt = {}) =>
    (t
      ? say(t, LOOK.caption.ink, {
          bg: (alt.line && LOOK.caption.alt) || LOOK.caption.bg,
          size: LOOK.caption.size,
          in: go(b, 0.15, 0.4),
        })
      : '') +
    shop(alt.tag ? LOOK.tag.alt.ink : LOOK.tag.ink, {
      style: `background:${alt.tag ? LOOK.tag.alt.bg : LOOK.tag.bg};padding:6px 24px 8px;margin-left:4px`,
    });
  // the largest scale on the 1200-wide sheet at which a cut-out still shows no more than its own pixels: a
  // 2400 px master may be drawn twice as large as a 1200 px one
  const widthOf = (id) =>
    keep.find((i) => i.src.endsWith(`/pictures/${id}-cut.png`))?.naturalWidth || 1200;
  const sharpOf = (id) => (LOOK.sharp * widthOf(id)) / 1200;
  // the box of what is not transparent in a cut-out, on its 1200-wide sheet, measured once from its pixels
  const bodies = {};
  const body = (id) => {
    if (bodies[id]) return bodies[id];
    const img = keep.find((i) => i.src.endsWith(`/pictures/${id}-cut.png`)),
      p = LIB[id],
      W2 = 600,
      H2 = Math.round((W2 * p.h) / 1200),
      cv = document.createElement('canvas');
    cv.width = W2;
    cv.height = H2;
    const g = cv.getContext('2d');
    // measured in the colours it is shown in: the stage draws it through its library `tone` (a CSS filter)
    g.filter = p.tone || 'none';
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
    // where the photograph's own edge cut the body: a side that reaches the sheet's edge
    const edges = {
      l: x0 * u <= 8 ? x0 * u : null,
      r: (x1 + 1) * u >= 1192 ? (x1 + 1) * u : null,
      b: (y1 + 1) * u >= p.h - 8 ? (y1 + 1) * u : null,
    };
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
      edges,
      left,
      // the area, in frame pixels, of the sheet's opaque pixels that `test` picks inside the frame rectangle r,
      // when the sheet point `at` stands at (ox, oy) at scale k (mirrored when flip)
      // the share of the frame rectangle r, less the holes (the boxes themselves), sampled every 4 px, that is
      // opaque and picked by `test`, when the sheet point `at` stands at (ox, oy) at scale k, mirrored when flip
      // clear: the ground counts too (where the sheet is transparent or ends), for a box of the ground's colour
      busy(r, ox, oy, k, at, flip, test, holes = [], clear = false) {
        const fx = flip ? -1 : 1,
          S = 4;
        let n = 0,
          all = 0;
        for (let Y = r[1]; Y < r[3]; Y += S)
          for (let X = r[0]; X < r[2]; X += S) {
            if (holes.some((h) => X >= h[0] && X < h[2] && Y >= h[1] && Y < h[3])) continue;
            all++;
            const x = Math.floor((at[0] + (fx * (X - ox)) / k) / u),
              y = Math.floor((at[1] + (Y - oy) / k) / u);
            if (x < 0 || y < 0 || x >= W2 || y >= H2) {
              if (clear) n++;
              continue;
            }
            const i = 4 * (y * W2 + x);
            if (d[i + 3] > 128 ? test(d[i], d[i + 1], d[i + 2]) : clear) n++;
          }
        return all ? n / all : 0;
      },
    });
  };
  // what a cut-out shows: a person stands in front of the headline; hands and work stand under it, never over it
  const subject = (id) => LIB[id].subject || (LIB[id].kind === 'work' ? 'hands' : 'person');
  const headBottom = () => F.y0 + LOOK.headline.top + LOOK.headline.size * 0.95;
  // cloth of a box's own colour: what a white box or the black tag would melt into
  const grey = (r, g, b) => Math.max(r, g, b) - Math.min(r, g, b) < 24;
  const white = (r, g, b) => grey(r, g, b) && 0.2126 * r + 0.7152 * g + 0.0722 * b > 160;
  const black = (r, g, b) => grey(r, g, b) && 0.2126 * r + 0.7152 * g + 0.0722 * b < 90;
  // a colour near the hex colour h; and whether two hex colours are near (a box of the ground's own colour melts
  // into the ground, founder's reviewer, 19 Dec 2026: the sky box on the hairbow page lost its left edge)
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(String(h).slice(i, i + 2), 16));
  const near = (h) => {
    const [R, G, B] = rgb(h);
    return (r, g, b) => Math.abs(r - R) + Math.abs(g - G) + Math.abs(b - B) < 60;
  };
  const alike = (a, b) => !!a && !!b && near(a)(...rgb(b));
  // whether the rectangle r crosses the face: a tenth of the frame round the focus of a person
  const crosses = (r, fx, fy) => {
    const s = 0.1 * F.h;
    return r[0] < fx + s && r[2] > fx - s && r[1] < fy + s && r[3] > fy - s;
  };
  // what the Thai line, the tag and the accent word must not stand on, as rules/caption-box-on-ground measures
  // it: the ring from 6 to 30 px round each box, the boxes themselves left out, may hold little of the box's own
  // colour; the accent's black letters need nothing darker than mid grey under them
  const zones = (c, [dx, dy] = [0, 0]) => {
    const f = `600 1px ${SMALL()}`,
      cs = LOOK.caption.size,
      grow = (b, m) => [b[0] - m, b[1] - m, b[2] + m, b[3] + m],
      tag = [60, F.label + 94, 60 + wide(BRAND.shopLabel, f) * 40 + 48, F.label + 148],
      said = c.line && [56, F.label - 4, 56 + wide(c.line, f) * cs + 48, F.label - 4 + cs * 1.5],
      holes = [tag, said].filter(Boolean).map((b) => grow(b, 6)),
      out = [
        {
          name: 'tag',
          r: grow(tag, 30),
          melt: black,
          clear: alike(LOOK.tag.bg, LOOK.ground),
          alt: !!LOOK.tag.alt,
          altMelt: white,
          altClear: alike(LOOK.tag.alt?.bg, LOOK.ground),
        },
      ];
    if (said)
      out.push({
        name: 'line',
        r: grow(said, 30),
        melt: white,
        clear: alike(LOOK.caption.bg, LOOK.ground),
        alt: !!LOOK.caption.alt,
        altMelt: LOOK.caption.alt && near(LOOK.caption.alt),
        altClear: alike(LOOK.caption.alt, LOOK.ground),
      });
    if (c.accent) {
      const s = LOOK.accent.size,
        y = F.label - LOOK.accent.above - s * 1.25;
      out.push({
        r: [LOOK.accent.x, y, LOOK.accent.x + wide(c.accent, accentFace()) * s, y + s * 1.25],
        // black ink needs 3:1 against what lies under it (stage.js stands()); the box round the word is mostly
        // not ink, so a little dark in it is already a lot of dark under the letters
        melt: (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b < 100,
        limit: 0.02,
        none: true,
      });
    }
    const move = (b) => [b[0] + dx, b[1] + dy, b[2] + dx, b[3] + dy];
    return out.map((z) => ({ ...z, r: move(z.r), holes: z.none ? [] : holes.map(move) }));
  };
  // the caption spots, in the order they are tried: the house place (lower left), lower right, and both a
  // little higher, as `guide/START.md` allows: when the brand's photo meets the caption, move the caption
  const spots = (c) => {
    const f = `600 1px ${SMALL()}`,
      right = Math.max(
        c.line ? 56 + wide(c.line, f) * LOOK.caption.size + 48 : 0,
        56 + wide(BRAND.shopLabel, f) * 40 + 52,
        c.accent ? LOOK.accent.x + wide(c.accent, accentFace()) * LOOK.accent.size : 0,
      ),
      dx = F.w - 56 - right;
    return LOOK.spots.map(([sx, sy]) => [sx * dx, sy]);
  };
  // where a cut-out stands on a page: k its scale, `at` the point of its sheet put at (x, top), mirrored when
  // flip. Unless the post sets x, the engine finds the place, the focus kept in the middle band of the frame,
  // where the Thai line, the tag and the accent do not melt into cloth of their own colour, before and after the cut
  // the library's nailBox: the box round every painted nail of a hand picture, on its 1200-wide sheet
  const nailBox = (id) => (Array.isArray(LIB[id].nailBox) ? LIB[id].nailBox : null);
  // whether every nail stands inside the frame, a margin in from its edges, with the picture's point aa at (ox, oy)
  const nailsIn = (id, ox, oy, kk, aa, flip) => {
    const n = nailBox(id);
    if (!n) return true;
    const fx = flip ? -1 : 1,
      xs = [n[0], n[2]].map((sx) => ox + (sx - aa[0]) * kk * fx),
      ys = [n[1], n[3]].map((sy) => oy + (sy - aa[1]) * kk),
      m = LOOK.nailMargin;
    return (
      Math.min(...xs) >= m &&
      Math.max(...xs) <= F.w - m &&
      Math.min(...ys) >= m &&
      Math.max(...ys) <= F.h - m
    );
  };
  // the largest zoom up to `want` at which the nails stay in the frame round the focus f held at (fx0, fy0)
  const nailZoom = (id, fx0, fy0, kk, f, flip, want) => {
    let z = want;
    while (z > 1 && !nailsIn(id, fx0, fy0, kk * z, f, flip)) z -= 0.01;
    return Math.max(1, z);
  };
  const placed = (c) => {
    // one place per picture, scene and size of frame (a feed picture and a story differ)
    const key = `${F.h}|${c.pic}|${JSON.stringify(c)}`;
    if (placing[key]) return placing[key];
    const o = body(c.pic),
      person = subject(c.pic) === 'person',
      sheetH = LIB[c.pic].h,
      cutL = o.edges.l !== null,
      cutR = o.edges.r !== null,
      cutB = o.edges.b !== null,
      [eL, eR, eB] = [o.edges.l ?? 0, o.edges.r ?? 1200, o.edges.b ?? sheetH],
      // a body cut by both side edges of its photograph is drawn at least as wide as the frame, so neither
      // straight edge shows
      span = cutL && cutR ? (F.w + 8) / (eR - eL) : 0,
      high = person ? F.y0 + LOOK.headline.top + LOOK.person.top : headBottom() + 40,
      fill = (F.h + LOOK.person.bleed - high) / o.h,
      // nailPx is one nail's width in the file's own pixels; on the sheet it is nailPx * 1200 / the file's width
      nail = !person && LIB[c.pic].nailPx ? (75 * widthOf(c.pic)) / (1200 * LIB[c.pic].nailPx) : 0,
      nb = nailBox(c.pic),
      // no larger than keeps every nail in the frame (push-in included): the nails' width within its width, and,
      // with the body's top under the headline, the lowest nail above its foot
      nailFit = nb
        ? Math.min(
            (F.w - 2 * LOOK.nailMargin) / ((nb[2] - nb[0]) * 1.03),
            nb[3] > o.y
              ? (F.h - LOOK.nailMargin - LOOK.rise - high) / ((nb[3] - o.y) * 1.03)
              : Infinity,
          ) /
          // room for the cut closer, when the page has one
          (c.cut === 0 || c.scene !== 'page' ? 1 : LOOK.step * 1.04)
        : Infinity,
      k = Math.min(Math.max(fill, nail, span) * (c.k ?? 1), sharpOf(c.pic), nailFit),
      top = Math.max(high, F.h + LOOK.person.bleed - o.h * k),
      at = [o.x + o.w / 2, o.y],
      f = focus(c),
      z = Math.min(c.zoom || LOOK.closer, sharpOf(c.pic) / k),
      base = c.x ?? LOOK.person.x;
    // how badly the words sit at a place: each box over its limit costs 10 (plus its share, so the least bad
    // place wins when none is clean), a box within it only its share, a box across the face 1e6
    const edgeShows = (ox, oy, kk, aa, flip) => {
      const fx = flip ? -1 : 1,
        X = (sx) => ox + (sx - aa[0]) * kk * fx,
        [l, r] = flip ? [X(eR), X(eL)] : [X(eL), X(eR)],
        [hasL, hasR] = flip ? [cutR, cutL] : [cutL, cutR];
      return (hasL && l > 0) || (hasR && r < F.w) || (cutB && oy + (eB - aa[1]) * kk < F.h);
    };
    // a body cut by the edge of its photograph shows that straight edge; the edge must lie off the frame
    const cover = (x, flip, spot, top) =>
      (edgeShows(x, top, k, at, flip) ? 1e9 : 0) +
      // every nail inside the frame, as drawn and at the end of the 3% push-in
      (nailsIn(c.pic, x, top, k, at, flip) &&
      nailsIn(c.pic, x, top + LOOK.rise, k, at, flip) &&
      nailsIn(
        c.pic,
        F.w / 2 + (x - F.w / 2) * 1.03,
        F.h / 2 + (top - F.h / 2) * 1.03,
        k * 1.03,
        at,
        flip,
      )
        ? 0
        : 1e9) +
      // a person stands in front of the headline: black letters need light behind them where hair or a glove
      // meets them (stage.js stands()); the headline leaves at the cut, so only the page before it counts
      (person && c.head
        ? (() => {
            const m = o.busy(
              headBox(c.head),
              x,
              top,
              k,
              at,
              flip,
              (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b < 100,
            );
            return m > 0.02 ? 10 + m : m;
          })()
        : 0) +
      zones(c, spot).reduce(
        (a, { name, r, holes, melt, clear, alt, altMelt, altClear, limit = LOOK.melt }) => {
          // a box that would melt into cloth of its colour takes the brand's other colour instead (the guide:
          // sky blue on cream, white on sky blue; the founder: a white tag on black cloth), and then counts
          // only what that colour would melt into
          const still = (ox, oy, kk, aa, fx, fy, st) => {
            const cost = (m) => (m > limit ? 10 + m : m);
            let m = o.busy(r, ox, oy, kk, aa, flip, melt, holes, clear);
            if (alt && m > limit) {
              swapped[st][name] = true;
              m = altMelt ? o.busy(r, ox, oy, kk, aa, flip, altMelt, holes, altClear) : 0;
            }
            return cost(m) + (person && crosses(r, fx, fy) ? 1e6 : 0);
          };
          // as drawn, and at the end of the stage's 3% push-in round the middle of the frame
          const P = 1.03,
            [cx, cy] = [F.w / 2, F.h / 2],
            one = (ox, oy, kk, aa, fx, fy, st) =>
              Math.max(
                still(ox, oy, kk, aa, fx, fy, st),
                still(cx + (ox - cx) * P, cy + (oy - cy) * P, kk * P, aa, fx, fy, st),
              );
          const px = x + (f[0] - at[0]) * k * (flip ? -1 : 1),
            py = top + (f[1] - at[1]) * k,
            n = one(x, top, k, at, px, py, 0),
            // after the cut the focus stays where it stood and the picture grows round it, no closer than the
            // nails allow (with the push-in on top)
            zc = nailZoom(c.pic, px, py, k * 1.03, f, flip, z);
          cutZoom = zc;
          // a page that could cut closer but loses its cut to the nails holds one frame too long
          const lost = c.cut !== 0 && z >= LOOK.step && zc < LOOK.step ? 1e5 : 0;
          return (
            a +
            lost +
            (c.cut === 0 || zc < LOOK.step ? n : Math.max(n, one(px, py, k * zc, f, px, py, 1)))
          );
        },
        0,
      );
    // the places tried: the focus anywhere in the middle band of the frame, the picture as it is and mirrored
    // (unless the post says), nearest the house place first; the first that clears wins, else the least covered
    let best = { n: Infinity, x: base, flip: !!c.flip, spot: [0, 0], alt: [{}, {}] };
    if (c.x === undefined) {
      const [lo, hi] = LOOK.person.focusBand.map((v) => v * F.w),
        tries = [];
      // a person may be mirrored to clear the words; a hand never (CRAFT: hands stand as their owner sees them)
      for (const flip of c.flip === undefined ? (person ? [false, true] : [false]) : [!!c.flip]) {
        const d = (f[0] - at[0]) * k * (flip ? -1 : 1);
        for (let t = lo - d; t <= hi - d; t += 16) tries.push({ x: t, flip });
        // where a cut edge of the photograph just leaves the frame, even past the middle band: an edge that
        // shows is a fault, a focus off the middle only a preference
        const [hasL, hasR] = flip ? [cutR, cutL] : [cutL, cutR],
          fx = flip ? -1 : 1;
        if (hasL) tries.push({ x: -((flip ? eR : eL) - at[0]) * k * fx - 2, flip });
        if (hasR) tries.push({ x: F.w - ((flip ? eL : eR) - at[0]) * k * fx + 2, flip });
        // where the nails stand in the middle of the frame, or just inside either side of it, even past the band
        const n = nailBox(c.pic);
        if (n) {
          const [a0, a1] = [n[0], n[2]].map((sx) => (sx - at[0]) * k * fx),
            [l, r] = [Math.min(a0, a1), Math.max(a0, a1)],
            m = LOOK.nailMargin;
          tries.push(
            { x: F.w / 2 - (l + r) / 2, flip },
            { x: m + 8 - l, flip },
            { x: F.w - m - 8 - r, flip },
          );
        }
      }
      tries.sort(
        (a, b) => Math.abs(a.x - base) + a.flip * 200 - (Math.abs(b.x - base) + b.flip * 200),
      );
      // a person is lowered only when no place at its own height is clean
      search: for (const dy of person ? LOOK.drops : [0])
        for (const spot of c.spot ? [spots(c)[c.spot]] : spots(c))
          for (const t of tries) {
            swapped = [{}, {}];
            cutZoom = z;
            const n = cover(t.x, t.flip, spot, top + dy);
            if (n < best.n) best = { n, ...t, spot, alt: swapped, top: top + dy, z: cutZoom };
            if (n < 10) break search;
          }
    }
    const { x, flip, spot, alt } = best;
    // a place that still shows a cut edge or puts a nail off the frame is a fault the film reports, not a choice
    const at0 = best.top ?? top,
      where = `${c.pic} (${F.h > F.w * 1.5 ? 'story' : 'feed'})`;
    // (a close draws its picture its own way and is judged there)
    if (c.scene === 'page' && edgeShows(x, at0, k, at, flip))
      fault(`${where}: a straight edge of its photograph shows at every place tried`);
    if (c.scene === 'page' && !nailsIn(c.pic, x, at0, k, at, flip))
      fault(`${where}: a nail runs off the frame at every place tried`);
    return (placing[key] = { k, top: best.top ?? top, at, x, flip, spot, alt, z: best.z ?? z });
  };
  const placing = {};
  const faults = [],
    fault = (m) => faults.includes(m) || faults.push(m);
  // the zoom the cut may take at the place being tried
  let cutZoom = 1;
  // whether the box takes the brand's other colour before and after the cut
  let swapped = [{}, {}];
  // the focus of a cut-out, kept in the middle band of the frame and held still at the cut: c.at, else the
  // library's `nails` (the middle of the painted nails on the 1200-wide sheet) for hands, else the upper third of
  // a person or the middle of hands
  const focus = (c) => {
    const o = body(c.pic),
      person = subject(c.pic) === 'person';
    return (
      c.at ||
      (!person && LIB[c.pic].nails) ||
      (!person &&
        nailBox(c.pic) && [
          (nailBox(c.pic)[0] + nailBox(c.pic)[2]) / 2,
          (nailBox(c.pic)[1] + nailBox(c.pic)[3]) / 2,
        ]) || [o.x + o.w / 2, o.y + o.h * (person ? 0.28 : 0.5)]
    );
  };
  // the cut-out on a page; from `cut` on, the same picture closer, its focus held where it stood
  const figure = (c, b, cut) => {
    const q = placed(c),
      f = focus(c),
      z = cut ? closer(c) : 1,
      px = q.x + (f[0] - q.at[0]) * q.k * (q.flip ? -1 : 1),
      py = q.top + (f[1] - q.at[1]) * q.k,
      // the first page rises in; every later one cuts in whole on its beat, as A2 does: a fade from nothing left
      // a frame of bare ground at each page change (founder's reviewer, 19 Dec 2026)
      x = c.before ? 1 : go(b, 0, 0.6);
    return `<div style="inset:0;opacity:${x};transform:translateY(${(1 - x) * 60}px)">${pic(c.pic, px, py, Math.min(q.k * z, sharpOf(c.pic)), { at: f, flip: q.flip })}</div>`;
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
      can = p.cut ? Math.min(want, sharpOf(c.pic) / placed(c).k, placed(c).z) : want;
    return can >= LOOK.step ? can : 1;
  };
  // where the top of the body stands in the frame after the cut closer
  const topAfter = (c) => {
    const q = placed(c),
      f = focus(c),
      o = body(c.pic),
      py = q.top + (f[1] - q.at[1]) * q.k,
      kk = Math.min(q.k * closer(c), sharpOf(c.pic));
    return py + (o.y - f[1]) * kk;
  };
  // a page: the headline, the picture, the accent word and the Thai line. Part way through (c.cut of its beats)
  // the picture cuts closer, so the frame changes while the page is read. A person stands in front of the
  // headline; at the cut the headline and the accent leave, as in A2, and the Thai line stays. Hands and photos
  // stand under the headline, which stays
  const page = (c, b) => {
    const cut = c.cut !== 0 && closer(c) > 1 && b >= c.beats * (c.cut ?? LOOK.cutAt),
      p = LIB[c.pic],
      person = p.cut && subject(c.pic) === 'person',
      // the headline leaves at the cut only when the person, come closer, fills the frame up to it; a cut that
      // only grows a little would otherwise leave the top bare sky (founder's reviewers, 19 Dec 2026)
      words = !(person && cut && topAfter(c) <= headBottom());
    return (
      ground() +
      (p.cut
        ? person
          ? (words ? head(c.head, b) : '') + figure(c, b, cut)
          : figure(c, b, cut) + head(c.head, b)
        : windowed(c, cut) + head(c.head, b)) +
      at2(
        p.cut ? placed(c).spot : null,
        (c.accent && words ? accent(c.accent, b, c.beats * LOOK.accentAt) : '') +
          line(c.line, b, p.cut ? placed(c).alt[cut ? 1 : 0] : {}),
      )
    );
  };
  // a close that fills the frame as the photograph it is, round its nails, no closer than its own pixels and every
  // nail inside the frame. For a picture that kept its own background (library `close: "photo"`: real-flowers'
  // torn edge showed the ground through its notches), a cut-out whose body check failed (it may have lost a finger
  // the photograph still has: real-holiday's thumb), and the shop's work when its cut-out would leave an empty band
  // of ground (founder's reviewers, 19 Dec 2026)
  const photoClose = (c, p, z, said) => {
    const nb = p.cut && nailBox(c.pic),
      f = c.at || (nb ? [(nb[0] + nb[2]) / 2, (nb[1] + nb[3]) / 2] : [600, p.h / 2]),
      fill = Math.max(F.w / 1200, F.h / p.h),
      most = Math.min(
        sharpOf(c.pic) / fill,
        nb ? (F.w - 2 * LOOK.nailMargin) / ((nb[2] - nb[0]) * fill * 1.03) : Infinity,
      );
    return (
      photo(c.pic, 0, 0, F.w, F.h, { cx: f[0], cy: f[1], k: Math.max(1, Math.min(z, most)) }) +
      line(said, 1)
    );
  };
  // a page of no words: the same picture closer still, the Thai line of the page before kept on
  const close = (c) => {
    const p = LIB[c.pic],
      z = c.zoom || LOOK.zoom,
      said = c.line ?? c.before?.line ?? '';
    // a cut-out that kept its own background (library `close: "photo"`, as real-flowers keeps its flower bed) shows
    // a torn edge with the ground through its notches when it is cut out in a close: it fills the frame as the
    // photograph it is instead, round its nails, no closer than its own pixels and every nail inside the frame
    // (founder's reviewer, 19 Dec 2026)
    if (!p.cut || p.close === 'photo' || p.finish?.body === 'FAIL')
      return photoClose(c, p, z, said);
    // the picture comes closer round its focus, no closer than keeps every nail in the frame (push-in on top),
    // moved sideways just enough that a cut edge of its photograph lies off the frame
    const q = placed(c),
      f = focus(c),
      o = body(c.pic),
      sheetH = LIB[c.pic].h,
      fx = q.flip ? -1 : 1,
      [hasL, hasR] = q.flip
        ? [o.edges.r !== null, o.edges.l !== null]
        : [o.edges.l !== null, o.edges.r !== null],
      [eL, eR, eB] = [o.edges.l ?? 0, o.edges.r ?? 1200, o.edges.b ?? sheetH],
      cutB = o.edges.b !== null,
      where = `${c.pic} (${F.h > F.w * 1.5 ? 'story' : 'feed'}, close)`;
    const at = (zz) => {
      const kk = Math.min(q.k * zz, sharpOf(c.pic)),
        X = (sx, x) => x + (sx - f[0]) * kk * fx;
      let x = 540;
      // the focus at the house height, lower if the photograph's cut foot would otherwise show
      const y = Math.max(F.h * 0.42, cutB ? F.h + 2 - (eB - f[1]) * kk : 0);
      const lr = () => [Math.min(X(eL, x), X(eR, x)), Math.max(X(eL, x), X(eR, x))];
      if (hasR && lr()[1] < F.w) x += F.w - lr()[1] + 2;
      if (hasL && lr()[0] > 0) x -= lr()[0] + 2;
      const [l, r] = lr(),
        edge = (hasL && l > 0) || (hasR && r < F.w);
      return { kk, x, y, edge, nails: nailsIn(c.pic, x, y, kk * 1.03, f, q.flip) };
    };
    let best = null;
    for (let zz = Math.max(z, 1); zz >= 1 && !best; zz -= 0.01) {
      const t = at(zz);
      if (!t.edge && t.nails) best = t;
    }
    if (!best) {
      best = at(1);
      if (best.edge) fault(`${where}: a straight edge of its photograph shows`);
      if (!best.nails) fault(`${where}: a nail runs off the frame`);
    }
    // a close fills its frame as A2's do: no band of bare ground over the picture deeper than LOOK.emptyBand of
    // the frame. The shop's work then fills it as its photograph; anything else is a fault to choose against
    const bare = best.y + (o.y - f[1]) * best.kk;
    if (bare > LOOK.emptyBand * F.h) {
      if (p.kind === 'work') return photoClose(c, p, z, said);
      fault(
        `${where}: the close leaves ${Math.round((bare / F.h) * 100)}% of the frame bare ground above the picture`,
      );
    }
    // the tag turns the brand's other colour where it would melt into cloth of its own (founder, 19 Dec 2026)
    const tz = zones({ line: said }).find((zn) => zn.name === 'tag'),
      tagAlt =
        tz.alt && o.busy(tz.r, best.x, best.y, best.kk, f, q.flip, tz.melt, tz.holes) > LOOK.melt;
    return (
      ground() +
      pic(c.pic, best.x, best.y, best.kk, { at: f, flip: q.flip }) +
      line(said, 1, { tag: tagAlt })
    );
  };
  const scene = (b) => spans.find((s) => b < s.to) || spans[spans.length - 1];
  return {
    faults,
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
