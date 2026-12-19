// The house world `pinboard` (Photo Pinboard, the founder's pick of 19 Dec 2026): instant prints of the shop's own
// work dropped onto cream paper and taped down, the price written on the print's white foot, a pen arrow drawn to
// it. Cut from the post's `cut` like `cut`; the brand's look (brand.json colours, fonts, shopLabel, end;
// `look.pinboard` key by key) sets every colour and face.
//
// post.cut: [{ scene, beats, ... }]
//   drop:  { prints: [{ pic, at?, note? }] (1 to 3), head, accent?, line }   the prints fall in one by one, taped down
//   offer: { pic, at?, zoom?, head?, price?, unit?, accent?, line }         the square print lands, the price on its
//          foot; the prints before it move aside; half way it cuts closer and the print turns
//   close: { pic, at?, zoom?, line }                                        one print lifted close to the lens
//   sign:  {}                                                               a taped card with the brand's lines
// Every print keeps every nail of its picture (library `nailBox`) inside its photograph and never draws the
// picture past its own pixels. `at` is the point of the picture a print looks at. `note` is print on the foot of a
// small print (short, no digits). `place` ({ feed, story }, from `film.mjs --places`) keeps a print where a
// template had it.
W.pinboard = (() => {
  const LOOK = {
    paper: BRAND.colours?.paper || '#f7f3ee',
    ink: BRAND.colours?.ink || '#000000',
    signature: BRAND.colours?.signature || '#89ddfa',
    print: '#fdfdfc',
    headline: { weight: 800, size: 170, width: 950 },
    accent: { size: 64, every: true },
    caption: { size: 46, bg: null, ink: null, every: true },
    tag: { bg: null, ink: '#ffffff' },
    closer: 1.2,
    cutAt: 0.5,
    turn: 6, // degrees a print turns as it cuts closer
    sharp: 0.97,
    nailMargin: 16,
    push: 1.03,
    noteMax: 16, // letters a note on a print may have
    drop: 1, // the fewest beats between prints falling in
  };
  for (const [k, v] of Object.entries(BRAND.look?.pinboard || {}))
    LOOK[k] = v && typeof v === 'object' && !Array.isArray(v) ? { ...LOOK[k], ...v } : v;
  const CAP = { bg: LOOK.caption.bg || LOOK.signature, ink: LOOK.caption.ink || LOOK.ink },
    TAG = { bg: LOOK.tag.bg || LOOK.ink, ink: LOOK.tag.ink };
  const CUT = POST.cut || [];
  const fmt = () => (F.h > 1500 ? 'story' : 'feed');
  const headFace = () => `${LOOK.headline.weight} 1px '${FACE().headline}'`;
  const accentFace = () => `400 1px '${BRAND.fonts?.accent || 'Rock Salt'}'`;
  const faults = [],
    fault = (m) => faults.includes(m) || faults.push(m);
  let at = 0;
  const spans = CUT.map((c, i) => {
    const s = { ...c, i, from: at, to: at + c.beats, before: CUT[i - 1] };
    at += c.beats;
    return s;
  });
  const SCENES = ['drop', 'offer', 'close', 'sign'];
  const tint = (hex, a) => {
    const n = parseInt(String(hex).slice(1), 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  };

  // where prints lie in each frame size: x, y the print's top left, w its width, a its turn
  const SLOTS = {
    story: {
      drop: [
        [{ x: 300, y: 640, w: 480, a: -3 }],
        [
          { x: 80, y: 660, w: 410, a: -5 },
          { x: 560, y: 740, w: 410, a: 4 },
        ],
        [
          { x: 52, y: 640, w: 340, a: -6 },
          { x: 372, y: 780, w: 340, a: 3.5 },
          { x: 690, y: 660, w: 330, a: -2.5 },
        ],
      ],
      aside: [
        { x: 40, y: 600, w: 260, a: -5 },
        { x: 50, y: 990, w: 250, a: 4 },
      ],
      hero: { x: 350, y: 540, w: 690, a: 2.5 },
      near: { x: 140, y: 330, w: 800, a: -3 },
      accent: { x: 60, y: 470, arrow: [380, 520, 450, 610] },
      card: { x: 160, y: 560, w: 760, h: 700 },
      head: 1,
    },
    feed: {
      drop: [
        [{ x: 320, y: 230, w: 440, a: -3 }],
        [
          { x: 100, y: 300, w: 380, a: -5 },
          { x: 560, y: 360, w: 380, a: 4 },
        ],
        [
          { x: 50, y: 380, w: 300, a: -6 },
          { x: 390, y: 470, w: 300, a: 3.5 },
          { x: 720, y: 400, w: 300, a: -2.5 },
        ],
      ],
      aside: [{ x: 28, y: 330, w: 210, a: -5 }],
      hero: { x: 260, y: 200, w: 780, a: 2 },
      near: { x: 130, y: 40, w: 820, a: -2 },
      accent: { x: 60, y: 760, arrow: [160, 860, 290, 880] },
      card: { x: 160, y: 250, w: 760, h: 700 },
      head: 0.6,
    },
  };
  const S = () => SLOTS[fmt()];

  // an instant print: kind mini (54 x 86 mm, picture 46 x 62) or square (72 x 86, picture 62 x 62)
  const shape = (kind, w) => {
    const mm = kind === 'square' ? w / 72 : w / 54,
      side = (kind === 'square' ? 5 : 4) * mm,
      top = (kind === 'square' ? 6 : 6.5) * mm,
      iw = w - 2 * side,
      ih = kind === 'square' ? iw : 62 * mm;
    return { h: 86 * mm, side, top, iw, ih, foot: 86 * mm - top - ih };
  };

  const widthOf = (id) =>
    keep.find((i) => i.src.endsWith(`/pictures/${id}.jpg`))?.naturalWidth || 1200;
  const onNails = (id, [x, y]) => {
    const n = LIB[id]?.nailBox;
    return Array.isArray(n) && x >= n[0] && x <= n[2] && y >= n[1] && y <= n[3];
  };
  // the photograph seen through a box w x h at sheet scale kk round (cx, cy), drawn by the stage's photo(): its
  // element is the whole sheet behind the box, so the stage projects the library's nailBox where the nails stand,
  // and a crop that comes closer is a change it sees; a cut-out with retouched skin lies over it exactly
  const view = (id, x, y, w, h, kk, cx, cy) =>
    photo(id, x, y, w, h, { k: kk / Math.max(w / 1200, h / LIB[id].h), cx, cy });
  // how a print's photograph is cropped: every nail inside it, never past its pixels; k the crop it lands on,
  // k1 the closer cut. key names the print for places(): [span, print]
  const placing = { feed: {}, story: {} };
  const frameOf = (c, w, h, key, where) => {
    const p = LIB[c.pic],
      kept = c.place?.[fmt()];
    const n = p.nailBox,
      M = LOOK.nailMargin,
      P = LOOK.push,
      cover = Math.max(w / 1200, h / p.h),
      sharp = (LOOK.sharp * widthOf(c.pic)) / 1200 / P;
    if (!Array.isArray(n)) {
      fault(`${c.pic}: the library has no nailBox, so the print cannot keep every nail inside it`);
      return { k: cover, k1: cover, cx: 600, cy: p.h / 2, cx1: 600, cy1: p.h / 2 };
    }
    const fitsNails = Math.min(
      (w - 2 * M) / ((n[2] - n[0]) * P),
      (h - 2 * M) / ((n[3] - n[1]) * P),
    );
    if (sharp < cover)
      fault(`${where}: the photograph is too small to fill the print without being enlarged`);
    if (fitsNails < cover)
      fault(
        `${where}: a nail is cut by the print's edge at every crop: choose a picture whose nails sit closer together`,
      );
    const top = Math.max(cover, Math.min(fitsNails, sharp)),
      k = kept?.k ?? Math.max(cover, top / (c.zoom ?? LOOK.closer)),
      k1 = kept?.k1 ?? top;
    const f = c.at || kept?.at || [(n[0] + n[2]) / 2, (n[1] + n[3]) / 2];
    if (c.at && !onNails(c.pic, c.at))
      fault(`${where}: the print looks at ${c.at.join(',')}, off the nails (nailBox)`);
    const centre = (kk) => {
      const hw = w / 2 / (kk * P),
        hh = h / 2 / (kk * P),
        m = M / kk,
        cx0 = cl(f[0], n[2] - hw + m, Math.max(n[2] - hw + m, n[0] + hw - m)),
        cy0 = cl(f[1], n[3] - hh + m, Math.max(n[3] - hh + m, n[1] + hh - m));
      return [cl(cx0, w / 2 / kk, 1200 - w / 2 / kk), cl(cy0, h / 2 / kk, p.h - h / 2 / kk)];
    };
    const [cx, cy] = centre(k),
      [cx1, cy1] = centre(k1);
    for (const [kk, x, y] of [
      [k, cx, cy],
      [k1, cx1, cy1],
    ]) {
      const hw = w / 2 / (kk * P),
        hh = h / 2 / (kk * P);
      if (n[0] < x - hw || n[2] > x + hw || n[1] < y - hh || n[3] > y + hh)
        fault(`${where}: a nail runs out of the print`);
    }
    placing[fmt()][key] = { at: f, k: +k.toFixed(4), k1: +k1.toFixed(4) };
    return { k, k1, cx, cy, cx1, cy1 };
  };

  // print on a prop: words of the print, not lines to read (no digits allowed in them, checked below)
  const note = (t, w, y, h) =>
    `<div class="pb-note" style="left:0;top:${y}px;width:${w}px;height:${h}px;font:400 ${Math.round(w * 0.075)}px/${h}px ${accentFace().replace('400 1px ', '')};color:${LOOK.ink}"><span style="display:inline-block;transform:rotate(-2.5deg)">${t}</span></div>`;
  const tape = (x, y, len, a, kind = 'sky', th = 56) =>
    `<div class="pb-tapesh" style="left:${x - len / 2 + 1}px;top:${y - th / 2 + 2}px;width:${len}px;height:${th}px;transform:rotate(${a}deg)"></div><div class="pb-tape" style="left:${x - len / 2}px;top:${y - th / 2}px;width:${len}px;height:${th}px;transform:rotate(${a}deg);background:${kind === 'sky' ? tint(LOOK.signature, 0.55) : 'rgba(236,240,244,.38)'};${kind === 'sky' ? 'mix-blend-mode:multiply' : 'box-shadow:inset 0 0 0 1px rgba(255,255,255,.4)'}"></div>`;

  // one print on the board: fall 1 while it is still in the air, 0 once it lies; cut 0..1 to the closer crop
  const print = (c, slot, o = {}) => {
    const kind = o.kind || 'mini',
      g = shape(kind, slot.w),
      where = `${c.pic} (${fmt()}, ${o.scene})`,
      fr = frameOf(c, g.iw, g.ih, o.key, where),
      cut = o.cut ?? 0,
      fall = o.fall ?? 0,
      a = slot.a + (o.turn ?? 0) * cut,
      kk = lerp(fr.k, fr.k1, cut),
      cx = lerp(fr.cx, fr.cx1, cut),
      cy = lerp(fr.cy, fr.cy1, cut);
    const shadow = fall
      ? `transform:translate(${fall * 18}px,${fall * 34}px);filter:blur(${fall * 10}px);opacity:.75`
      : '';
    const tapes =
      o.taped === false || fall > 0
        ? ''
        : kind === 'square'
          ? tape(28, 22, slot.w * 0.24, -40) + tape(slot.w - 28, 30, slot.w * 0.2, 44)
          : tape(
              slot.w / 2,
              4,
              slot.w * 0.52,
              (o.i ?? 0) % 2 ? 4 : -10,
              (o.i ?? 0) % 2 ? 'clear' : 'sky',
            );
    return `<div class="pb-print" style="left:${slot.x + (o.dx ?? 0)}px;top:${slot.y + (o.dy ?? 0)}px;width:${slot.w}px;height:${g.h}px;transform-origin:50% 40%;transform:rotate(${a}deg) translateY(${-60 * fall}px) scale(${1 + 0.07 * fall})">
<div class="pb-sh" style="${shadow}"></div>${fall ? '' : '<div class="pb-curl"></div>'}<div class="pb-paper" style="background:${LOOK.print}"></div>${view(c.pic, g.side, g.top, g.iw, g.ih, kk, cx, cy)}${box(g.side, g.top, g.iw, g.ih, '', '<i class="pb-gloss"></i>')}${c.note && kind === 'mini' ? note(c.note, slot.w, g.top + g.ih, g.foot) : ''}${o.foot ? o.foot(g) : ''}${tapes}</div>`;
  };
  const fallOf = (t, start) => 1 - go(t, start, 0.45, out);

  // what the post asks that the board cannot draw cleanly
  const digits = /\d/;
  const check = () => {
    for (const c of CUT) {
      if (!SCENES.includes(c.scene))
        fault(`scene "${c.scene}": the board plays ${SCENES.join(', ')} only`);
      if (
        ['drop', 'offer', 'close'].includes(c.scene) &&
        LOOK.caption.every !== false &&
        !String(c.line || '').trim()
      )
        fault(
          `${c.pic || c.scene} (${c.scene}): the page has no Thai line: every page carries one in its box`,
        );
      const pics =
        c.scene === 'drop'
          ? (c.prints || []).map((p) => p.pic)
          : ['offer', 'close'].includes(c.scene)
            ? [c.pic]
            : [];
      if (c.scene === 'drop' && !(c.prints || []).length)
        fault('a drop needs its prints: one to three of the shop’s own pictures');
      if (c.scene === 'drop' && (c.prints || []).length > 3)
        fault('a drop lays three prints at most');
      for (const id of pics)
        if (!id) fault(`the ${c.scene} needs its picture (pic): the shop's own nails`);
        else if (!LIB[id]) fault(`${id}: not in the library`);
      if (c.scene === 'sign' && c.line)
        fault(
          'the sign carries the brand card alone: say the call in the caption or in post.end, not as a line on the sign',
        );
      for (const p of c.prints || []) {
        if (!p.note) continue;
        if (digits.test(p.note)) fault(`"${p.note}": print on a card carries no numbers`);
        if ([...String(p.note)].length > LOOK.noteMax)
          fault(`"${p.note}": a note of ${LOOK.noteMax} letters at most fits a print's foot`);
        for (const f of BRAND.forbidden || [])
          if (String(p.note).toLowerCase().includes(f.toLowerCase()))
            fault(`"${p.note}": forbidden words: ${f}`);
      }
      if (c.price != null && LIB[c.pic]?.kind === 'stock')
        fault(`${c.pic}: a found picture is never shown with a price`);
    }
    if (LOOK.accent.every !== false && !CUT.some((c) => c.accent))
      fault(
        'no page carries the accent word: give it to the drop or the offer (the look has one in every piece)',
      );
  };
  check();

  const ground = () =>
    fill(LOOK.paper) +
    `<div style="inset:0;background:radial-gradient(130% 90% at 38% 30%,rgba(255,255,255,.5),rgba(255,255,255,0) 55%),radial-gradient(140% 110% at 50% 45%,rgba(0,0,0,0) 62%,rgba(40,44,52,.045))"></div>` +
    grain(0.06);
  const headline = (t, b, fresh) => {
    if (!t) return '';
    const size = Math.min(
        LOOK.headline.size * S().head,
        fit(t, headFace(), LOOK.headline.width, -0.04),
      ),
      x = fresh ? go(b, 0, 0.4) : 1;
    return text(t, 64, F.y0, size, headFace(), LOOK.ink, {
      role: 'headline',
      ls: -0.04,
      a: x,
      style: `transform:translateY(${(1 - x) * 30}px)`,
    });
  };
  // the turn word, written on the paper, with a pen arrow drawn from it to the print
  const accentWord = (t, b, start, arrow) => {
    const sl = S().accent,
      x = go(b, start, 0.35),
      d = go(b, start + 0.3, 0.6),
      [x0, y0, x1, y1] = sl.arrow;
    return (
      text(
        t,
        sl.x,
        sl.y,
        LOOK.accent.size * (fmt() === 'story' ? 1 : 0.85),
        accentFace(),
        LOOK.ink,
        {
          role: 'headline',
          a: x,
          style: `transform:rotate(-4deg) translateY(${(1 - x) * 20}px)`,
        },
      ) +
      (arrow && d > 0
        ? svg(
            `<path d="M${x0} ${y0} C ${x0 + 60} ${y1 + 40}, ${x1 - 80} ${y1 + 30}, ${x1} ${y1}" pathLength="100" stroke-dasharray="100" stroke-dashoffset="${100 - 100 * d}"/>` +
              (d >= 1
                ? `<path d="M${x1 - 30} ${y1 - 14} L ${x1} ${y1} L ${x1 - 22} ${y1 + 24}"/>`
                : ''),
            `fill:none;stroke:${LOOK.ink};stroke-width:5;stroke-linecap:round;stroke-linejoin:round`,
          )
        : '')
    );
  };
  const caption = (t, b, fresh) =>
    (t
      ? say(t, CAP.ink, { bg: CAP.bg, size: LOOK.caption.size, in: fresh ? go(b, 0.15, 0.4) : 1 })
      : '') + shop(TAG.ink, { style: `background:${TAG.bg};padding:6px 24px 8px;margin-left:4px` });

  // the prints of the drop scene before s, by index
  const dropBefore = (s) => [...spans].reverse().find((x) => x.from < s.from && x.scene === 'drop');

  const drop = (s, t) => {
    const ps = (s.prints || []).filter((p) => LIB[p.pic]).slice(0, 3),
      slots = S().drop[Math.max(0, ps.length - 1)] || [];
    return (
      ground() +
      ps
        .map((p, i) => {
          // the prints fall across the first half of the scene, so the board keeps changing while it is read
          const start = 0.3 + i * Math.max(LOOK.drop, (s.beats * 0.4) / Math.max(1, ps.length - 1));
          return t < start
            ? ''
            : print(p, slots[i], { scene: 'drop', key: `${s.i}.${i}`, fall: fallOf(t, start), i });
        })
        .join('') +
      headline(s.head, t, s.head !== s.before?.head) +
      (s.accent ? accentWord(s.accent, t, s.beats * 0.35, false) : '') +
      caption(s.line, t, s.line !== s.before?.line)
    );
  };
  // the prints of the drop before an offer move aside to the left, smaller, still taped
  const aside = (s, t) => {
    const d = dropBefore(s),
      ps = (d?.prints || []).filter((p) => LIB[p.pic]).slice(0, S().aside.length),
      from = S().drop[Math.max(0, (d?.prints || []).length - 1)] || [],
      x = go(t, 0, 0.6, inOut);
    return ps
      .map((p, i) => {
        const a = from[i] || S().aside[i],
          b = S().aside[i],
          slot = {
            x: lerp(a.x, b.x, x),
            y: lerp(a.y, b.y, x),
            w: lerp(a.w, b.w, x),
            a: lerp(a.a, b.a, x),
          };
        return print(p, slot, { scene: 'offer', key: `${d.i}.${i}.aside`, i });
      })
      .join('');
  };
  const priceFoot = (s, t) => (g) =>
    s.price == null || t < 0.8
      ? ''
      : text(
          String(s.price),
          40,
          g.top + g.ih + g.foot * 0.14,
          Math.round(g.foot * 0.62),
          headFace(),
          LOOK.ink,
          {
            ls: -0.045,
            a: go(t, 0.8, 0.3),
          },
        ) +
        (s.unit
          ? text(
              s.unit,
              40 + wide(String(s.price), headFace(), -0.045) * Math.round(g.foot * 0.62) + 18,
              g.top + g.ih + g.foot * 0.36,
              Math.max(28, Math.round(g.foot * 0.24)),
              `600 1px ${SMALL()}`,
              LOOK.ink,
              {
                a: go(t, 0.9, 0.3),
              },
            )
          : '');
  const offer = (s, t) => {
    const cut = go(t, s.beats * LOOK.cutAt, 0.35);
    return (
      ground() +
      aside(s, t) +
      (t < 0.3
        ? ''
        : print(s, S().hero, {
            scene: 'offer',
            kind: 'square',
            key: `${s.i}`,
            fall: fallOf(t, 0.3),
            cut,
            turn: -LOOK.turn,
            foot: priceFoot(s, t),
          })) +
      headline(s.head || s.before?.head, t, !!s.head && s.head !== s.before?.head) +
      (s.accent ? accentWord(s.accent, t, 1.2, true) : '') +
      caption(s.line, t, s.line !== s.before?.line)
    );
  };
  const close = (s, t) => {
    const cut = go(t, s.beats * LOOK.cutAt, 0.35);
    return (
      ground() +
      print(s, S().near, {
        scene: 'close',
        kind: 'square',
        key: `${s.i}`,
        fall: fallOf(t, 0),
        cut,
        turn: LOOK.turn,
      }) +
      caption(s.line, t, s.line !== s.before?.line)
    );
  };
  // the closing card, taped to the paper: the brand's word, its punch and its lines
  const signScene = (s, t) => {
    const c = S().card,
      word = BRAND.end?.word || BRAND.name,
      punch = BRAND.end?.punch,
      size = Math.min(
        150,
        fit(word, headFace(), c.w - 140, -0.04),
        punch ? fit(punch, headFace(), c.w - 140, -0.04) : 150,
      ),
      lines = POST.end || BRAND.end?.lines || [],
      font = `500 1px ${SMALL()}`,
      ls = lines.map((l) => Math.min(38, fit(l, font, c.w - 120)));
    for (const [i, l] of lines.entries())
      if (ls[i] < 28)
        fault(`the closing line "${l}" is too long for the closing card: say it shorter`);
    const fall = fallOf(t, 0),
      y = c.y + 70;
    return (
      ground() +
      `<div class="pb-print" style="left:${c.x}px;top:${c.y}px;width:${c.w}px;height:${c.h}px;transform-origin:50% 40%;transform:rotate(-1.5deg) translateY(${-60 * fall}px) scale(${1 + 0.07 * fall})"><div class="pb-sh"></div><div class="pb-paper" style="background:${LOOK.print}"></div>${fall ? '' : tape(c.w / 2, 0, 240, -3) + tape(30, c.h - 10, 150, 40, 'clear') + tape(c.w - 30, c.h - 10, 150, -40, 'clear')}</div>` +
      text(word, 540, y, size, headFace(), LOOK.ink, {
        align: 'c',
        ls: -0.04,
        role: 'headline',
        a: go(t, 0.3, 0.3),
      }) +
      (punch
        ? text(punch, 540, y + size * 1.02, size, headFace(), LOOK.ink, {
            align: 'c',
            ls: -0.04,
            role: 'headline',
            a: go(t, 0.4, 0.3),
          })
        : '') +
      box(
        c.x + 60,
        y + size * (punch ? 2.15 : 1.15),
        c.w - 120,
        3,
        `background:${LOOK.signature};transform:scaleX(${go(t, 0.6, 0.5)})`,
      ) +
      lines
        .map((l, i) =>
          text(
            l,
            540,
            y + size * (punch ? 2.15 : 1.15) + 40 + i * 64,
            Math.max(28, ls[i]),
            font,
            LOOK.ink,
            {
              align: 'c',
              a: go(t, 0.7, 0.5),
            },
          ),
        )
        .join('') +
      caption('', t, false)
    );
  };
  const scene = (b) => spans.find((s) => b < s.to) || spans[spans.length - 1];
  const keyOf = (s) =>
    s.scene === 'offer'
      ? [s.from + s.beats * 0.4, s.from + s.beats * 0.85]
      : [s.from + s.beats * (s.scene === 'drop' || s.scene === 'sign' ? 0.85 : 0.6)];
  return {
    faults,
    // where each print stood in the frame size last drawn, for a template to keep: a drop gives one place per
    // print, an offer or a close one
    places: () =>
      spans.map((s) =>
        s.scene === 'drop'
          ? (s.prints || []).map((_, i) => placing[fmt()][`${s.i}.${i}`] ?? null)
          : s.scene === 'offer' || s.scene === 'close'
            ? (placing[fmt()][`${s.i}`] ?? null)
            : null,
      ),
    google: [],
    faces: [
      [`400 100px '${BRAND.fonts?.accent || 'Rock Salt'}'`, 'Ag8'],
      [`${LOOK.headline.weight} 100px '${FACE().headline}'`, 'Ag8'],
    ],
    pictures: [
      ...new Set(
        CUT.flatMap((c) =>
          c.scene === 'drop' ? (c.prints || []).map((p) => p.pic) : [c.pic],
        ).filter(Boolean),
      ),
    ],
    scenes: spans.map((s) => [s.beats, s.from, s.to]),
    keys: spans.flatMap(keyOf),
    // (a close of the offer's own picture would be the same picture twice in one set: it stays in the film)
    feed: spans
      .filter(
        (s) =>
          s.scene === 'offer' ||
          (s.scene === 'close' &&
            s.pic !==
              [...spans].reverse().find((x) => x.from < s.from && x.scene === 'offer')?.pic),
      )
      .map((s) => s.from + s.beats * (s.scene === 'offer' ? 0.85 : 0.6)),
    draw(b) {
      const s = scene(b);
      if (!s) return ground();
      const t = b - s.from;
      if (s.scene === 'drop') return drop(s, t);
      if (s.scene === 'offer') return offer(s, t);
      if (s.scene === 'close') return close(s, t);
      return signScene(s, t);
    },
  };
})();
// the board's prints and tape, once
(() => {
  if (!document.head || document.getElementById('pb-style')) return;
  const st = document.createElement('style');
  st.id = 'pb-style';
  st.textContent = `
#r .pb-sh{inset:0;border-radius:2px;box-shadow:0 1px 1px rgba(28,32,40,.28),0 3px 6px -1px rgba(28,32,40,.2),0 14px 24px -8px rgba(28,32,40,.26),0 30px 50px -22px rgba(28,32,40,.3)}
#r .pb-curl{left:3%;right:3%;bottom:2px;height:30%;box-shadow:0 16px 20px -6px rgba(28,32,40,.32);border-radius:0 0 40% 40%/0 0 12% 12%}
#r .pb-paper{inset:0;border-radius:2px}
#r .pb-gloss{inset:0;box-shadow:inset 0 0 0 1px rgba(0,0,0,.1),inset 0 1px 3px rgba(0,0,0,.18);background:linear-gradient(125deg,rgba(255,255,255,.13),rgba(255,255,255,0) 40%)}
#r .pb-note{text-align:center;white-space:nowrap}
#r .pb-tape{clip-path:polygon(0% 6%,2% 0%,98% 0%,100% 7%,98.4% 16%,100% 27%,98.2% 38%,100% 50%,98.6% 61%,100% 73%,98.3% 84%,100% 94%,98% 100%,2% 100%,0% 92%,1.6% 81%,0% 70%,1.8% 58%,0% 46%,1.5% 35%,0% 24%,1.7% 13%)}
#r .pb-tapesh{filter:blur(1.2px);background:rgba(28,32,40,.1)}`;
  document.head.append(st);
})();
