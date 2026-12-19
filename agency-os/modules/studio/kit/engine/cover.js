// The house world `cover` (Cover Story, the founder's pick of 19 Dec 2026): the clip is a fashion magazine. It
// opens on the cover (the brand's name as a masthead behind a cut-out sitter, cover lines in front), turns the page
// to inside spreads where the shop's own nails go large in a coloured panel, and closes by flipping the magazine
// over to its back cover with the place and LINE. Its colours are the brand's: the paper (colours.paper), the
// line (colours.ink), the panel and the back cover in the signature colour (colours.signature); brand.json
// `look.cover` sets any of the house values below, key by key.
//
// post.cut: [{ scene, beats, ... }]
//   cover:  { pic, mast?, issue?, lines?, flash?, accent?, line?, place? }  `pic` a cut-out person; the masthead
//           (`mast`, else the brand's end word) set behind them, as wide as the page; `issue` one or two small
//           words over it ([left, right]); `lines` the cover lines down the left: [{ big?, head?, body? }];
//           `flash` a round stamp in the signature colour: { top?, big, bottom? }
//   spread: { pic, head, accent?, kicker?, big?, unit?, body?, line?, at?, zoom? }  the page turns over to an
//           inside page: the headline on the paper, and under it a panel in the signature colour that holds the
//           picture, clipped, so a cut-out's straight cut edges never show. A cut-out rises into the panel,
//           nails first; a photograph fills it. `kicker`, `big`, `unit` and `body` are a column of copy on the
//           panel's left (a cut-out only). Part way through it cuts closer round the nails
//   back:   { pic? }  the magazine flips over to its back cover: the brand's name, the place and LINE, a portrait
// The engine keeps every nail inside its panel and clear of the words, the words off every face, and the
// masthead readable over the sitter's head; where it cannot, the film reports a fault. Magazine devices (an
// issue number, a page number) are never set by the engine: `issue` says only what the post gives it.
W.cover = (() => {
  const C = BRAND.colours || {};
  // the house defaults
  const LOOK = {
    paper: C.paper || C.ground?.[0] || '#f7f3ee',
    ink: C.ink || '#000000',
    colour: C.signature || C.ground?.[1] || '#89ddfa',
    mount: '#ffffff',
    // the masthead: as wide as the page, behind the sitter, whose head covers no more than `over` of its letters
    mast: { weight: 900, ls: -0.055, x: 46, width: 988, top: 46, max: 300, over: 0.55 },
    kicker: { size: 28, weight: 700, ls: 0.2 },
    // the cover lines, down the left of the cover
    lines: {
      x: 56,
      width: 340,
      gap: 56,
      big: { size: 210, weight: 900, ls: -0.06 },
      head: { size: 40, weight: 800, ls: -0.01 },
      body: { size: 30, weight: 500, lh: 1.32 },
      rule: 64,
    },
    flash: { size: 236, turn: -8 },
    // the inside page's headline, with the accent beside or under its end
    headline: { weight: 800, size: 200, feedSize: 170, x: 100, top: 40, ls: -0.055, width: 900 },
    accent: { size: 72, feedSize: 60, turn: -6, gap: 22, at: 1.4, every: true },
    // the column of copy on a spread's panel
    column: { x: 50, top: 56, width: 380, big: 190, body: 34, lh: 1.32 },
    // the paper's edge at the spine (the verso) and its fold line: a line, never a gradient (STANDARD)
    verso: 40,
    // the Thai line's box takes the signature colour on the paper, white on the signature colour; the tag the ink
    caption: { size: 46, bg: null, onColour: null, ink: null, every: true },
    tag: { bg: null, ink: '#ffffff' },
    // a page turns in `turn` beats; the magazine flips to its back cover in `flip`, over the `table`
    turn: 0.7,
    flip: 0.9,
    table: null,
    // the sitter on the cover: its face kept inside the frame, tried at these shares of the frame across and
    // these sizes, the house place first
    sitter: { fx: [0.64, 0.6, 0.68, 0.56, 0.72, 0.52, 0.76], km: [1, 1.06, 1.12, 1.2, 0.94] },
    // a spread: how much of the room the nails fill, the beat share at which it cuts closer, how much closer, how
    // far the picture drifts up over the page
    spread: { fill: 0.72, cut: 0.5, cuts: [0.36, 0.7], closer: 1.3, drift: 24, rise: 0.8 },
    nailMargin: 16,
    sharp: 0.97,
  };
  for (const [k, v] of Object.entries(BRAND.look?.cover || {}))
    LOOK[k] =
      v && typeof v === 'object' && !Array.isArray(v) && LOOK[k] && typeof LOOK[k] === 'object'
        ? { ...LOOK[k], ...v }
        : v;
  LOOK.caption.bg ??= LOOK.colour;
  LOOK.caption.onColour ??= LOOK.mount;
  LOOK.caption.ink ??= LOOK.ink;
  LOOK.tag.bg ??= LOOK.ink;
  LOOK.table ??= LOOK.ink;
  const CUT = POST.cut || [];
  let at0 = 0;
  const spans = CUT.map((c, i) => {
    const s = { ...c, from: at0, to: at0 + c.beats, before: CUT[i - 1] };
    at0 += c.beats;
    return s;
  });
  const faults = [],
    fault = (m) => faults.includes(m) || faults.push(m);
  const fmtOf = () => (F.h > F.w * 1.5 ? 'story' : 'feed');
  const where = (c) => `${c.scene} "${c.head || c.pic || ''}" (${fmtOf()})`;
  const meets = (a, b, m = 0) =>
    a[0] < b[2] + m && a[2] > b[0] - m && a[1] < b[3] + m && a[3] > b[1] - m;
  const inside = (b, r, m = 0) =>
    b[0] >= r[0] + m && b[2] <= r[2] - m && b[1] >= r[1] + m && b[3] <= r[3] - m;

  // ---- type ----------------------------------------------------------------------------------------------
  const face = (w) => `${w} 1px '${FACE().headline}'`;
  const accentFace = () => `400 1px '${BRAND.fonts?.accent || 'Rock Salt'}'`;
  const small = (w = 600) => `${w} 1px ${SMALL()}`;
  // where a line's letters stand: from about a sixth of its size below its top to its baseline (descenders on)
  const inkOf = (x, y, w, size, t = '') => [
    x,
    y + size * 0.15,
    x + w,
    y + size * (/[gjpqy,]/.test(t) ? 1.02 : 0.88),
  ];
  // a body of copy broken into lines no wider than `max`
  const wrap = (t, f, size, max) => {
    const out = [];
    let cur = '';
    for (const w of String(t).split(/\s+/).filter(Boolean)) {
      const next = cur ? `${cur} ${w}` : w;
      if (cur && wide(next, f) * size > max) {
        out.push(cur);
        cur = w;
      } else cur = next;
    }
    if (cur) out.push(cur);
    return out;
  };
  const kick = (t, x, y, a, o = {}) =>
    text(String(t).toUpperCase(), x, y, LOOK.kicker.size, small(LOOK.kicker.weight), LOOK.ink, {
      ls: LOOK.kicker.ls,
      a,
      ...o,
    });
  const kickW = (t) =>
    wide(String(t).toUpperCase(), small(LOOK.kicker.weight), LOOK.kicker.ls) * LOOK.kicker.size;

  // the Thai line and the tag: the tag never leaves the screen, page turns included (rules/name-on-screen.mjs)
  const line = (t, b, onColour) =>
    t
      ? say(t, LOOK.caption.ink, {
          bg: onColour ? LOOK.caption.onColour : LOOK.caption.bg,
          size: LOOK.caption.size,
          in: go(b, 0.2, 0.4),
        })
      : '';
  const tag = () =>
    shop(LOOK.tag.ink, {
      style: `background:${LOOK.tag.bg};padding:6px 24px 8px;margin-left:4px`,
    });
  const tagZone = () => ({
    name: 'the tag',
    r: [60, F.label + 94, 60 + wide(BRAND.shopLabel, small()) * 40 + 48, F.label + 148],
  });
  const lineZone = (t) => ({
    name: 'the Thai line',
    r: [
      56,
      F.label - 4,
      56 + wide(t, small()) * LOOK.caption.size + 48,
      F.label - 4 + LOOK.caption.size * 1.5,
    ],
  });

  // ---- pictures ------------------------------------------------------------------------------------------
  const widthOf = (id) =>
    keep.find((i) => i.src.endsWith(`/pictures/${id}-cut.png`))?.naturalWidth ||
    keep.find((i) => i.src.endsWith(`/pictures/${id}.jpg`))?.naturalWidth ||
    1200;
  // the largest scale at which a picture is drawn no larger than its own pixels
  const sharpOf = (id) => (LOOK.sharp * widthOf(id)) / 1200;
  const nailBox = (id) => (Array.isArray(LIB[id]?.nailBox) ? LIB[id].nailBox : null);
  const boxOf = (id) => (Array.isArray(LIB[id]?.box) ? LIB[id].box : [0, 0, 1200, LIB[id].h]);
  // a cut-out stands on the signature colour; one whose cut-out must not stand alone, as its photograph
  const onPanel = (id) => {
    const p = LIB[id];
    return !!p.cut && p.close !== 'photo' && p.finish?.body !== 'FAIL';
  };
  // the opaque rows of a cut-out on its 1200-wide sheet, [y0, y1, x0, x1] each, measured once; the box alone
  // where it cannot be measured
  const shapes = {};
  const shapeOf = (id) => {
    if (shapes[id]) return shapes[id];
    const p = LIB[id],
      b = boxOf(id),
      img = keep.find((i) => i.src.endsWith(`/pictures/${id}-cut.png`));
    let rows = [];
    if (img && p.cut && typeof document !== 'undefined') {
      const W2 = 150,
        H2 = Math.round((W2 * p.h) / 1200),
        s = 1200 / W2,
        cv = document.createElement('canvas');
      cv.width = W2;
      cv.height = H2;
      const g = cv.getContext('2d');
      g.drawImage(img, 0, 0, W2, H2);
      const d = g.getImageData(0, 0, W2, H2).data;
      for (let y = 0; y < H2; y++) {
        let x0 = -1,
          x1 = -1;
        for (let x = 0; x < W2; x++)
          if (d[4 * (y * W2 + x) + 3] > 128) {
            if (x0 < 0) x0 = x;
            x1 = x;
          }
        if (x0 >= 0) rows.push([y * s, (y + 1) * s, x0 * s, (x1 + 1) * s]);
      }
    }
    if (!rows.length) rows = [[b[1], b[3], b[0], b[2]]];
    return (shapes[id] = rows);
  };
  // a sheet point on the screen, the picture drawn at (x, y) round its sheet point `at`, scale k
  const onScreen = (q, sx, sy) => [q.x + (sx - q.at[0]) * q.k, q.y + (sy - q.at[1]) * q.k];
  const rectOn = (q, r) => [...onScreen(q, r[0], r[1]), ...onScreen(q, r[2], r[3])];
  // whether a box of words lies on the opaque part of a cut-out placed as q
  const onBody = (id, q, r) =>
    shapeOf(id).some(([y0, y1, x0, x1]) => meets(r, rectOn(q, [x0, y0, x1, y1])));
  const faceOf = (id, q) => (Array.isArray(LIB[id].face) ? rectOn(q, LIB[id].face) : null);

  // ---- the cover -----------------------------------------------------------------------------------------
  const mastWord = (c) => c.mast || BRAND.end?.word || BRAND.name || '';
  const mastLayout = (c) => {
    const M = LOOK.mast,
      t = mastWord(c),
      f = face(M.weight),
      size = Math.min(M.max, fit(t.toUpperCase(), f, M.width, M.ls)),
      y = F.y0 + (c.issue ? M.top : 0),
      w = wide(t.toUpperCase(), f, M.ls) * size;
    return { t, f, size, x: M.x, y, w, ink: [M.x, y + size * 0.16, M.x + w, y + size * 0.86] };
  };
  // the cover lines' boxes, top to bottom: { kind, t, x, y, size, font, ls, w }
  const linesLayout = (c) => {
    const L = LOOK.lines,
      M = mastLayout(c),
      out = [];
    let y = M.ink[3] + L.gap;
    (c.lines || []).forEach((l, i) => {
      if (i) {
        out.push({ kind: 'rule', x: L.x, y: y + 4, w: L.rule });
        y += 40;
      }
      if (l.big) {
        const f = face(L.big.weight),
          size = Math.min(L.big.size, fit(String(l.big), f, L.width, L.big.ls));
        out.push({
          kind: 'big',
          t: String(l.big),
          x: L.x,
          y,
          size,
          font: f,
          ls: L.big.ls,
          w: wide(String(l.big), f, L.big.ls) * size,
        });
        y += size * 0.86;
      }
      if (l.head)
        for (const t of wrap(
          String(l.head).toUpperCase(),
          face(L.head.weight),
          L.head.size,
          L.width,
        )) {
          const f = face(L.head.weight);
          out.push({
            kind: 'head',
            t,
            x: L.x,
            y,
            size: L.head.size,
            font: f,
            ls: L.head.ls,
            w: wide(t, f, L.head.ls) * L.head.size,
          });
          y += L.head.size * 1.06;
        }
      if (l.body) {
        y += 8;
        for (const t of wrap(l.body, small(L.body.weight), L.body.size, L.width)) {
          out.push({
            kind: 'body',
            t,
            x: L.x,
            y,
            size: L.body.size,
            font: small(L.body.weight),
            ls: 0,
            w: wide(t, small(L.body.weight)) * L.body.size,
          });
          y += L.body.size * L.body.lh;
        }
      }
    });
    return out;
  };
  const flashLayout = (c) => {
    if (!c.flash) return null;
    const d = LOOK.flash.size;
    return { x: F.w - 56 - d, y: F.label - 60 - d, d };
  };
  // the accent word on the cover: under the masthead's end, a little turned
  const coverAccent = (c) => {
    if (!c.accent) return null;
    const M = mastLayout(c),
      s = fmtOf() === 'feed' ? LOOK.accent.feedSize : LOOK.accent.size,
      w = wide(c.accent, accentFace()) * s;
    return { x: Math.min(F.w - 56 - w, M.x + M.w - w), y: M.ink[3] + 40, size: s, w, h: s * 1.3 };
  };
  const coverZones = (c) => {
    // the tag and the Thai line may stand on the sitter's clothes on a cover, never on the face
    const out = [{ ...tagZone(), light: true }];
    if (c.line) out.push({ ...lineZone(c.line), light: true });
    for (const l of linesLayout(c))
      if (l.kind !== 'rule')
        out.push({ name: `the cover line "${l.t}"`, r: inkOf(l.x, l.y, l.w, l.size, l.t) });
    const f = flashLayout(c);
    if (f) out.push({ name: 'the flash', r: [f.x, f.y, f.x + f.d, f.y + f.d] });
    const A = coverAccent(c);
    if (A) out.push({ name: 'the accent word', r: [A.x, A.y, A.x + A.w, A.y + A.h], light: true });
    if (c.issue) {
      const [l, r] = [].concat(c.issue);
      if (l) out.push({ name: 'the issue line', r: [56, F.y0, 56 + kickW(l), F.y0 + 30] });
      if (r)
        out.push({ name: 'the issue line', r: [F.w - 56 - kickW(r), F.y0, F.w - 56, F.y0 + 30] });
    }
    return out;
  };
  // the sitter's place: its head over the masthead's foot, its face at a share `fx` of the frame across, at a size
  // `km` of the least that runs its body off the foot of the frame; scored for words on the face (never), words on
  // the body, a face over the masthead's letters, a face off the frame
  const coverAt = (c, fx, km) => {
    const id = c.pic,
      b = boxOf(id),
      fc = LIB[id].face,
      M = mastLayout(c),
      top = M.ink[1] + (M.ink[3] - M.ink[1]) * LOOK.mast.over,
      k = (km * (F.h + 20 - top)) / (b[3] - b[1]),
      ax = fc ? (fc[0] + fc[2]) / 2 : (b[0] + b[2]) / 2;
    return { id, k, x: fx * F.w, y: top, at: [ax, b[1]], fx, km };
  };
  const coverCost = (c, q) => {
    if (q.k > sharpOf(q.id)) return 1e9;
    let cost = 0;
    const fr = faceOf(q.id, q),
      M = mastLayout(c);
    if (fr) {
      if (fr[0] < 40 || fr[2] > F.w - 40) cost += 1e6;
      // the head may cover the masthead's foot, the face never its letters' upper part
      if (fr[1] < M.ink[1] + (M.ink[3] - M.ink[1]) * LOOK.mast.over) cost += 1e5;
    }
    for (const z of coverZones(c)) {
      if (fr && meets(z.r, fr, 8)) cost += 1e6;
      else if (onBody(q.id, q, z.r)) cost += z.light ? 1 : 10;
    }
    return cost;
  };
  const coverPlaced = (c) => {
    const key = `${fmtOf()}|${c.from}`;
    if (coverPlaced.m[key]) return coverPlaced.m[key];
    const kept = c.place?.[fmtOf()];
    let best = null;
    const tries = kept
      ? [[kept.fx, kept.km]]
      : LOOK.sitter.km.flatMap((km) => LOOK.sitter.fx.map((fx) => [fx, km]));
    for (const [fx, km] of tries) {
      const q = coverAt(c, fx, km),
        n = coverCost(c, q);
      if (!best || n < best.n) best = { q, n };
      if (n === 0) break;
    }
    const { q, n } = best;
    if (n >= 10) {
      const fr = faceOf(q.id, q),
        what = coverZones(c)
          .filter((z) => (fr && meets(z.r, fr, 8)) || (!z.light && onBody(q.id, q, z.r)))
          .map((z) => z.name);
      fault(
        `${where(c)}: ${kept ? "at the template's place" : 'at every place tried'} ${
          n >= 1e9
            ? 'the sitter is drawn larger than its own pixels'
            : n >= 1e5 && !what.length
              ? 'the face covers the masthead or leaves the frame'
              : `the sitter stands under ${[...new Set(what)].join(', ')}`
        }`,
      );
    }
    return (coverPlaced.m[key] = { ...q, kept: { fx: q.fx, km: q.km } });
  };
  coverPlaced.m = {};
  const coverPage = (c, b) => {
    const M = mastLayout(c),
      q = coverPlaced(c),
      // the cover holds still a moment, the sitter already on it a little larger, and settles in
      settle = 1 + 0.04 * (1 - go(b, 0, 1.4, inOut)),
      m = go(b, 0.5, 0.45),
      A = coverAccent(c),
      F2 = flashLayout(c);
    let html = fill(LOOK.paper);
    if (c.issue) {
      const [l, r] = [].concat(c.issue);
      if (l) html += kick(l, 56, F.y0, go(b, 1, 0.4));
      if (r) html += kick(r, F.w - 56, F.y0, go(b, 1, 0.4), { align: 'r' });
    }
    // the masthead drops in behind the sitter
    html += text(M.t, M.x, M.y, M.size, M.f, LOOK.ink, {
      ls: LOOK.mast.ls,
      role: 'headline',
      a: m,
      style: `text-transform:uppercase;transform:scale(${1 + 0.12 * (1 - m)});transform-origin:50% 60%`,
    });
    html += pic(q.id, q.x, q.y, q.k * settle, { at: q.at });
    linesLayout(c).forEach((l, i) => {
      const a = go(b, 1.4 + i * 0.35, 0.35);
      if (l.kind === 'rule') html += box(l.x, l.y, l.w, 3, `background:${LOOK.ink};opacity:${a}`);
      else
        html += text(l.t, l.x, l.y, l.size, l.font, LOOK.ink, {
          ls: l.ls,
          role: l.kind === 'body' ? 'copy' : 'headline',
          a,
          style: `transform:translateY(${(1 - a) * 8}px)`,
        });
    });
    if (A) {
      const a = go(b, Math.min(LOOK.accent.at + 0.6, c.beats * 0.5), 0.35);
      html += text(c.accent, A.x, A.y, A.size, accentFace(), LOOK.ink, {
        role: 'headline',
        a,
        style: `transform:rotate(${LOOK.accent.turn}deg);transform-origin:0 50%`,
      });
    }
    if (F2) {
      const a = go(b, 2.6, 0.35),
        f = c.flash,
        d = F2.d;
      html += box(
        F2.x,
        F2.y,
        d,
        d,
        `border-radius:50%;background:${LOOK.colour};opacity:${a > 0 ? 1 : 0};transform:rotate(${LOOK.flash.turn}deg) scale(${1.2 - 0.2 * a})`,
        (f.top ? text(f.top, d / 2, d * 0.2, 28, small(), LOOK.ink, { align: 'c', a }) : '') +
          text(
            String(f.big),
            d / 2,
            d * 0.36,
            Math.min(70, fit(String(f.big), face(900), d * 0.78, -0.04)),
            face(900),
            LOOK.ink,
            {
              align: 'c',
              ls: -0.04,
              role: 'headline',
              a,
            },
          ) +
          (f.bottom
            ? text(f.bottom, d / 2, d * 0.68, 28, small(), LOOK.ink, { align: 'c', a })
            : ''),
      );
    }
    return html + line(c.line, b, false);
  };

  // ---- an inside spread ----------------------------------------------------------------------------------
  const headLayout = (c) => {
    const feed = fmtOf() === 'feed',
      H = LOOK.headline,
      f = face(H.weight),
      y = F.y0 + (c.kicker ? H.top + 10 : 0) + (feed ? 0 : 0),
      size = Math.min(feed ? H.feedSize : H.size, fit(c.head || ' ', f, H.width, H.ls)),
      w = wide(c.head || '', f, H.ls) * size,
      out = {
        size,
        x: H.x,
        y,
        w,
        f,
        bottom: y + size * (/[gjpqy,]/.test(c.head || '') ? 1.02 : 0.88),
      };
    if (c.accent) {
      const s = feed ? LOOK.accent.feedSize : LOOK.accent.size,
        aw = wide(c.accent, accentFace()) * s,
        room = F.w - 50 - H.x - LOOK.accent.gap - aw,
        sm = Math.min(size, fit(c.head || ' ', f, room, H.ls));
      if (sm >= 0.85 * size) {
        const sw = (w * sm) / size;
        Object.assign(out, { size: sm, w: sw, bottom: y + (out.bottom - y) * (sm / size) });
        out.accent = {
          x: H.x + sw + LOOK.accent.gap,
          y: y + sm * 0.42,
          size: s,
          w: aw,
          h: s * 1.3,
        };
      } else
        out.accent = {
          x: Math.max(H.x, H.x + w - aw),
          y: y + size * 0.92,
          size: s,
          w: aw,
          h: s * 1.3,
        };
      out.bottom = Math.max(out.bottom, out.accent.y + out.accent.h);
    }
    return out;
  };
  // the panel in the signature colour, under the headline; in a story it ends under the tag (the foot stays the
  // paper, rules/story-foot-filled.mjs), in the feed it runs off the foot of the frame
  const panelOf = (c) => {
    const y = headLayout(c).bottom + 34,
      y1 = fmtOf() === 'story' ? F.label + 166 : F.h;
    return { x: LOOK.verso, y, w: F.w - LOOK.verso, h: y1 - y };
  };
  const hasColumn = (c) => !!(c.kicker || c.big || c.unit || c.body);
  const columnLayout = (c) => {
    const P = panelOf(c),
      K = LOOK.column,
      x = P.x + K.x,
      out = [];
    let y = P.y + K.top;
    if (c.kicker) {
      out.push({ kind: 'kick', t: c.kicker, x, y, size: LOOK.kicker.size, w: kickW(c.kicker) });
      y += LOOK.kicker.size + 22;
    }
    if (c.big) {
      const f = face(900),
        size = Math.min(K.big, fit(String(c.big), f, K.width, -0.05));
      out.push({
        kind: 'big',
        t: String(c.big),
        x,
        y,
        size,
        font: f,
        ls: -0.05,
        w: wide(String(c.big), f, -0.05) * size,
      });
      y += size * 0.9;
    }
    if (c.unit) {
      y += 10;
      out.push({ kind: 'kick', t: c.unit, x, y, size: LOOK.kicker.size, w: kickW(c.unit) });
      y += LOOK.kicker.size;
    }
    if (c.body) {
      out.push({ kind: 'rule', x, y: y + 34, w: 64 });
      y += 34 + 3 + 30;
      for (const t of wrap(c.body, small(500), K.body, K.width)) {
        out.push({
          kind: 'body',
          t,
          x,
          y,
          size: K.body,
          font: small(500),
          ls: 0,
          w: wide(t, small(500)) * K.body,
        });
        y += K.body * K.lh;
      }
    }
    return out;
  };
  const spreadZones = (c) => {
    const out = [tagZone()];
    if (c.line) out.push(lineZone(c.line));
    if (c.head) {
      const L = headLayout(c);
      out.push({ name: 'the headline', r: inkOf(L.x, L.y, L.w, L.size, c.head) });
      if (L.accent)
        out.push({
          name: 'the accent word',
          r: [L.accent.x, L.accent.y, L.accent.x + L.accent.w, L.accent.y + L.accent.h],
        });
    }
    for (const l of columnLayout(c))
      if (l.kind !== 'rule')
        out.push({
          name: `the column's "${l.t}"`,
          r: inkOf(l.x, l.y, l.w, l.size, l.t),
          column: true,
        });
    return out;
  };
  // the room the nails may take: right of the column and above the Thai line, a margin in from the panel
  const roomOf = (c) => {
    const P = panelOf(c),
      col = columnLayout(c),
      right = col.length ? Math.max(...col.map((l) => l.x + l.w)) + 40 : P.x + 40,
      foot =
        Math.min(
          ...spreadZones(c)
            .filter((z) => !z.column && z.r[1] > P.y)
            .map((z) => z.r[1]),
          P.y + P.h,
        ) - 24;
    return [right, P.y + 30, P.x + P.w - 30, foot];
  };
  // the sides of a cut-out where the photograph was cut (its box within 6% of the sheet's edge): those edges lie
  // outside the panel, so a straight cut never shows
  const cutSides = (id) => {
    const b = boxOf(id),
      h = LIB[id].h;
    return { l: b[0] < 72, t: b[1] < h * 0.06, r: b[2] > 1128, b: b[3] > h * 0.94 };
  };
  // a cut-out in the panel at zoom z: its nails as large as the room allows (times z), centred in it, then moved
  // as far as hides its cut sides; null when its nails cannot stay in the room
  const handAt = (c, z) => {
    const id = c.pic,
      n = nailBox(id) || boxOf(id),
      P = panelOf(c),
      R = roomOf(c),
      S = cutSides(id),
      k0 =
        LOOK.spread.fill * Math.min((R[2] - R[0]) / (n[2] - n[0]), (R[3] - R[1]) / (n[3] - n[1])),
      k = Math.min(k0 * z * (c.zoom || 1), sharpOf(id)),
      at = c.at || [(n[0] + n[2]) / 2, (n[1] + n[3]) / 2],
      q = { id, k, at, x: (R[0] + R[2]) / 2, y: (R[1] + R[3]) / 2 };
    // the sheet's edges on the screen
    const e = () => rectOn(q, [0, 0, 1200, LIB[id].h]);
    if (S.r && e()[2] < P.x + P.w) q.x += P.x + P.w - e()[2];
    if (S.l && e()[0] > P.x) q.x -= e()[0] - P.x;
    if (S.b && e()[3] < P.y + P.h) q.y += P.y + P.h - e()[3];
    if (S.t && e()[1] > P.y) q.y -= e()[1] - P.y;
    const nails = rectOn(q, n),
      E = e(),
      shows =
        (S.r && E[2] < P.x + P.w - 1) ||
        (S.l && E[0] > P.x + 1) ||
        (S.b && E[3] < P.y + P.h - 1) ||
        (S.t && E[1] > P.y + 1);
    return { ...q, nails, ok: inside(nails, R, LOOK.nailMargin) && !shows, shows };
  };
  // a photograph fills the whole panel (never smaller: z below 1 is taken as 1), its nails moved toward the middle
  // of their room as far as keeps the panel covered
  const photoAt = (c, z) => {
    const id = c.pic,
      P = panelOf(c),
      p = LIB[id],
      kk = Math.max(1, z) * (c.zoom || 1),
      cover = Math.max(P.w / 1200, P.h / p.h),
      k = Math.min(kk * cover, sharpOf(id)),
      n = nailBox(id),
      R = roomOf(c),
      f = c.at || (n ? [(n[0] + n[2]) / 2, (n[1] + n[3]) / 2] : [600, p.h / 2]),
      // the sheet point that stands in the panel's middle, so the focus stands in the room's
      mx = f[0] - ((R[0] + R[2]) / 2 - (P.x + P.w / 2)) / k,
      my = f[1] - ((R[1] + R[3]) / 2 - (P.y + P.h / 2)) / k,
      cx = Math.min(Math.max(mx, P.w / 2 / k), 1200 - P.w / 2 / k),
      cy = Math.min(Math.max(my, P.h / 2 / k), p.h - P.h / 2 / k),
      q = { id, k, at: [cx, cy], x: P.x + P.w / 2, y: P.y + P.h / 2, z: kk, cx, cy },
      nails = n ? rectOn(q, n) : null,
      clear = !nails || spreadZones(c).every((zz) => !meets(zz.r, nails, 4)),
      fills = k >= cover - 1e-9;
    if (!fills)
      fault(
        `${where(c)}: ${id} is too small to fill its panel without being drawn past its own pixels`,
      );
    return {
      ...q,
      nails,
      ok:
        fills &&
        (!nails || inside(nails, [P.x, P.y, P.x + P.w, P.y + P.h], LOOK.nailMargin)) &&
        clear,
    };
  };
  // the picture of a spread as it lands and as it cuts closer: the largest zoom up to `closer` that still keeps the
  // nails in their room; a fault where even the first cannot
  const spreadShot = (c) => {
    const key = `${fmtOf()}|${c.from}`;
    if (spreadShot.m[key]) return spreadShot.m[key];
    const at = onPanel(c.pic) ? handAt : photoAt;
    // the landed shot as near its first size as keeps the nails in their room (1 first, then a step smaller or
    // larger, as far as 0.6 and 1.6)
    let first = null,
      zf = 1;
    const tries = [1];
    for (let d = 0.02; d <= 0.6 + 1e-9; d += 0.02) tries.push(1 - d, 1 + d);
    for (const z of tries.filter((z) => z >= (at === photoAt ? 1 : 0.6) - 1e-9)) {
      const q = at(c, z);
      if (q.ok) {
        [first, zf] = [q, z];
        break;
      }
    }
    if (!first) {
      const q = at(c, 1);
      first = q;
      if (q.shows)
        fault(
          `${where(c)}: the cut edge of ${c.pic} shows inside the panel: choose another picture or set "at"`,
        );
      else
        fault(
          `${where(c)}: a nail of ${c.pic} runs out of its room or under the words: say it shorter, or set "at"/"zoom"`,
        );
    }
    // the closest cut that keeps the nails in their room, at least STEP twice over larger, and a cut half way
    const STEP = 1.08;
    let close = null,
      zc = zf;
    for (let z = zf * LOOK.spread.closer; z >= zf * STEP * STEP - 1e-9; z -= 0.02) {
      const q = at(c, z);
      if (q.ok) {
        [close, zc] = [q, z];
        break;
      }
    }
    const shots = [first];
    if (close) {
      const mid = at(c, Math.sqrt(zf * zc));
      if (mid.ok && mid.k >= first.k * STEP && close.k >= mid.k * STEP) shots.push(mid);
      shots.push(close);
    } else
      for (let z = zf * STEP * STEP; z >= zf * STEP - 1e-9; z -= 0.02) {
        const q = at(c, z);
        if (q.ok) {
          shots.push(q);
          break;
        }
      }
    if (!onPanel(c.pic) && hasColumn(c))
      fault(
        `${where(c)}: a photograph fills its panel: its column of copy would stand on it; say it in the headline and the Thai line`,
      );
    return (spreadShot.m[key] = { first, shots });
  };
  spreadShot.m = {};
  // the beats into a spread at which it cuts closer: one cut at `cut` of the page, two cuts at `cuts`
  const cutsOf = (c, shots) =>
    shots.length > 2
      ? LOOK.spread.cuts.map((x) => c.beats * x)
      : shots.length > 1
        ? [c.beats * LOOK.spread.cut]
        : [];
  const spreadPage = (c, b) => {
    if (!c.pic || !LIB[c.pic]) {
      fault(`spread (${fmtOf()}): a spread needs a picture ("pic")`);
      return fill(LOOK.paper);
    }
    const P = panelOf(c),
      L = headLayout(c),
      S = LOOK.spread,
      { shots } = spreadShot(c),
      // the page cuts closer once, or twice when there is room for two steps (the frame changes every 3.5 s)
      when = cutsOf(c, shots),
      n = when.reduce((a, w) => a + go(b, w, 0.35, inOut), 0),
      i0 = Math.min(Math.floor(n), shots.length - 1),
      i1 = Math.min(i0 + 1, shots.length - 1),
      u = n - Math.floor(n),
      [A, B] = [shots[i0], shots[i1]],
      // a cut-out rises into the panel; then the picture drifts up while it is read
      rise = onPanel(c.pic) ? (1 - go(b, 0.15, S.rise)) * P.h * 0.4 : 0,
      drift = (-S.drift * b) / c.beats,
      k = lerp(A.k, B.k, u),
      ax = lerp(A.at[0], B.at[0], u),
      ay = lerp(A.at[1], B.at[1], u),
      x = lerp(A.x, B.x, u) - P.x,
      y = lerp(A.y, B.y, u) - P.y + rise + drift;
    let html =
      fill(LOOK.paper) +
      box(0, 0, LOOK.verso, F.h, `background:${mix(LOOK.paper, LOOK.ink, 0.05)}`) +
      box(LOOK.verso - 1, 0, 2, F.h, `background:${mix(LOOK.paper, LOOK.ink, 0.3)}`) +
      box(
        P.x,
        P.y,
        P.w,
        P.h,
        `overflow:hidden;background:${LOOK.colour}`,
        pic(c.pic, x, y, k, { at: [ax, ay], photo: !onPanel(c.pic) }),
      );
    if (c.kicker) html += kick(c.kicker, LOOK.headline.x, F.y0, go(b, 0.1, 0.4));
    const hx = go(b, 0.3, 0.4);
    html += text(c.head, L.x, L.y, L.size, L.f, LOOK.ink, {
      ls: LOOK.headline.ls,
      role: 'headline',
      a: hx,
      style: `transform:translateY(${(1 - hx) * 30}px)`,
    });
    if (L.accent) {
      const a = go(b, Math.min(LOOK.accent.at, c.beats * 0.4), 0.35);
      html += text(c.accent, L.accent.x, L.accent.y, L.accent.size, accentFace(), LOOK.ink, {
        role: 'headline',
        a,
        style: `transform:rotate(${LOOK.accent.turn}deg) translateY(${(1 - a) * 20}px);transform-origin:0 50%`,
      });
    }
    columnLayout(c).forEach((l, i) => {
      const a = go(b, 0.9 + i * 0.3, 0.35);
      if (l.kind === 'rule') html += box(l.x, l.y, l.w, 3, `background:${LOOK.ink};opacity:${a}`);
      else if (l.kind === 'kick') html += kick(l.t, l.x, l.y, a);
      else
        html += text(l.t, l.x, l.y, l.size, l.font, LOOK.ink, {
          ls: l.ls,
          role: l.kind === 'big' ? 'headline' : 'copy',
          a,
          style: `transform:translateY(${(1 - a) * 8}px)`,
        });
    });
    // the Thai line stands on the panel where the panel reaches it
    return html + line(c.line, b, F.label - 4 >= P.y && F.label - 4 <= P.y + P.h);
  };

  // ---- the back cover ------------------------------------------------------------------------------------
  const backLayout = (c) => {
    const word = [BRAND.end?.word, BRAND.end?.punch].filter(Boolean).join(' '),
      f = face(800),
      size = Math.min(150, fit(word, f, 960, -0.045)),
      y = F.y0,
      lines = POST.end || BRAND.end?.lines || [],
      ly = y + size * 1.02,
      foot = ly + lines.length * 54 + 10;
    return { word, f, size, y, lines, ly, foot };
  };
  const backPlaced = (c) => {
    const key = `${fmtOf()}|${c.from}`;
    if (backPlaced.m[key]) return backPlaced.m[key];
    const B = backLayout(c),
      id = c.pic,
      b = boxOf(id),
      top = B.foot + 30,
      k = Math.min(
        sharpOf(id),
        Math.max((F.h + 20 - top) / (b[3] - b[1]), (0.86 * F.w) / (b[2] - b[0])),
      ),
      q = { id, k, at: [(b[0] + b[2]) / 2, b[1]], x: F.w / 2, y: top },
      fr = faceOf(id, q);
    if (fr && (fr[0] < 40 || fr[2] > F.w - 40 || fr[3] > F.label - 10))
      fault(`${where(c)}: the portrait's face leaves the frame or comes down to the tag`);
    if (fr && meets(tagZone().r, fr, 8))
      fault(`${where(c)}: the tag stands on the portrait's face`);
    return (backPlaced.m[key] = q);
  };
  backPlaced.m = {};
  const backPage = (c, b) => {
    const B = backLayout(c),
      a = go(b, 0.2, 0.4);
    let html = fill(LOOK.colour);
    if (c.pic && LIB[c.pic]) {
      const q = backPlaced(c);
      html += pic(q.id, q.x, q.y + 40 * (1 - go(b, 0, 1.2, inOut)), q.k, { at: q.at });
    }
    html += text(B.word, F.w / 2, B.y, B.size, B.f, LOOK.ink, {
      align: 'c',
      ls: -0.045,
      role: 'headline',
      a,
      style: `transform:translateY(${(1 - a) * 30}px)`,
    });
    B.lines.forEach((l, i) => {
      html += text(l, F.w / 2, B.ly + i * 54, 38, small(500), LOOK.ink, {
        align: 'c',
        a: go(b, 0.7, 0.5),
      });
    });
    return html;
  };

  // ---- pages and the turns between them ------------------------------------------------------------------
  const page = (s, b) =>
    s.scene === 'cover'
      ? coverPage(s, b)
      : s.scene === 'spread'
        ? spreadPage(s, b)
        : backPage(s, b);
  const sheetOf = (html, style) =>
    `<div style="inset:0;overflow:hidden;backface-visibility:hidden;${style}">${html}</div>`;
  // a page turns over the spine and shows the next one under it, a shade lifting off it; it folds away from the
  // viewer, so nothing on it grows past the frame (rules/nails-in-frame.mjs). To the back cover the whole magazine
  // flips over on the table, lifted a little so neither face grows past the frame either
  const turn = (s, t) => {
    const prev = spans[spans.indexOf(s) - 1],
      old = page(prev, prev.beats - 0.01);
    if (s.scene === 'back') {
      const x = inOut(t / LOOK.flip),
        lift = 1 - 0.14 * Math.sin(Math.PI * x);
      return (
        fill(LOOK.table) +
        (x < 0.5
          ? sheetOf(old, `transform:perspective(4000px) scale(${lift}) rotateY(${x * 180}deg)`)
          : sheetOf(
              page(s, t),
              `transform:perspective(4000px) scale(${lift}) rotateY(${(x - 1) * 180}deg)`,
            ))
      );
    }
    const x = inOut(t / LOOK.turn);
    return (
      sheetOf(page(s, t), '') +
      `<div style="inset:0;background:${LOOK.ink};opacity:${(0.22 * (1 - x)).toFixed(3)}"></div>` +
      sheetOf(
        old,
        `transform-origin:0 50%;transform:perspective(2600px) rotateY(${(92 * x).toFixed(2)}deg);filter:brightness(${(1 - 0.3 * x).toFixed(3)})`,
      )
    );
  };

  // ---- what the look asks of a post ----------------------------------------------------------------------
  if (LOOK.accent.every !== false && !CUT.some((c) => c.accent))
    fault('no scene carries the accent word: the look has one in every piece');
  if (LOOK.caption.every !== false)
    for (const c of CUT.filter(
      (c) => ['cover', 'spread'].includes(c.scene) && !String(c.line || '').trim(),
    ))
      fault(
        `${c.scene} "${c.head || c.pic || ''}": no Thai line: every cover and spread carries one in its box`,
      );
  // the back cover says the place and LINE and nothing else (engine/rules/address-in-sign.mjs)
  for (const c of CUT.filter((c) => c.scene === 'back' && c.line))
    fault(
      `the back cover carries no Thai line ("${c.line}"): say it on a spread, or in the caption`,
    );
  for (const c of CUT.filter((c) => c.scene === 'spread' && !c.head))
    fault(
      `a spread has no headline${c.pic ? ` ("${c.pic}")` : ''}: its panel is laid out under one`,
    );
  for (const c of CUT.filter((c) => c.scene === 'cover' && (!c.pic || !LIB[c.pic]?.cut)))
    fault(`the cover needs a cut-out person in "pic"${c.pic ? `: ${c.pic} is not cut out` : ''}`);
  for (const c of CUT.filter((c) => !['cover', 'spread', 'back'].includes(c.scene)))
    fault(`no scene "${c.scene}" in the cover world: cover, spread or back`);
  for (const c of CUT)
    for (const id of [c.pic].filter(Boolean))
      if (!LIB[id]) fault(`no picture "${id}" in the library`);

  const at = (b) => spans.find((s) => b < s.to) || spans[spans.length - 1];
  return {
    faults,
    push: false,
    // where each cover's sitter stands in this size of frame, for a template to keep (template.mjs lock)
    places: () =>
      spans.map((s) => (s.scene === 'cover' && s.pic && LIB[s.pic] ? coverPlaced(s).kept : null)),
    google: [],
    faces: [[`400 100px '${BRAND.fonts?.accent || 'Rock Salt'}'`, 'Ag8']],
    pictures: [...new Set(CUT.map((c) => c.pic).filter((id) => id && LIB[id]))],
    scenes: spans.map((s) => [s.beats, s.from, s.to]),
    // a story of the cover, two of a spread (landed, and cut closer), one of the back cover
    // (a photograph fills its panel and seldom has room to cut closer: one of it)
    keys: spans.flatMap((s) =>
      s.scene === 'spread'
        ? s.pic && LIB[s.pic] && !onPanel(s.pic)
          ? [s.to - 0.4]
          : [s.from + s.beats * LOOK.spread.cuts[0] - 0.3, s.to - 0.4]
        : s.scene === 'back'
          ? [s.from + s.beats * 0.85]
          : [s.to - 0.4],
    ),
    // a feed picture of the cover and of every spread
    feed: spans.filter((s) => s.scene !== 'back').map((s) => s.to - 0.4),
    parts: {
      LOOK,
      wrap,
      shapeOf,
      onBody,
      mastLayout,
      linesLayout,
      coverZones,
      coverAt,
      coverCost,
      coverPlaced,
      headLayout,
      panelOf,
      columnLayout,
      spreadZones,
      roomOf,
      cutSides,
      handAt,
      photoAt,
      spreadShot,
      cutsOf,
      backLayout,
      backPlaced,
    },
    draw(b) {
      const s = at(b),
        t = b - s.from,
        i = spans.indexOf(s),
        moving = i > 0 && t < (s.scene === 'back' ? LOOK.flip : LOOK.turn);
      return (moving ? turn(s, t) : page(s, t)) + tag();
    },
  };
})();
