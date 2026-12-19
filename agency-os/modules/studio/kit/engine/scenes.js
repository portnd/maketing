// The house world: a film cut from the brand's own scenes, never drawn anew. The post's `cut` lists the scenes
// in order; the brand's look (brand.json `look`) sets every colour, face, size and place. A worker chooses the
// scenes, the pictures and the words; the look does the rest, the same way on every piece.
//
// The grammar is the one the founder locked for Faculty Nails (A2, 18 Dec 2026): a page with a big headline the
// person stands in front of, an accent word and the Thai line; then a cut closer on the same picture; then the
// next page; the closing sign last. The frame changes every one to three seconds without anything being drawn.
//
// post.cut: [{ scene, beats, ... }]
//   page:  { pic, head, accent?, line?, at?, k?, zoom?, cut?, spot?, x?, flip? }  a cut-out person in front of the
//          headline; a photo with its own background stands under the headline instead, edge to edge down to the
//          frame's foot
//   close: { pic, at?, zoom?, line? }                         the same picture closer, on its focus point
//   sign:  {}                                                 the brand's closing sign
// `at` is the focus point on the picture's 1200-wide sheet (its anchor for a page, its centre for a close); for a
// hand it must lie on the nails (`nailBox`), or the close is a fault. `zoom` how much closer the cut or the close
// comes (capped by the picture's sharpness); `cut: 0` a page that never cuts closer; `spot` an index into the
// caption spots (0 the house place, lower left).
// The engine places every cut-out itself: big enough to run off the foot, never past its own pixels, its photo's
// cut edges off the frame, its focus held still at the cut. It then moves the picture (a person may be mirrored, a
// hand never) and moves the words between the caption spots, until the Thai line, the tag and the accent melt
// into nothing of their own colour, judged on the whole ring round each box and on each side alone, and stand on
// no face (the library's `face` box). A white box on white takes the brand's `caption.alt`, the black tag on black
// its `tag.alt`. Where no place is clean the film reports a fault: choose another picture. `x`, `flip` and `spot`
// overrule the engine, and the place they give is judged the same way.
W.cut = (() => {
  // the house defaults; brand.json `look.scenes` sets the brand's own, key by key (Faculty Nails: ground #89ddfa)
  const LOOK = {
    ground: '#eeeeee',
    ink: '#000000',
    glow: 0.35, // a soft light in the middle of the ground, as on a studio wall
    headline: { weight: 600, upper: false, size: 320, width: 980, top: -20 },
    accent: { size: 150, x: 60, above: 30, every: true },
    // the widest bare ground a page may leave beside its picture, under the headline, as a share of the width
    emptySide: 0.3,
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
  // the measuring loops' arithmetic, held here: a global looked up per pixel is slow where the engine is run in a
  // sandbox (the engine's tests run it in node:vm, whose globals are looked up through the sandbox)
  const { floor, min, max, abs } = Math;
  // busy()'s scratch, kept between calls: the sheet column of each sample column, and the holes each falls in
  let xs = new Int32Array(512),
    hx = new Int32Array(512);
  const grow = () => {
    const a = new Int32Array(xs.length * 2),
      b = new Int32Array(xs.length * 2);
    a.set(xs);
    b.set(hx);
    xs = a;
    hx = b;
  };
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
    keep.find((i) => i.src.endsWith(`/pictures/${id}-cut.png`))?.naturalWidth ||
    keep.find((i) => i.src.endsWith(`/pictures/${id}.jpg`))?.naturalWidth ||
    1200;
  const sharpOf = (id) => (LOOK.sharp * widthOf(id)) / 1200;
  // the box of what is not transparent in a cut-out, on its 1200-wide sheet, measured once from its pixels
  const bodies = {};
  // shot: the photograph itself (pictures/<id>.jpg), opaque to its edges, for words laid over a photograph
  const body = (id, shot = false) => {
    const tag = shot ? `${id}.jpg` : id;
    if (bodies[tag]) return bodies[tag];
    const img = keep.find((i) => i.src.endsWith(`/pictures/${id}${shot ? '.jpg' : '-cut.png'}`)),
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
          x0 = min(x0, x);
          x1 = max(x1, x);
          y0 = min(y0, y);
          y1 = max(y1, y);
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
    // busy() for a list of holes too long for its bit mask: every sample tests every hole
    const busyEach = (r, ox, oy, k, at, fx, test, m, holes, clear) => {
      let n = 0,
        all = 0;
      for (let Y = r[1]; Y < r[3]; Y += 4)
        for (let X = r[0]; X < r[2]; X += 4) {
          if (holes.some((h) => X >= h[0] && X < h[2] && Y >= h[1] && Y < h[3])) continue;
          all++;
          const x = floor((at[0] + (fx * (X - ox)) / k) / u),
            y = floor((at[1] + (Y - oy) / k) / u);
          if (!(x >= 0 && y >= 0 && x < W2 && y < H2)) {
            if (clear) n++;
            continue;
          }
          const j = y * W2 + x;
          let v = m[j];
          if (v === 255) {
            const q = 4 * j;
            v = m[j] = d[q + 3] > 128 ? (test(d[q], d[q + 1], d[q + 2]) ? 1 : 0) : 2;
          }
          if (v === 1 || (clear && v === 2)) n++;
        }
      return all ? n / all : 0;
    };
    // what each test makes of each pixel of the sheet, measured the first time a sample asks: 1 opaque and picked,
    // 0 opaque and not picked, 2 transparent, 255 not yet measured. The placement search samples the same pixels
    // tens of thousands of times; a test must therefore be one function kept for good (`any`, `dark`, `near(h)`),
    // never a new closure per call
    const masks = new WeakMap();
    const maskOf = (test) => {
      let m = masks.get(test);
      if (!m) masks.set(test, (m = new Uint8Array(W2 * H2).fill(255)));
      return m;
    };
    return (bodies[tag] = {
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
      // (the same samples and arithmetic as a test of every sample in turn: the sheet column of each sample column
      // and the holes it falls in are found once per call, the sheet row once per row, the test once per pixel)
      busy(r, ox, oy, k, at, flip, test, holes = [], clear = false) {
        const fx = flip ? -1 : 1,
          S = 4,
          m = maskOf(test),
          nh = holes.length;
        // more holes than a bit mask holds: each sample tests each hole
        if (nh > 30) return busyEach(r, ox, oy, k, at, fx, test, m, holes, clear);
        let cols = 0;
        for (let X = r[0]; X < r[2]; X += S) {
          if (cols === xs.length) grow();
          const x = floor((at[0] + (fx * (X - ox)) / k) / u);
          // -1: off the sheet, or not a number
          xs[cols] = x >= 0 && x < W2 ? x : -1;
          let inX = 0;
          for (let h = 0; h < nh; h++) if (X >= holes[h][0] && X < holes[h][2]) inX |= 1 << h;
          hx[cols++] = inX;
        }
        let n = 0,
          all = 0;
        for (let Y = r[1]; Y < r[3]; Y += S) {
          const y = floor((at[1] + (Y - oy) / k) / u),
            row = y >= 0 && y < H2 ? y * W2 : -1;
          let hy = 0;
          for (let h = 0; h < nh; h++) if (Y >= holes[h][1] && Y < holes[h][3]) hy |= 1 << h;
          for (let i = 0; i < cols; i++) {
            if (hx[i] & hy) continue;
            all++;
            const x = xs[i];
            // off the sheet: the ground
            if (row < 0 || x < 0) {
              if (clear) n++;
              continue;
            }
            const j = row + x;
            let v = m[j];
            if (v === 255) {
              const q = 4 * j;
              v = m[j] = d[q + 3] > 128 ? (test(d[q], d[q + 1], d[q + 2]) ? 1 : 0) : 2;
            }
            if (v === 1 || (clear && v === 2)) n++;
          }
        }
        return all ? n / all : 0;
      },
    });
  };
  // what a cut-out shows: a person stands in front of the headline; hands and work stand under it, never over it
  // a person has a face in the library; the shop's work, and a found hand with no face, are hands (a stock hand
  // with no `subject` was placed as a person: worker, 19 Dec 2026)
  const subject = (id) =>
    LIB[id].subject ||
    (LIB[id].kind !== 'work' && Array.isArray(LIB[id].face) ? 'person' : 'hands');
  const headBottom = () => F.y0 + LOOK.headline.top + LOOK.headline.size * 0.95;
  // cloth of a box's own colour: what a white box or the black tag would melt into
  const grey = (r, g, b) => max(r, g, b) - min(r, g, b) < 24;
  // near-white cloth melts a white box though it is faintly tinted (arms' lilac T-shirt, 228 204 230, dissolved the
  // white box and tag: founder's reviewers, 19 Dec 2026); skin is further from grey than that
  // near white, shaded white cloth included (the gift piece's tag ended on a white sleeve in shade, 166,143,146,
  // and read as one with it: founder's reviewer, 19 Dec 2026)
  const white = (r, g, b) =>
    max(r, g, b) - min(r, g, b) < 36 && 0.2126 * r + 0.7152 * g + 0.0722 * b > 135;
  const black = (r, g, b) => grey(r, g, b) && 0.2126 * r + 0.7152 * g + 0.0722 * b < 90;
  // darker than mid grey: what black letters need nothing of behind them (stage.js stands()); and anything at all
  const dark = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b < 100;
  const any = () => true;
  // a colour near the hex colour h; and whether two hex colours are near (a box of the ground's own colour melts
  // into the ground, founder's reviewer, 19 Dec 2026: the sky box on the hairbow page lost its left edge)
  // (one test per colour, kept, so a picture measures each colour once: body().busy)
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(String(h).slice(i, i + 2), 16));
  const nears = new Map();
  const near = (h) => {
    if (nears.has(h)) return nears.get(h);
    const [R, G, B] = rgb(h),
      t = (r, g, b) => abs(r - R) + abs(g - G) + abs(b - B) < 60;
    nears.set(h, t);
    return t;
  };
  const alike = (a, b) => !!a && !!b && near(a)(...rgb(b));
  // whether the rectangle r crosses the face: a tenth of the frame round the focus of a person
  const crosses = (r, fx, fy) => {
    const s = 0.1 * F.h;
    return r[0] < fx + s && r[2] > fx - s && r[1] < fy + s && r[3] > fy - s;
  };
  // the face box of a picture (library `face`, on its 1200-wide sheet) in the frame, with the sheet point aa at
  // (ox, oy) at scale kk, mirrored when flip; null when the library gives none
  const boxOn = (fc, ox, oy, kk, aa, flip) => {
    const fx = flip ? -1 : 1,
      xs = [fc[0], fc[2]].map((sx) => ox + (sx - aa[0]) * kk * fx);
    return [Math.min(...xs), oy + (fc[1] - aa[1]) * kk, Math.max(...xs), oy + (fc[3] - aa[1]) * kk];
  };
  const faceOn = (id, ox, oy, kk, aa, flip) =>
    Array.isArray(LIB[id].face) ? boxOn(LIB[id].face, ox, oy, kk, aa, flip) : null;
  const meets = (a, b, m = 0) =>
    a[0] < b[2] + m && a[2] > b[0] - m && a[1] < b[3] + m && a[3] > b[1] - m;
  // how deep the band of bare ground over a picture is: the first row band from the frame's top where the
  // picture covers more than a sixth of the width (a raised glove at one side does not fill the sky)
  const bareTop = (o, ox, oy, kk, aa, flip) => {
    for (let Y = 0; Y < F.h; Y += 12)
      if (o.busy([0, Y, F.w, Y + 12], ox, oy, kk, aa, flip, any) > 1 / 6) return Y;
    return F.h;
  };
  // and under it, up from the frame's foot
  const bareFoot = (o, ox, oy, kk, aa, flip) => {
    for (let Y = F.h; Y > 0; Y -= 12)
      if (o.busy([0, Y - 12, F.w, Y], ox, oy, kk, aa, flip, any) > 1 / 6) return F.h - Y;
    return F.h;
  };
  // and beside it, under the headline: the bare ground on each side, less the room the words take on their side,
  // the wider of the two (feed-2 of the 1,500 art piece left its right half flat blue beside a narrow sitter:
  // founder's reviewer, 19 Dec 2026). A2's own layout, a sitter on one side and the words on the other, passes
  // (the bare ground on each side, [left, right], depends on the picture's place alone, not on the words: a search
  // measures it once per place and asks it of every caption spot)
  const bareBeside = (o, ox, oy, kk, aa, flip, from) => {
    const col = (X) => o.busy([X, from, X + 12, F.h], ox, oy, kk, aa, flip, any) > 1 / 6;
    let l = 0,
      r = 0;
    while (l < F.w && !col(l)) l += 12;
    while (r < F.w && !col(F.w - 12 - r)) r += 12;
    return [l, r];
  };
  const bareSide = ([l, r], words, wordsRight) =>
    Math.max(l - (wordsRight ? 0 : words), r - (wordsRight ? words : 0));
  // the words of a close at the spot where they melt least, as a page chooses: { spot, alt, n }
  const closeWords = (o, id, said, ox, oy, kk, aa, flip) => {
    let best = null;
    for (const sp of spots({ line: said })) {
      const swap = {},
        n = wordCost(o, id, zones({ line: said }, sp), ox, oy, kk, aa, flip, swap, null);
      if (!best || n < best.n) best = { spot: sp, alt: swap, n };
      if (n < 10) break;
    }
    return best;
  };
  // how badly one box of words melts at a place: the share of its ring that holds its own colour, judged on
  // the whole ring and on each side alone (one end of a box running onto cloth of its colour dissolves, though
  // the ring as a whole is mostly clear: founder's reviewers, 19 Dec 2026). A side counts at SIDE of itself
  // what the whole ring counts at the zone's limit
  const SIDE = 0.3;
  const meltOf = (o, z, ox, oy, kk, aa, flip, test, clear, limit) => {
    const r = z.r,
      whole = o.busy(r, ox, oy, kk, aa, flip, test, z.holes, clear);
    if (z.none) return whole;
    const sides = [
      [r[0], r[1], r[0] + 30, r[3]],
      [r[2] - 30, r[1], r[2], r[3]],
      [r[0], r[1], r[2], r[1] + 30],
      [r[0], r[3] - 30, r[2], r[3]],
    ].map((q) => o.busy(q, ox, oy, kk, aa, flip, test, z.holes, clear));
    return Math.max(whole, (Math.max(...sides) * limit) / SIDE);
  };
  // what the words cost at a place: each box over its limit 10 (plus its share), within it only its share, a box
  // on a face 1e6. swap records which boxes took the brand's other colour
  // while blame is a Set, each box over its limit says why in it, so a fault can name the box and the cause
  // (a worker could not tell which box failed or that a nail was the cause, 19 Dec 2026)
  let blame = null;
  const named = (z) => ({ tag: 'the tag', line: 'the Thai line' })[z.name] || 'the accent word';
  const wordCost = (o, id, list, ox, oy, kk, aa, flip, swap, faceAt) =>
    list.reduce((a, z) => {
      const limit = z.limit ?? LOOK.melt;
      let m = meltOf(o, z, ox, oy, kk, aa, flip, z.melt, z.clear, limit);
      if (z.alt && m > limit) {
        swap[z.name] = true;
        m = z.altMelt ? meltOf(o, z, ox, oy, kk, aa, flip, z.altMelt, z.altClear, limit) : 0;
      }
      const face = faceOn(id, ox, oy, kk, aa, flip),
        nails = Array.isArray(LIB[id].nailBox)
          ? boxOn(LIB[id].nailBox, ox, oy, kk, aa, flip)
          : null;
      const onFace = face ? meets(z.r, face, -24) : faceAt && crosses(z.r, ...faceAt),
        // no word on a nail (REVIEW 9, 11: the price box lay over Holiday's thumb nail, 19 Dec 2026)
        onNail = nails && meets(z.r, nails, z.none ? 0 : -30);
      if (blame) {
        if (m > limit) blame.add(`${named(z)} melts into the picture`);
        if (onFace) blame.add(`${named(z)} crosses a face`);
        if (onNail) blame.add(`${named(z)} stands on a nail`);
      }
      return a + (m > limit ? 10 + m : m) + (onFace ? 1e6 : 0) + (onNail ? 1e6 : 0);
    }, 0);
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
      const m = s * 0.2;
      out.push({
        // black ink needs 3:1 against what lies under it (stage.js stands()), and air round it: nothing dark
        // within a fifth of its size (the HMM. dot sat 2-4 px over a black glove: founder's reviewer, 19 Dec 2026)
        r: [
          LOOK.accent.x - m,
          y - m,
          LOOK.accent.x + wide(c.accent, accentFace()) * s + m,
          y + s * 1.25 + m,
        ],
        melt: dark,
        limit: 0.02,
        none: true,
      });
    }
    const move = (b) => [b[0] + dx, b[1] + dy, b[2] + dx, b[3] + dy];
    return out.map((z) => ({ ...z, r: move(z.r), holes: z.none ? [] : holes.map(move) }));
  };
  // how far in from the frame's edge the words reach
  const wordsWidth = (c) => {
    const f = `600 1px ${SMALL()}`;
    return Math.max(
      c.line ? 56 + wide(c.line, f) * LOOK.caption.size + 48 : 0,
      56 + wide(BRAND.shopLabel, f) * 40 + 52,
      c.accent ? LOOK.accent.x + wide(c.accent, accentFace()) * LOOK.accent.size : 0,
    );
  };
  // the caption spots, in the order they are tried: the house place (lower left), lower right, and both a
  // little higher, as `guide/START.md` allows: when the brand's photo meets the caption, move the caption
  const spots = (c) => {
    const dx = F.w - 56 - wordsWidth(c);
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
  const fmtOf = () => (F.h > F.w * 1.5 ? 'story' : 'feed');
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
    // what a place costs whatever the caption spot, measured once per place: the bare ground on each side of the
    // picture under the headline, and the dark behind the headline (the search asks both of every spot)
    const besides = new Map(),
      heads = new Map();
    const beside = (x, top, flip) => {
      const key = `${x}|${top}|${flip}`;
      if (!besides.has(key)) besides.set(key, bareBeside(o, x, top, k, at, flip, headBottom()));
      return besides.get(key);
    };
    const headDark = (x, top, flip) => {
      const key = `${x}|${top}|${flip}`;
      if (!heads.has(key)) heads.set(key, o.busy(headBox(c.head), x, top, k, at, flip, dark));
      return heads.get(key);
    };
    // what a place costs, each part as the comment above it says. Every part costs 0 or more, so once the parts
    // counted reach `bound` (the best place found so far) the place cannot win and the rest is not measured: the
    // search then reads only that it lost (it is no better, and no place under 10 came before it)
    const cover = (x, flip, spot, top, bound = Infinity) => {
      // a body cut by the edge of its photograph shows that straight edge; the edge must lie off the frame
      let n = edgeShows(x, top, k, at, flip) ? 1e9 : 0;
      // a page standing its picture by its words leaves the far side bare: try the other side first
      n +=
        c.scene === 'page' &&
        bareSide(beside(x, top, flip), wordsWidth(c), spot[0] > F.w / 4) > LOOK.emptySide * F.w
          ? 10
          : 0;
      // every nail inside the frame, as drawn and at the end of the 3% push-in
      n +=
        nailsIn(c.pic, x, top, k, at, flip) &&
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
          : 1e9;
      // a person stands in front of the headline: black letters need light behind them where hair or a glove
      // meets them (stage.js stands()); the headline leaves at the cut, so only the page before it counts
      if (person && c.head) {
        const m = headDark(x, top, flip);
        n += m > 0.02 ? 10 + m : m;
      }
      if (n >= bound) return n;
      // after the cut the focus stays where it stood and the picture grows round it, no closer than the nails allow
      // (with the push-in on top)
      const P = 1.03,
        [cx, cy] = [F.w / 2, F.h / 2],
        px = x + (f[0] - at[0]) * k * (flip ? -1 : 1),
        py = top + (f[1] - at[1]) * k,
        zc = nailZoom(c.pic, px, py, k * 1.03, f, flip, z),
        // a page that could cut closer but loses its cut to the nails holds one frame too long
        lost = c.cut !== 0 && z >= LOOK.step && zc < LOOK.step ? 1e5 : 0,
        cutsCloser = !(c.cut === 0 || zc < LOOK.step);
      cutZoom = zc;
      let a = 0;
      for (const zn of zones(c, spot)) {
        // a box that would melt into cloth of its colour takes the brand's other colour instead (the guide:
        // sky blue on cream, white on sky blue; the founder: a white tag on black cloth), and then counts
        // only what that colour would melt into
        const still = (ox, oy, kk, aa, st) =>
            wordCost(o, c.pic, [zn], ox, oy, kk, aa, flip, swapped[st], person && [px, py]),
          from = a + lost;
        // as drawn, and at the end of the stage's 3% push-in round the middle of the frame; after the cut, both
        // again: the box costs the worst of them
        let w = still(x, top, k, at, 0);
        if (n + (from + w) >= bound) return n + (from + w);
        w = Math.max(w, still(cx + (x - cx) * P, cy + (top - cy) * P, k * P, at, 0));
        if (lost && blame) blame.add('the cut closer is lost to the nails');
        if (cutsCloser) {
          if (n + (from + w) >= bound) return n + (from + w);
          const kc = k * zc;
          w = Math.max(w, still(px, py, kc, f, 1));
          if (n + (from + w) >= bound) return n + (from + w);
          w = Math.max(w, still(cx + (px - cx) * P, cy + (py - cy) * P, kc * P, f, 1));
        }
        a = from + w;
        wordsCost = a;
        if (n + a >= bound) return n + a;
      }
      wordsCost = a;
      return n + a;
    };
    // the places tried: the focus anywhere in the middle band of the frame, the picture as it is and mirrored
    // (unless the post says), nearest the house place first; the first that clears wins, else the least covered
    // a template keeps the place its founder-approved piece found, per size of frame: new words never move a
    // picture off what the founder saw (templates, 19 Dec 2026)
    const kept = c.place?.[fmtOf()];
    let best = {
      n: Infinity,
      x: kept ? kept.x : base,
      flip: kept ? !!kept.flip : !!c.flip,
      spot: [0, 0],
      alt: [{}, {}],
    };
    if (c.x === undefined && !kept) {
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
            blame = new Set();
            const n = cover(t.x, t.flip, spot, top + dy, best.n),
              why = [...blame];
            blame = null;
            if (n < best.n)
              best = {
                n,
                words: wordsCost,
                why,
                ...t,
                spot,
                alt: swapped,
                top: top + dy,
                z: cutZoom,
              };
            if (n < 10) break search;
          }
    }
    // a place the post set is judged the same way
    if (c.x !== undefined || kept) {
      swapped = [{}, {}];
      cutZoom = z;
      const ix = kept ? (kept.spot ?? 0) : (c.spot ?? 0),
        sp = spots(c)[ix],
        dy = kept?.dy ?? 0;
      blame = new Set();
      const n = cover(best.x, best.flip, sp, top + dy),
        why = [...blame];
      blame = null;
      best = {
        ...best,
        spot: sp,
        n,
        words: wordsCost,
        why,
        alt: swapped,
        top: top + dy,
        z: cutZoom,
      };
    }
    const { x, flip, spot, alt } = best;
    // words that melt into cloth of their own colour or cross a face at every place tried are a fault the film
    // reports: the engine passed them as the least bad, and the reviewer failed them (19 Dec 2026)
    if (c.scene === 'page' && best.words >= 10 && best.n < 1e9)
      fault(
        `${c.pic} (${F.h > F.w * 1.5 ? 'story' : 'feed'}): ${kept ? "at the template's place (change the words, not the place)" : 'at every place tried'} ${best.why?.length ? best.why.join(', ') : 'the Thai line, the tag or the accent word melts into the picture or crosses a face, or the cut closer is lost to the nails'}`,
      );
    // a place that still shows a cut edge or puts a nail off the frame is a fault the film reports, not a choice
    const at0 = best.top ?? top,
      where = `${c.pic} (${F.h > F.w * 1.5 ? 'story' : 'feed'})`;
    // (a close draws its picture its own way and is judged there)
    if (c.scene === 'page' && edgeShows(x, at0, k, at, flip))
      fault(`${where}: a straight edge of its photograph shows at every place tried`);
    // hands stand under the headline: a picture drawn small leaves bare ground between the two, an empty band A2
    // never has (founder's reviewers, 19 Dec 2026: 430 px under "Sunday", half a frame under "Holiday")
    if (c.scene === 'page' && !person) {
      const gap = bareTop(o, x, at0, k, at, flip) - headBottom();
      if (gap > LOOK.emptyBand * F.h)
        fault(
          `${where}: the page leaves ${Math.round((gap / F.h) * 100)}% of the frame bare ground under the headline: use a picture that fills it, or show this one as a close`,
        );
    }
    if (c.scene === 'page') {
      const side = bareSide(beside(x, at0, flip), wordsWidth(c), spot[0] > F.w / 4);
      if (side > LOOK.emptySide * F.w)
        fault(
          `${where}: the page leaves ${Math.round((side / F.w) * 100)}% of the frame's width bare ground beside the picture: choose a picture that fills the width, or stand it nearer the middle`,
        );
    }
    if (c.scene === 'page' && !nailsIn(c.pic, x, at0, k, at, flip))
      fault(`${where}: a nail runs off the frame at every place tried`);
    return (placing[key] = {
      k,
      top: best.top ?? top,
      at,
      x,
      flip,
      spot,
      alt,
      z: best.z ?? z,
      // what a template keeps of this place (template.mjs lock)
      kept: {
        x: Math.round(x * 100) / 100,
        flip: !!flip,
        spot: Math.max(
          0,
          spots(c).findIndex((s) => s[0] === spot[0] && s[1] === spot[1]),
        ),
        dy: Math.round((best.top ?? top) - top),
      },
    });
  };
  const placing = {};
  const faults = [],
    fault = (m) => faults.includes(m) || faults.push(m);
  // the locked look has one accent word in every piece (STANDARD; a piece without it failed, founder's reviewer,
  // 19 Dec 2026); a brand whose look sets accent.every false may leave it out
  if (
    LOOK.accent.every !== false &&
    CUT.some((c) => c.scene === 'page') &&
    !CUT.some((c) => c.accent)
  )
    fault(
      'no page carries the accent word: the locked look has one in every piece. Give it to a page whose picture leaves it room',
    );
  // and a Thai line in its box on every page ("Blend it." stood with the tag alone: founder's reviewer, 19 Dec 2026)
  if (LOOK.caption.every !== false)
    for (const c of CUT.filter((c) => c.scene === 'page' && !String(c.line || '').trim()))
      fault(`${c.pic} ("${c.head}"): the page has no Thai line: every page carries one in its box`);
  // the zoom the cut may take at the place being tried, and what its words alone cost there
  let cutZoom = 1,
    wordsCost = 0;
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
      (!person && Array.isArray(LIB[c.pic].nails) && LIB[c.pic].nails) ||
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
  // a photograph with its own background: under the headline, edge to edge and down to the frame's foot, the
  // Thai line and the tag standing on it. A boxed window left a bare band of ground under it that read as pasted
  // (founder's reviewers, 19 Dec 2026)
  // the photograph starts just under the letters the headline really has: a headline without descenders ends at
  // its baseline, and the room kept for a full size left 165 px of bare sky over the photograph of "New nails."
  // (founder's reviewer, 19 Dec 2026)
  const photoTop = (c) => {
    const w = LOOK.headline.upper ? String(c.head || '').toUpperCase() : String(c.head || ''),
      size = Math.min(LOOK.headline.size, fit(w, headFace(), LOOK.headline.width, -0.03));
    return F.y0 + LOOK.headline.top + size * (/[gjpqy,]/.test(w) ? 0.95 : 0.76) + 28;
  };
  const windowed = (c, cut) => {
    const top = photoTop(c);
    return photo(c.pic, 0, top, F.w, F.h - top, {
      cx: c.at?.[0],
      cy: c.at?.[1],
      k: cut ? closer(c) : 1,
    });
  };
  // where the words of a photograph's page stand: the caption spot where the Thai line, the tag and the accent
  // melt least into the photograph, before and after the cut, as stage.js photo() lays it in its window.
  // { spot, alt: [before, after] }; a page with no clean spot is a fault
  const shots = {};
  const photoWords = (c) => {
    const key = `${F.h}|${JSON.stringify(c)}`;
    if (shots[key]) return shots[key];
    const p = LIB[c.pic],
      top = photoTop(c),
      H = F.h - top,
      o = body(c.pic, true),
      z = c.cut !== 0 ? closer(c) : 1,
      cl2 = (v, lo, hi) => Math.min(Math.max(v, lo), hi),
      at = (kz) => {
        const k = kz * Math.max(F.w / 1200, H / p.h);
        return [
          k,
          [
            cl2(c.at?.[0] ?? 600, F.w / 2 / k, 1200 - F.w / 2 / k),
            cl2(c.at?.[1] ?? p.h / 2, H / 2 / k, p.h - H / 2 / k),
          ],
        ];
      };
    let best = null;
    for (const sp of c.spot ? [spots(c)[c.spot]] : spots(c)) {
      const alt = [{}, {}],
        n = Math.max(
          ...[1, z].map((kz, i) => {
            const [k, a] = at(kz);
            return wordCost(
              o,
              c.pic,
              zones(c, sp),
              F.w / 2,
              top + H / 2,
              k,
              a,
              false,
              alt[i],
              null,
            );
          }),
        );
      if (!best || n < best.n) best = { spot: sp, alt, n };
      if (n < 10) break;
    }
    if (best.n >= 10)
      fault(
        `${c.pic} (${F.h > F.w * 1.5 ? 'story' : 'feed'}): the Thai line, the tag or the accent word melts into the photograph at every spot`,
      );
    // every nail inside the photograph's window under the headline, before and after the cut: the frame of a
    // photograph page is its window, and the headline band hid Holiday's thumb nail (founder's reviewer, 19 Dec 2026)
    const n = nailBox(c.pic),
      m = LOOK.nailMargin;
    if (
      n &&
      [1, z].some((kz) => {
        const [k, a] = at(kz),
          X = (sx) => F.w / 2 + (sx - a[0]) * k,
          Y = (sy) => top + H / 2 + (sy - a[1]) * k;
        return X(n[0]) < m || X(n[2]) > F.w - m || Y(n[1]) < top + m || Y(n[3]) > F.h - m;
      })
    )
      fault(
        `${c.pic} (${F.h > F.w * 1.5 ? 'story' : 'feed'}): a nail runs out of the photograph's window under the headline: set "at" on the nails, or show it as a close`,
      );
    return (shots[key] = best);
  };
  // how much closer the picture can come at the cut and stay sharp; below LOOK.step the cut is left out and the
  // page must be short (pages under 3.5 s, as A2's are), or the picture needs a bigger master. A person cuts in
  // as A2 does: close enough to fill the frame to its top, where the headline stood (personCut)
  const closer = (c) => {
    const p = LIB[c.pic];
    if (p.cut && subject(c.pic) === 'person') return personCut(c).z;
    const want = c.zoom || LOOK.closer,
      can = p.cut
        ? Math.min(want, sharpOf(c.pic) / placed(c).k, placed(c).z)
        : Math.min(want, sharpOf(c.pic) / (F.w / 1200));
    return can >= LOOK.step ? can : 1;
  };
  // the cut of a person: at the cut the headline leaves, and the person, come closer round its focus, must fill
  // the frame up to its top (or, failing that, the headline stays where the head leaves it readable): a cut that only grows a little left 300 to 480 px of bare sky where the headline had
  // been, and a headline kept stood behind the head (founder's reviewers, 19 Dec 2026). The least zoom from the
  // house's that fills it, stays sharp, keeps every nail inside and leaves the Thai line and the tag clean; with
  // none, no cut, and the page must be short. { z, alt }: the zoom, and which boxes take the other colour after it
  const cuts = {};
  const personCut = (c) => {
    const key = `${F.h}|${JSON.stringify(c)}`;
    if (cuts[key]) return cuts[key];
    const q = placed(c),
      f = focus(c),
      o = body(c.pic),
      px = q.x + (f[0] - q.at[0]) * q.k * (q.flip ? -1 : 1),
      py = q.top + (f[1] - q.at[1]) * q.k,
      most = nailZoom(c.pic, px, py, q.k * 1.03, f, q.flip, sharpOf(c.pic) / q.k),
      from = Math.max(c.zoom || LOOK.closer, LOOK.step);
    let got = { z: 1, alt: {} };
    if (c.cut !== 0)
      for (let z = from; z <= most + 1e-9; z += 0.05) {
        if (bareTop(o, px, py, q.k * z, f, q.flip) > LOOK.emptyBand * F.h) continue;
        const alt = {},
          n = wordCost(
            o,
            c.pic,
            zones({ ...c, accent: undefined }, q.spot),
            px,
            py,
            q.k * z,
            f,
            q.flip,
            alt,
            [px, py],
          );
        if (n < 10) {
          got = { z, alt };
          break;
        }
      }
    // failing that, the house's cut with the headline kept on, when the head, come closer, leaves its letters light
    // behind them (stage.js stands()) and the words clean: the headline then fills the sky over the person
    if (got.z === 1 && c.cut !== 0 && from <= most + 1e-9 && c.head) {
      const kz = q.k * from,
        shade = o.busy(headBox(c.head), px, py, kz, f, q.flip, dark),
        alt = {},
        n = wordCost(o, c.pic, zones(c, q.spot), px, py, kz, f, q.flip, alt, [px, py]);
      if (shade <= 0.02 && n < 10) got = { z: from, alt, head: true };
    }
    return (cuts[key] = got);
  };
  // a page: the headline, the picture, the accent word and the Thai line. Part way through (c.cut of its beats)
  // the picture cuts closer, so the frame changes while the page is read. A person stands in front of the
  // headline; at the cut the headline and the accent leave, as in A2, and the Thai line stays. Hands and photos
  // stand under the headline, which stays
  const page = (c, b) => {
    const cut = c.cut !== 0 && closer(c) > 1 && b >= c.beats * (c.cut ?? LOOK.cutAt),
      p = LIB[c.pic],
      person = p.cut && subject(c.pic) === 'person',
      // at the cut a person fills the frame up to its top (personCut), and the headline and the accent leave
      words = !(person && cut && !personCut(c).head);
    return (
      ground() +
      (p.cut
        ? person
          ? (words ? head(c.head, b) : '') + figure(c, b, cut)
          : figure(c, b, cut) + head(c.head, b)
        : windowed(c, cut) + head(c.head, b)) +
      at2(
        p.cut ? placed(c).spot : photoWords(c).spot,
        (c.accent && words ? accent(c.accent, b, c.beats * LOOK.accentAt) : '') +
          line(
            c.line,
            b,
            p.cut
              ? person && cut
                ? personCut(c).alt
                : placed(c).alt[cut ? 1 : 0]
              : photoWords(c).alt[cut ? 1 : 0],
          ),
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
      ),
      kz = Math.max(1, Math.min(z, most)),
      k = kz * fill,
      at = [
        Math.min(Math.max(f[0], F.w / 2 / k), 1200 - F.w / 2 / k),
        Math.min(Math.max(f[1], F.h / 2 / k), p.h - F.h / 2 / k),
      ];
    // the words where they melt least, judged on the photograph's own pixels
    const w = closeWords(body(c.pic, true), c.pic, said, F.w / 2, F.h / 2, k, at, false);
    if (w.n >= 10)
      fault(
        `${c.pic} (${F.h > F.w * 1.5 ? 'story' : 'feed'}, close): the Thai line or the tag melts into the photograph at every spot`,
      );
    return (
      photo(c.pic, 0, 0, F.w, F.h, { cx: f[0], cy: f[1], k: kz }) +
      at2(w.spot, line(said, 1, w.alt))
    );
  };
  // a close of a hand picture looks at its nails: a focus the post set off the nails leaves them in a corner
  const aimsOff = (c) => {
    const nb = nailBox(c.pic);
    return !!(
      nb &&
      c.at &&
      !(
        c.at[0] >= nb[0] - 40 &&
        c.at[0] <= nb[2] + 40 &&
        c.at[1] >= nb[1] - 40 &&
        c.at[1] <= nb[3] + 40
      )
    );
  };
  // a page of no words: the same picture closer still, the Thai line of the page before kept on
  // a close that fills its frame with the photograph, its own background and all, rather than the cut-out
  const bareClose = (c) => {
    const p = LIB[c.pic] || {};
    return !p.cut || p.close === 'photo' || p.finish?.body === 'FAIL';
  };
  // a close is the same frame on every beat it is drawn: measured and drawn once per size of frame, as a page's
  // place is (the stage draws every frame of the film through it)
  const closes = {};
  const close = (c) => {
    const key = `${F.h}|${JSON.stringify(c)}`;
    return key in closes ? closes[key] : (closes[key] = closeOnce(c));
  };
  const closeOnce = (c) => {
    if (aimsOff(c))
      fault(
        `${c.pic} (${F.h > F.w * 1.5 ? 'story' : 'feed'}, close): its "at" lies off the nails: a close looks at the nails`,
      );
    const p = LIB[c.pic],
      z = c.zoom || LOOK.zoom,
      said = c.line ?? c.before?.line ?? '';
    // a cut-out that kept its own background (library `close: "photo"`, as real-flowers keeps its flower bed) shows
    // a torn edge with the ground through its notches when it is cut out in a close: it fills the frame as the
    // photograph it is instead, round its nails, no closer than its own pixels and every nail inside the frame
    // (founder's reviewer, 19 Dec 2026)
    if (bareClose(c)) return photoClose(c, p, z, said);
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
    // nor under it (the hand-rainbow close left its bottom fifth bare: founder's reviewers, 19 Dec 2026)
    const bare = Math.max(
      bareTop(o, best.x, best.y, best.kk, f, q.flip),
      bareFoot(o, best.x, best.y, best.kk, f, q.flip),
    );
    if (bare > LOOK.emptyBand * F.h) {
      if (p.kind === 'work') return photoClose(c, p, z, said);
      fault(
        `${where}: the close leaves ${Math.round((bare / F.h) * 100)}% of the frame bare ground above or under the picture`,
      );
    }
    // the words stand where they melt least, each box taking the brand's other colour where it would melt into
    // cloth of its own (founder, 19 Dec 2026), and never on a face
    const w = closeWords(o, c.pic, said, best.x, best.y, best.kk, f, q.flip);
    if (w.n >= 10)
      fault(
        `${where}: the Thai line or the tag melts into the picture or crosses a face at every spot`,
      );
    return (
      ground() +
      pic(c.pic, best.x, best.y, best.kk, { at: f, flip: q.flip }) +
      at2(w.spot, line(said, 1, w.alt))
    );
  };
  const scene = (b) => spans.find((s) => b < s.to) || spans[spans.length - 1];
  return {
    faults,
    // where each cut-out of the post stands in this size of frame, for a template to keep (template.mjs lock)
    places: () =>
      spans.map((s) =>
        s.pic && LIB[s.pic]?.cut && (s.scene === 'page' || s.scene === 'close')
          ? placed(s).kept
          : null,
      ),
    google: [],
    faces: [[`400 100px '${BRAND.fonts?.accent || 'Rock Salt'}'`, 'Ag8']],
    pictures: [...new Set(CUT.filter((c) => c.pic).map((c) => c.pic))],
    scenes: spans.map((s) => [s.beats, s.from, s.to]),
    // a story of every page and close once its words are in, and the sign once it is whole
    // (a page that never cuts closer gives one: a second would be the same picture)
    // (a close that shows the bare photograph gives none: a phone photo with a caption is no story beside A2,
    // founder's reviewer, 19 Dec 2026; it stays in the film)
    keys: spans.flatMap((s) =>
      s.scene === 'close' && bareClose(s)
        ? []
        : s.scene === 'page'
          ? s.cut === 0
            ? [s.from + s.beats * 0.45]
            : [s.from + s.beats * 0.45, s.from + s.beats * 0.85]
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
