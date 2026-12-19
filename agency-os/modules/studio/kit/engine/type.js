// The house world `type` (Type Beat, ตัวอักษรเต้นตามจังหวะ; chosen by the founder on 19 Dec 2026): kinetic type set
// edge to edge in the brand's headline face, the shop's own photograph shown through a word or a window, on grounds
// of the brand's colours. Every move is smooth and eased: a ground rises over the last page, each line rises into
// place on its beat, the window opens from its middle and its picture comes slowly closer.
//
// post.cut: [{ scene, beats, ... }]
//   mask:  { pic, head, under?, accent?, line?, ground?, at?, zoom? }  `head` filled with the photograph, edge to
//          edge; `under` a solid line under it; `accent` a word in the accent face, turned a little
//   words: { pic?, over?, head, accent?, line?, ground?, at?, zoom? }   a window of the photograph across the frame
//          (with `pic`), then `over` in the light weight and `head` in the heavy one, each edge to edge
//   sign:  {}                                                          the brand's word and punch, its lines, and its
//          contact line on a bar of the signature colour
// ground: paper | signature | ink (the brand's colours); unset, the pages take signature, ink and paper in turn.
// A price stands in `head`, where the house's checks of what a price buys read it. Each line is set to the frame's
// width by its advance (the box the stage measures) and stacked by its measured ink (letter-spacing added by hand:
// canvas leaves it out) and by the stage's box, so no two lines touch; a word filled with a photograph is padded so
// its overhanging letters (A, Y) are not clipped. What cannot be set cleanly is a fault: a line too long to stand
// large, a nail out of the window, a picture past its own pixels, a photograph that melts into the ground inside its
// word, a price beside a found picture of nails.
W.type = (() => {
  const LOOK = {
    side: 40, // every line runs from here to the frame's width less this
    gap: { story: 28, feed: 20 }, // between two stacked lines, ink to ink
    heavy: 900,
    light: 400,
    ls: -0.02,
    cap: { story: 440, feed: 340 }, // the largest a fitted line may be set
    least: 72, // a line that fits only below this is too long to stand large: a fault
    accent: { story: 120, feed: 96 },
    window: { story: [420, 860], feed: [380, 640] }, // the least and most height of the window
    pad: 80, // room round a filled word so its overhanging letters stay whole
    turn: 0.5, // beats a ground takes to rise over the page before
    lead: 0.15, // beats after the turn before the first line rises
    stagger: 0.75, // beats between two lines rising
    rise: 0.5, // beats a line takes to rise
    tilt: 5, // degrees the accent word is turned
    grow: 0.03, // a window's picture comes this much closer per beat, up to `most`
    most: 0.25,
    sharp: 0.97, // the largest a picture is drawn, as a share of its own pixels
    nailMargin: 16,
    melt: 60, // RGB distance under which a box, or a filled word's photograph, melts into its ground
    stands: 0.85, // the share of a filled word's photograph that must stand apart from the ground
    caption: { size: 46, bg: '#ffffff', ink: '#000000', alt: null },
    tag: { bg: '#000000', ink: '#ffffff', alt: null },
  };
  const merge = (from) => {
    for (const [k, v] of Object.entries(from || {}))
      LOOK[k] = v && typeof v === 'object' && !Array.isArray(v) ? { ...LOOK[k], ...v } : v;
  };
  // the brand's caption and tag (look.scenes), then anything the brand sets for this world (look.type)
  const S = BRAND.look?.scenes || {};
  merge({ caption: S.caption, tag: S.tag, ...(S.sharp ? { sharp: S.sharp } : {}) });
  merge(BRAND.look?.type);
  const C = BRAND.colours || {};
  const PAL = {
    paper: C.paper || '#ffffff',
    signature: C.signature || S.ground || '#dddddd',
    ink: C.ink || '#000000',
  };
  const CUT = POST.cut || [];
  const faults = [];
  const fault = (m) => {
    if (!faults.includes(m)) faults.push(m);
  };
  const fmt = () => (F.h > F.w * 1.5 ? 'story' : 'feed');
  const by = (o) => (o && typeof o === 'object' && !Array.isArray(o) ? (o[fmt()] ?? o.story) : o);

  // colours: contrast by WCAG luminance, melting by plain RGB distance
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const lumOf = (h) =>
    rgb(h)
      .map((v) => {
        v /= 255;
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      })
      .reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
  const contrast = (a, b) => {
    const [x, y] = [lumOf(a), lumOf(b)];
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  };
  const dist = (a, b) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0);
  const hex = (g) => PAL[g] || g || PAL.paper;
  // the brand's ink or paper, whichever reads best on a ground; the signature colour for an accent where it reads
  const inkOn = (g) =>
    contrast(hex(g), PAL.ink) >= contrast(hex(g), PAL.paper) ? PAL.ink : PAL.paper;
  const accentOn = (g) => (contrast(hex(g), PAL.signature) >= 4.5 ? PAL.signature : inkOn(g));
  // the first box ({ bg, ink }) that does not melt into the ground
  const boxOn = (g, list) => list.find((c) => dist(rgb(c.bg), rgb(hex(g))) >= LOOK.melt) || list[0];

  // ink, measured: canvas ink boxes leave out letter-spacing, so it is added by hand (Type Beat sample, 19 Dec)
  let RULER = null;
  const inkOf = (t, weight, family, size, ls = 0) => {
    RULER = RULER || document.createElement('canvas').getContext('2d');
    RULER.font = `${weight} ${size}px '${family}'`;
    const q = RULER.measureText(t),
      n = [...t].length;
    return {
      l: q.actualBoundingBoxLeft,
      r: q.actualBoundingBoxRight + (n - 1) * ls * size,
      a: q.actualBoundingBoxAscent,
      d: q.actualBoundingBoxDescent,
      fa: q.fontBoundingBoxAscent,
      fd: q.fontBoundingBoxDescent,
    };
  };
  const face = (w, family) => `${w} 1px '${family}'`;
  // a line's advance (the box the stage measures) at one pixel of size
  const advance = (t, w, family, ls = 0) => wide(t, face(w, family), ls);
  const head = () => FACE().headline;
  const accentFace = () => BRAND.fonts?.accent || 'Rock Salt';
  const small = (w = 600) => `${w} 1px ${SMALL()}`;
  const W2 = () => F.w - 2 * LOOK.side;
  const TILT = () => Math.sin((LOOK.tilt * Math.PI) / 180);

  // pictures
  const widthOf = (id) =>
    keep.find((i) => i.src.endsWith(`/pictures/${id}.jpg`))?.naturalWidth || 1200;
  const sharpOf = (id) => (LOOK.sharp * widthOf(id)) / 1200;
  // the box round every painted nail on the 1200-wide sheet (a whole photograph shares its cut-out's)
  const nailBox = (id) => {
    const p = LIB[id] || {},
      n = p.nailBox || LIB[p.wholeOf]?.nailBox;
    return Array.isArray(n) ? n : null;
  };
  const onFrame = (b, ax, ay, x, y, k) => ({
    x: x + (b[0] - ax) * k,
    y: y + (b[1] - ay) * k,
    w: (b[2] - b[0]) * k,
    h: (b[3] - b[1]) * k,
  });
  const inside = (o, R) =>
    o.x >= R.x - 0.5 &&
    o.y >= R.y - 0.5 &&
    o.x + o.w <= R.x + R.w + 0.5 &&
    o.y + o.h <= R.y + R.h + 0.5;

  // the sheet, read once
  const ORDER = ['signature', 'ink', 'paper'];
  const SCENES = ['mask', 'words', 'sign'];
  let at = 0,
    turnI = 0;
  const spans = CUT.map((c, i) => {
    const s = { ...c, i, from: at, to: at + c.beats };
    at += c.beats;
    s.g = c.ground || (c.scene === 'sign' ? 'paper' : ORDER[turnI++ % ORDER.length]);
    return s;
  });
  const prices = (t) => String(t || '').match(/\d[\d,]{2,}/g) || [];
  spans.forEach((s) => {
    const where = `page ${s.i + 1}`;
    if (!SCENES.includes(s.scene))
      fault(`${where}: no scene "${s.scene}" in type (${SCENES.join(', ')})`);
    if (!(s.beats > 0)) fault(`${where}: a scene needs beats`);
    if (s.scene === 'mask' && (!s.head || !LIB[s.pic]))
      fault(`${where}: a mask needs its word (head) and a photograph (pic)`);
    if (s.scene === 'words' && !s.head) fault(`${where}: a words page needs its head`);
    if (s.scene === 'words' && s.pic && !LIB[s.pic]) fault(`${where}: no picture "${s.pic}"`);
    if (s.ground && !PAL[s.ground])
      fault(`${where}: no ground "${s.ground}" (paper, signature or ink)`);
    for (const k of ['over', 'under', 'accent'])
      if (prices(s[k]).length)
        fault(
          `${where}: the price ${prices(s[k]).join(', ')} stands in ${k}: a price stands in head`,
        );
    // beside a price: never a found picture of nails, never the shop's set of another price
    const P = prices(s.head),
      p = LIB[s.pic];
    if (!P.length || !p) return;
    if (
      p.kind === 'stock' &&
      (nailBox(s.pic) || p.nails === true || p.nailPx > 0) &&
      !['hidden', 'gloved'].includes(p.nails)
    )
      fault(
        `${where}: ${s.pic} is a found picture of nails beside the price ${P.join(', ')}: it would read as the shop's work at that price`,
      );
    const own = BRAND.facts?.[String(p.price || '').match(/\(([\w-]+)\)/)?.[1]]?.numbers;
    if (own)
      for (const x of P.filter((x) => !own.includes(x)))
        fault(
          `${where}: ${s.pic} is the ${own.join(' / ')} set (library price); it never stands beside ${x}`,
        );
  });

  // the band the words stand in: from the format's top, over the caption
  const band = () => {
    const top = F.y0,
      bottom = F.label - 4 - by(LOOK.gap) * 1.5;
    return { top, bottom, h: bottom - top };
  };
  // the lines of a page from the top, each set to the frame's width by its advance (capped)
  const linesOf = (s) => {
    const L =
      s.scene === 'mask'
        ? [
            { t: s.head, w: LOOK.heavy, mask: true },
            ...(s.under ? [{ t: s.under, w: LOOK.heavy }] : []),
          ]
        : s.scene === 'words'
          ? [...(s.over ? [{ t: s.over, w: LOOK.light }] : []), { t: s.head, w: LOOK.heavy }]
          : [];
    // a line the sheet left out (a fault already) is not set
    const out = L.filter((l) => l.t).map((l) => ({
      ...l,
      size: Math.min(by(LOOK.cap), Math.floor(W2() / advance(l.t, l.w, head(), LOOK.ls))),
    }));
    if (s.accent)
      out.push({
        t: s.accent,
        w: 400,
        accent: true,
        size: Math.min(
          by(LOOK.accent),
          Math.floor((W2() * 0.9) / advance(s.accent, 400, accentFace())),
        ),
      });
    return out;
  };
  // lines stacked from `top`: each by its ink (a gap between inks) and by the stage's box (stage.js seen, seen.mjs:
  // the middle three fifths of a span's box stand for its ink, and a turned word's box grows by its tilt)
  const stack = (L, top, gap, f = 1) => {
    let ink = null,
      mid = null,
      out = [];
    for (const l of L) {
      const size = Math.floor(l.size * f),
        family = l.accent ? accentFace() : head(),
        q = inkOf(l.t, l.w, family, size, l.accent ? 0 : LOOK.ls),
        turn = l.accent ? (advance(l.t, l.w, family) * size * TILT()) / 2 : 0,
        lift = q.fa - 0.2 * (q.fa + q.fd);
      const base = ink === null ? top + q.a : Math.max(ink + gap + q.a, mid + 4 + turn + lift);
      out.push({ ...l, size, family, q, base, turn });
      ink = base + q.d;
      mid = base - q.fa + 0.8 * (q.fa + q.fd) + turn;
    }
    return { lines: out, bottom: ink ?? top };
  };
  // the page laid out: the window (if any) at the top, then the lines; shrunk together until they fit the band
  const layout = (s) => {
    const B = band(),
      gap = by(LOOK.gap),
      [wMin, wMax] = by(LOOK.window),
      L = linesOf(s),
      win = s.scene === 'words' && s.pic && LIB[s.pic];
    let f = 1,
      st = stack(L, 0, gap, f);
    const room = () => B.h - st.bottom - (win ? gap : 0);
    while (f > 0.5 && room() < (win ? wMin : 0)) st = stack(L, 0, gap, (f -= 0.02));
    if (room() < (win ? wMin : 0))
      fault(`page ${s.i + 1} (${fmt()}): its lines do not fit the frame: fewer letters`);
    for (const l of st.lines)
      if (!l.accent && l.size < LOOK.least)
        fault(`page ${s.i + 1}: "${l.t}" is too long to stand large: fewer letters`);
    const wh = win ? cl(room(), wMin, wMax) : 0,
      top = win ? B.top + wh + gap : B.top + (B.h - st.bottom) / 2;
    return {
      win: win ? { x: LOOK.side, y: B.top, w: W2(), h: wh } : null,
      lines: stack(L, top, gap, f).lines,
    };
  };
  // where a line stands: the element's left and top for the stage's text(), and its ink box
  const placeOf = (l) => {
    const adv = advance(l.t, l.w, l.family, l.accent ? 0 : LOOK.ls) * l.size,
      // a turned word keeps its turned corners inside the frame
      left = l.accent ? F.w - LOOK.side - adv - ((l.q.fa + l.q.fd) / 2) * TILT() - 2 : LOOK.side;
    return {
      left,
      top: l.base - ((l.size - (l.q.fa + l.q.fd)) / 2 + l.q.fa),
      adv,
      ink: { x: left - l.q.l, y: l.base - l.q.a, w: l.q.l + l.q.r, h: l.q.a + l.q.d },
    };
  };
  // a photograph framed in a box: on its nails (or its focus), never past its own pixels; with `nails`, every nail
  // inside the box
  const frame = (s, R, where, nails = true) => {
    const p = LIB[s.pic],
      cover = Math.max(R.w / 1200, R.h / p.h),
      top = sharpOf(s.pic),
      n = nails ? nailBox(s.pic) : null,
      mg = LOOK.nailMargin,
      kept = s.place?.[fmt()];
    if (cover > top)
      fault(
        `${where}: ${s.pic} is too small for its box: it would be enlarged ${((cover / top) * LOOK.sharp).toFixed(2)} times`,
      );
    const room = n
      ? Math.min((R.w - 2 * mg) / (n[2] - n[0]), (R.h - 2 * mg) / (n[3] - n[1]))
      : Infinity;
    if (n && room < cover)
      fault(
        `${where}: the nails of ${s.pic} do not fit in the window: a shorter line, or another picture`,
      );
    const most = Math.max(cover, Math.min(top, room)),
      k0 = Math.max(cover, Math.min(kept?.k ?? cover * (s.zoom || 1), most)),
      k1 = Math.max(k0, Math.min(k0 * (1 + Math.min(LOOK.most, LOOK.grow * s.beats)), most));
    let [cx, cy] =
      kept?.at ||
      s.at ||
      (nailBox(s.pic)
        ? [(nailBox(s.pic)[0] + nailBox(s.pic)[2]) / 2, (nailBox(s.pic)[1] + nailBox(s.pic)[3]) / 2]
        : [600, p.h / 2]);
    if (n) {
      const hw = R.w / 2 / k1,
        hh = R.h / 2 / k1;
      cx = cl(cx, n[2] + mg / k1 - hw, n[0] - mg / k1 + hw);
      cy = cl(cy, n[3] + mg / k1 - hh, n[1] - mg / k1 + hh);
    }
    const centre = (k) => [
      cl(cx, R.w / 2 / k, 1200 - R.w / 2 / k),
      cl(cy, R.h / 2 / k, p.h - R.h / 2 / k),
    ];
    if (n)
      for (const k of [k0, k1]) {
        const [x, y] = centre(k);
        if (
          !inside(onFrame(n, x, y, R.x + R.w / 2, R.y + R.h / 2, k), {
            x: R.x + mg - 1,
            y: R.y + mg - 1,
            w: R.w - 2 * mg + 2,
            h: R.h - 2 * mg + 2,
          })
        )
          fault(`${where}: a nail of ${s.pic} runs out of the window`);
      }
    return {
      k0,
      k1,
      cover,
      centre,
      kept: { at: [Math.round(cx), Math.round(cy)], k: +k0.toFixed(4) },
    };
  };
  // the share of a part of a photograph that stands apart from the ground (not within LOOK.melt of its colour)
  const standsApart = (id, sx, sy, sw, sh, g) => {
    const img = keep.find((i) => i.src.endsWith(`/pictures/${id}.jpg`));
    if (!img) return 1;
    const u = img.naturalWidth / 1200,
      cw = 96,
      ch = Math.max(8, Math.round((cw * sh) / sw)),
      cv = document.createElement('canvas');
    cv.width = cw;
    cv.height = ch;
    const x = cv.getContext('2d');
    x.drawImage(img, sx * u, sy * u, sw * u, sh * u, 0, 0, cw, ch);
    const d = x.getImageData(0, 0, cw, ch).data,
      G = rgb(hex(g));
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (dist([d[i], d[i + 1], d[i + 2]], G) > LOOK.melt) n++;
    return n / (cw * ch);
  };
  const stood = {};
  // a word filled with the photograph, in a padded box so its overhanging letters stay whole. The stage's test of a
  // word's colour cannot read a photograph (data-loose), so the world checks it: inside the safe area, and enough of
  // the photograph inside it apart from the ground
  const maskLine = (s, l, b, e) => {
    const p = placeOf(l),
      I = p.ink,
      where = `page ${s.i + 1} (${fmt()})`,
      q = frame(s, I, where, false),
      k = lerp(q.k0, q.k1, cl((b - s.from) / s.beats)),
      [cx, cy] = q.centre(k),
      sx0 = cx - I.w / 2 / k,
      sy0 = cy - I.h / 2 / k,
      left = p.left - LOOK.pad,
      tag = `${s.i}|${fmt()}`;
    if (p.left < 40 || p.left + p.adv > F.w - 40 || I.y < F.safe[0] || I.y + I.h > F.safe[1])
      fault(`${where}: "${l.t}" leaves the safe area`);
    if (!(tag in stood)) {
      stood[tag] = standsApart(s.pic, sx0, sy0, I.w / k, I.h / k, s.g);
      if (stood[tag] < LOOK.stands)
        fault(
          `${where}: only ${Math.round(stood[tag] * 100)}% of ${s.pic} inside "${l.t}" stands apart from the ground: another picture or ground`,
        );
    }
    return text(l.t, left, p.top, l.size, face(l.w, head()), inkOn(s.g), {
      role: 'headline',
      ls: LOOK.ls,
      a: e,
      style:
        `padding:0 ${LOOK.pad}px;background:url(../pictures/${s.pic}.jpg) ${I.x - sx0 * k - left}px ${I.y - sy0 * k - p.top}px / ${1200 * k}px auto no-repeat;` +
        `-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;transform:translateY(${(1 - e) * 0.3 * l.size}px)`,
    }).replace('<div class="t"', '<div class="t" data-loose');
  };
  // a solid line rising into place; the accent turned and wiped on as if written
  const solidLine = (l, g, e) => {
    const p = placeOf(l);
    return text(
      l.t,
      p.left,
      p.top,
      l.size,
      face(l.w, l.family),
      l.accent ? accentOn(g) : inkOn(g),
      {
        role: 'headline',
        ls: l.accent ? 0 : LOOK.ls,
        a: l.accent ? (e > 0.05 ? 1 : 0) : e,
        style: l.accent
          ? `transform:rotate(${-LOOK.tilt}deg);transform-origin:100% 50%;clip-path:inset(-40% ${(1 - e) * 100}% -40% -10%)`
          : `transform:translateY(${(1 - e) * 0.3 * l.size}px)`,
      },
    );
  };
  const rises = (s, i) => s.from + (s.i ? LOOK.turn : 0) + LOOK.lead + i * LOOK.stagger;
  const content = (s, b) => {
    const P = layout(s);
    let html = '',
      i = 0;
    if (P.win) {
      const R = P.win,
        e = go(b, rises(s, i++), LOOK.rise * 1.4, inOut),
        q = frame(s, R, `page ${s.i + 1} (${fmt()})`),
        k = lerp(q.k0, q.k1, cl((b - s.from) / s.beats)),
        [cx, cy] = q.centre(k),
        open = ((1 - e) * R.h) / 2;
      if (e > 0)
        html += `<div style="inset:0;clip-path:inset(${R.y + open}px ${F.w - R.x - R.w}px ${F.h - R.y - R.h + open}px ${R.x}px)">${photo(s.pic, R.x, R.y, R.w, R.h, { cx, cy, k: k / q.cover })}</div>`;
    }
    for (const l of P.lines) {
      const e = go(b, rises(s, i++), LOOK.rise * (l.accent ? 1.6 : 1), inOut);
      if (e > 0) html += l.mask ? maskLine(s, l, b, e) : solidLine(l, s.g, e);
    }
    return html;
  };
  // the caption and the tag in the house place, each box in the colour that does not melt into the ground
  // during a turn the tag stands on the page before until the rising ground passes it
  const caption = (s, b, under = s.g) => {
    const cb = boxOn(s.g, [
        { bg: LOOK.caption.bg, ink: LOOK.caption.ink },
        { bg: LOOK.caption.alt || LOOK.caption.bg, ink: LOOK.caption.ink },
      ]),
      tb = boxOn(under, [
        { bg: LOOK.tag.bg, ink: LOOK.tag.ink },
        { bg: LOOK.tag.alt?.bg || LOOK.tag.bg, ink: LOOK.tag.alt?.ink || LOOK.tag.ink },
      ]);
    return (
      (s.line && s.scene !== 'sign'
        ? say(s.line, cb.ink, {
            bg: cb.bg,
            size: LOOK.caption.size,
            in: go(b, rises(s, 0) + 0.1, 0.4),
          })
        : '') +
      '<!--tag-->' +
      shop(tb.ink, { style: `background:${tb.bg};padding:6px 24px 8px;margin-left:4px` })
    );
  };
  // the sign: the brand's word in the light weight and its punch in the heavy one, edge to edge; its lines; its
  // contact line on a bar of the signature colour
  const signContent = (s, b) => {
    const words = [
        [BRAND.end?.word || BRAND.name, LOOK.light],
        [BRAND.end?.punch, LOOK.heavy],
      ].filter(([w]) => w),
      lines = POST.end || BRAND.end?.lines || [],
      lz = Math.round(by(LOOK.accent) * 0.4),
      gap = by(LOOK.gap),
      B = band(),
      ink = inkOn(s.g),
      contact = BRAND.contact ? new RegExp(`^${BRAND.contact}\\s*:?\\s*`) : null,
      size = Math.min(
        by(LOOK.cap),
        ...words.map(([w, wt]) => Math.floor(W2() / advance(w, wt, head(), LOOK.ls))),
      ),
      L = words.map(([t, w]) => ({ t, w, size }));
    let f = 1,
      st = stack(L, 0, gap);
    const below = lines.length * lz * 2.2;
    while (st.bottom + gap + below > B.h && f > 0.5) st = stack(L, 0, gap, (f -= 0.02));
    const top = B.top + (B.h - st.bottom - gap - below) / 2,
      set = stack(L, top, gap, f).lines,
      step = LOOK.stagger * 0.6;
    let html = '',
      i = 0,
      y = top + st.bottom + gap * 1.5;
    for (const l of set) {
      const e = go(b, s.from + LOOK.turn + LOOK.lead + step * i++, LOOK.rise, inOut);
      if (e > 0) html += solidLine(l, s.g, e);
    }
    for (const l of lines) {
      const e = go(b, s.from + LOOK.turn + LOOK.lead + step * i++, LOOK.rise, inOut),
        bar = contact && contact.test(l),
        h = lz * 1.9;
      if (e > 0 && bar)
        html +=
          box(LOOK.side, y, W2() * e, h, `background:${PAL.signature}`) +
          text(
            BRAND.contact,
            LOOK.side + 24,
            y + (h - lz * 1.2) / 2,
            Math.round(lz * 1.2),
            face(800, head()),
            inkOn('signature'),
            { a: e },
          ) +
          text(
            l.replace(contact, ''),
            F.w - LOOK.side - 24,
            y + (h - lz) / 2,
            lz,
            small(600),
            inkOn('signature'),
            { align: 'r', a: e },
          );
      else if (e > 0) html += text(l, LOOK.side, y + (h - lz) / 2, lz, small(500), ink, { a: e });
      y += lz * 2.2;
    }
    return html;
  };
  // a page at beat b: the page before stays under the ground that rises over it (on a ground of the same colour it
  // fades instead), then this page's own lines; the tag stays on top throughout
  const scene = (s, b, deep = 0) => {
    const prev = spans[s.i - 1],
      e = s.i ? go(b, s.from, LOOK.turn, inOut) : 1,
      same = prev && prev.g === s.g,
      top = same ? 0 : (1 - e) * F.h;
    const ground = `<div style="left:0;top:${top}px;width:${F.w}px;height:${F.h}px;background:${hex(s.g)}"></div>`;
    let html = same ? ground : '';
    if (prev && e < 1 && deep < 1) {
      const old = scene(prev, prev.to - 0.001, deep + 1).split('<!--tag-->')[0];
      html += same ? `<div style="inset:0;opacity:${1 - e}">${old}</div>` : old;
    }
    if (!same) html += ground;
    html += s.scene === 'sign' ? signContent(s, b) : content(s, b);
    const tagY = F.label + 100;
    return html + caption(s, b, prev && !same && top > tagY ? prev.g : s.g);
  };
  return {
    faults,
    // for a template to keep: the crop of every window and filled word, by page
    places: () =>
      spans.map((s) => {
        if (!LIB[s.pic] || (s.scene !== 'words' && s.scene !== 'mask')) return null;
        const P = layout(s),
          R = s.scene === 'words' ? P.win : P.lines[0] && placeOf(P.lines[0]).ink;
        return R ? frame(s, R, `page ${s.i + 1} (${fmt()})`, s.scene === 'words').kept : null;
      }),
    google: [],
    faces: [
      [`${LOOK.heavy} 100px '${FACE().headline}'`, 'Ag8'],
      [`${LOOK.light} 100px '${FACE().headline}'`, 'Ag8'],
      [`400 100px '${BRAND.fonts?.accent || 'Rock Salt'}'`, 'Ag8'],
    ],
    pictures: [...new Set(CUT.map((c) => c.pic).filter((p) => p && LIB[p]))],
    // the window's picture comes closer on its own (LOOK.grow): the stage's push-in would add to it
    push: false,
    scenes: spans.map((s) => [s.beats, s.from, s.to]),
    // a story of every page once its lines are in, a page of two lines or more also once its first is in (a teaser:
    // the filled word alone, or the window with its light line before the price lands), and the sign
    keys: spans.flatMap((s) => {
      if (s.scene === 'sign') return [s.from + s.beats * 0.85];
      const win = s.scene === 'words' && s.pic ? 1 : 0,
        end = s.from + s.beats * (win ? 0.9 : 0.88);
      return linesOf(s).length >= 2 ? [rises(s, win) + LOOK.rise + 0.05, end] : [end];
    }),
    // the feed: every page with a window (the picture holds the feed), else every page before the sign
    feed: (() => {
      const win = spans.filter((s) => s.scene === 'words' && s.pic);
      return (win.length ? win : spans.filter((s) => s.scene !== 'sign')).map(
        (s) => s.from + s.beats * 0.9,
      );
    })(),
    draw(b) {
      const s = spans.find((x) => b < x.to) || spans[spans.length - 1];
      return s ? scene(s, b) : fill(PAL.paper);
    },
    // the parts, for the tests
    parts: {
      LOOK,
      PAL,
      spans,
      inkOf,
      advance,
      inkOn,
      accentOn,
      boxOn,
      contrast,
      band,
      linesOf,
      stack,
      layout,
      placeOf,
      frame,
      standsApart,
      nailBox,
      prices,
    },
  };
})();
