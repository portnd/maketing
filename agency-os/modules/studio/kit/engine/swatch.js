// The house world `swatch` (Swatch Deck, the founder's pick of 19 Dec 2026): a paper colour fan pinned at one
// rivet. Its strips carry colours sampled from the shop's own nails in the post's picture, and its front card is
// a window that opens on the photograph, the price printed under it. Cut from the post's `cut` like `cut`; the
// brand's look (brand.json colours, fonts, shopLabel, end; `look.swatch` key by key) sets every colour and face.
//
// post.cut: [{ scene, beats, ... }]
//   hook:  { pic, head, accent?, line, swatches? }   the deck shut; on the beat its first strip swings out
//   offer: { pic, head?, line, name?, what?, price?, unit?, accent?, at?, zoom? }
//          the fan opens, the window card swings up and opens on the photograph; half way it cuts closer
//   close: { pic, line, at? }                          the window card comes forward, the photograph close
//   sign:  {}                                          the brand's card swings to the front with its lines
// swatches: [{ name, at: [x, y], where? }] on the deck's picture's 1200-wide sheet; each colour is read from the
// photograph at `at`, which must lie on the nails (library `nailBox`). The first scene that lists them sets them.
// `at` of an offer or a close is the point of the photograph the window looks at; the window keeps every nail
// (nailBox) inside it, never draws the photograph past its own pixels, and cuts `zoom` closer at the cut.
// `place` ({ feed, story } of { at, k }, from `film.mjs --places`) keeps a window exactly where a template had it.
// Words on the cards (name, what, swatch names) are print on a prop: short, no digits; the price is the post's.
W.swatch = (() => {
  const LOOK = {
    paper: BRAND.colours?.paper || '#f7f3ee',
    ink: BRAND.colours?.ink || '#000000',
    signature: BRAND.colours?.signature || '#89ddfa',
    card: '#ffffff',
    headline: { weight: 800, size: 150, width: 950 },
    accent: { size: 64, every: true },
    caption: { size: 46, bg: null, ink: null, every: true },
    tag: { bg: null, ink: '#ffffff' },
    // the strips' angles round the rivet: shut, one swung out on the hook, open, spread wide at the close and sign
    shut: [-3, -2, -1],
    swing: -28,
    open: [-46, -30, -14],
    wide: [-52, -36, -20],
    // the window card's tilt when open, and at the close
    window: 6,
    near: -5,
    lift: -3,
    tilt: 6,
    nearScale: 1.1,
    closer: 1.2, // how much closer the offer's cut comes
    step: 1.12, // the least a cut must grow to be seen
    cutAt: 0.5,
    sharp: 0.97, // the largest a photograph is drawn, as a share of its own pixels
    nailMargin: 16, // how far inside the window every nail stays, in frame pixels
    push: 1.03, // the stage's push-in, kept inside the window too
    namesMax: 14, // letters a swatch name may have
  };
  for (const [k, v] of Object.entries(BRAND.look?.swatch || {}))
    LOOK[k] = v && typeof v === 'object' && !Array.isArray(v) ? { ...LOOK[k], ...v } : v;
  const CAP = { bg: LOOK.caption.bg || LOOK.signature, ink: LOOK.caption.ink || LOOK.ink },
    TAG = { bg: LOOK.tag.bg || LOOK.ink, ink: LOOK.tag.ink };
  const CUT = POST.cut || [];
  const fmt = () => (F.h > 1500 ? 'story' : 'feed');
  const headFace = () => `${LOOK.headline.weight} 1px '${FACE().headline}'`;
  const accentFace = () => `400 1px '${BRAND.fonts?.accent || 'Rock Salt'}'`;
  const thaiFace = () => `'${FACE().thai}'`;
  const faults = [],
    fault = (m) => faults.includes(m) || faults.push(m);
  let at = 0;
  const spans = CUT.map((c, i) => {
    const s = { ...c, i, from: at, to: at + c.beats, before: CUT[i - 1] };
    at += c.beats;
    return s;
  });
  const SCENES = ['hook', 'offer', 'close', 'sign'];

  // the deck in each frame size: the rivet, a strip, the window card, its photograph's box and the label under it
  const G = () =>
    fmt() === 'story'
      ? {
          rivet: [650, 1310],
          strip: [290, 800],
          card: [560, 920],
          u: 1.1,
          photoH: 620,
          head: Math.round(LOOK.headline.size * 0.87),
        }
      : {
          rivet: [600, 1085],
          strip: [270, 760],
          card: [660, 960],
          u: 1.0,
          photoH: 705,
          head: Math.round(LOOK.headline.size * 0.72),
        };
  const PAD = 20,
    RV = 46;

  // print on a card: words of a prop, not drawn as lines to read (no digits allowed in them, checked below)
  const print = (t, x, y, size, font, o = {}) =>
    `<div class="sd-print" style="left:${x}px;top:${y}px;font:${font.replace(/(\d+)px/, size + 'px/1.05')};color:${o.ink || LOOK.ink};letter-spacing:${o.ls ?? 0}em;white-space:nowrap;${o.style || ''}">${t}</div>`;
  // a word of the post laid on a card: checked for its facts, but not for the frame's safe area (it turns with the card)
  const loose = (t, x, y, size, font, o = {}) =>
    text(t, x, y, size, font, o.ink || LOOK.ink, { role: 'copy', ...o }).replace(
      '<div class="t"',
      '<div class="t" data-loose',
    );
  const rule = (x, y, w) => box(x, y, w, 1.5, `background:${LOOK.ink};opacity:.9`);

  // a card hung on the rivet: (x, y) is the rivet, a the angle, s a scale round the rivet
  // later cards lie over earlier ones, and the words of the page over every card
  const card = ({ x, y, w, h, a = 0, s = 1, o = 1, inner, bg = LOOK.card, dx = 0, dy = 0 }) =>
    `<div class="sd-card" style="left:${x - w / 2 + dx}px;top:${y - (h - RV) + dy}px;width:${w}px;height:${h}px;transform-origin:${w / 2}px ${h - RV}px;transform:rotate(${a}deg) scale(${s});opacity:${o};background:${bg}">${inner}<i class="sd-rivet" style="left:${w / 2 - 9}px;top:${h - RV - 9}px"></i></div>`;

  // the colours of the deck, read from the shop's photograph at each swatch's point, once
  const deck = CUT.find((c) => Array.isArray(c.swatches) && c.swatches.length),
    deckPic = deck?.pic || CUT.find((c) => c.pic)?.pic;
  const samples = {};
  const sample = (id, [x, y]) => {
    const key = `${id}@${x},${y}`;
    if (samples[key]) return samples[key];
    const img = keep.find((i) => i.src.endsWith(`/pictures/${id}.jpg`)),
      p = LIB[id];
    if (!img || !p) return (samples[key] = null);
    const u = img.naturalWidth / 1200,
      r = Math.max(2, Math.round(6 * u)),
      cv = document.createElement('canvas');
    cv.width = cv.height = 8;
    const g = cv.getContext('2d');
    g.filter = p.tone || 'none';
    g.drawImage(img, x * u - r, y * u - r, 2 * r, 2 * r, 0, 0, 8, 8);
    const d = g.getImageData(0, 0, 8, 8).data,
      sum = [0, 0, 0];
    for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 3; c++) sum[c] += d[i + c];
    const n = d.length / 4;
    return (samples[key] = `rgb(${sum.map((v) => Math.round(v / n)).join(',')})`);
  };
  const onNails = (id, [x, y]) => {
    const n = LIB[id]?.nailBox;
    return Array.isArray(n) && x >= n[0] && x <= n[2] && y >= n[1] && y <= n[3];
  };
  // the stage loads the pictures after the world, so a colour is read when it is first drawn
  const SW = (deck?.swatches || []).slice(0, 3).map((s) => ({
    ...s,
    get colour() {
      return Array.isArray(s.at) ? sample(deckPic, s.at) : null;
    },
  }));

  // what the post asks that the deck cannot draw cleanly
  const digits = /\d/;
  const props = (c) => [c.name, c.what, ...(c.swatches || []).flatMap((s) => [s.name, s.where])];
  const check = () => {
    for (const c of CUT) {
      if (!SCENES.includes(c.scene))
        fault(`scene "${c.scene}": the deck plays ${SCENES.join(', ')} only`);
      if (['hook', 'offer', 'close'].includes(c.scene)) {
        if (!c.pic) fault(`the ${c.scene} needs its picture (pic): the shop's own nails`);
        else if (!LIB[c.pic]) fault(`${c.pic}: not in the library`);
        if (LOOK.caption.every !== false && !String(c.line || '').trim())
          fault(
            `${c.pic} (${c.scene}): the page has no Thai line: every page carries one in its box`,
          );
      }
      if (c.scene === 'sign' && c.line)
        fault(
          'the sign carries the brand card alone: say the call in the caption or in post.end, not as a line on the sign',
        );
      for (const w of props(c).filter(Boolean)) {
        if (digits.test(w))
          fault(
            `"${w}": print on a card carries no numbers; a price goes in price, from a listed fact`,
          );
        for (const f of BRAND.forbidden || [])
          if (String(w).toLowerCase().includes(f.toLowerCase()))
            fault(`"${w}": forbidden words: ${f}`);
      }
      if (c.price != null && LIB[c.pic]?.kind === 'stock')
        fault(`${c.pic}: a found picture is never shown with a price`);
    }
    if (LOOK.accent.every !== false && !CUT.some((c) => c.accent))
      fault(
        'no page carries the accent word: give it to the hook or the offer (the look has one in every piece)',
      );
    if (!SW.length)
      fault(
        'the deck has no swatches: list two or three { name, at } on the nails of its picture (the hook carries them)',
      );
    for (const s of SW) {
      if (!s.name || [...String(s.name)].length > LOOK.namesMax)
        fault(
          `swatch "${s.name ?? ''}": a name of 1 to ${LOOK.namesMax} letters stands on the strip`,
        );
      if (!Array.isArray(s.at)) fault(`swatch "${s.name}": no point (at) to read its colour from`);
      else if (!LIB[deckPic]?.nailBox)
        fault(
          `${deckPic}: the library has no nailBox, so a swatch cannot be shown to come from the nails`,
        );
      else if (!onNails(deckPic, s.at))
        fault(
          `swatch "${s.name}": its point ${s.at.join(',')} is not on the nails of ${deckPic} (nailBox)`,
        );
    }
  };
  check();

  // how wide the shop's photograph is in its own pixels, for how large it may be drawn
  const widthOf = (id) =>
    keep.find((i) => i.src.endsWith(`/pictures/${id}.jpg`))?.naturalWidth || 1200;
  // the photograph seen through a box w x h at sheet scale kk round (cx, cy), drawn by the stage's photo(): its
  // element is the whole sheet behind the box, so the stage projects the library's nailBox where the nails stand,
  // and a crop that comes closer is a change it sees; a cut-out with retouched skin lies over it exactly
  const view = (id, x, y, w, h, kk, cx, cy) =>
    photo(id, x, y, w, h, { k: kk / Math.max(w / 1200, h / LIB[id].h), cx, cy });
  // the window: a box w x h that shows the picture at sheet scale k round (cx, cy), every nail inside it
  // returns { k, cx, cy, k1 } (k1 the closer cut) or a fault and the best it can do
  const placing = { feed: [], story: [] };
  const windowOf = (s, w, h) => {
    const p = LIB[s.pic],
      kept = s.place?.[fmt()];
    if (!p) return null;
    const n = p.nailBox,
      M = LOOK.nailMargin,
      P = LOOK.push,
      cover = Math.max(w / 1200, h / p.h),
      sharp = (LOOK.sharp * widthOf(s.pic)) / 1200 / P,
      where = `${s.pic} (${fmt()}, ${s.scene})`;
    if (!Array.isArray(n)) {
      fault(`${s.pic}: the library has no nailBox, so the window cannot keep every nail inside it`);
      return { k: cover, k1: cover, cx: 600, cy: p.h / 2 };
    }
    // every nail inside the box with its margin, push-in included
    const fitsNails = Math.min(
      (w - 2 * M) / ((n[2] - n[0]) * P),
      (h - 2 * M) / ((n[3] - n[1]) * P),
    );
    if (sharp < cover)
      fault(`${where}: the photograph is too small to fill the window without being enlarged`);
    if (fitsNails < cover)
      fault(
        `${where}: a nail is cut by the window at every crop: choose a picture whose nails sit closer together`,
      );
    const top = Math.max(cover, Math.min(fitsNails, sharp)),
      zoom = s.zoom ?? LOOK.closer,
      k = kept?.k ?? Math.max(cover, top / zoom),
      k1 = kept?.k1 ?? top;
    const f = s.at || kept?.at || [(n[0] + n[2]) / 2, (n[1] + n[3]) / 2];
    if (s.at && !onNails(s.pic, s.at))
      fault(`${where}: the window looks at ${s.at.join(',')}, off the nails (nailBox)`);
    // the centre nearest the focus that keeps the nails inside, then the photograph's own edges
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
    // the photograph's edges may still push a nail out: then it is a fault, not a choice
    for (const [kk, x, y] of [
      [k, cx, cy],
      [k1, cx1, cy1],
    ]) {
      const hw = w / 2 / (kk * P),
        hh = h / 2 / (kk * P);
      if (n[0] < x - hw || n[2] > x + hw || n[1] < y - hh || n[3] > y + hh)
        fault(`${where}: a nail runs out of the window`);
    }
    const out = { k, k1, cx, cy, cx1, cy1 };
    placing[fmt()][s.i] = { at: f, k: +k.toFixed(4), k1: +k1.toFixed(4) };
    return out;
  };

  // a strip: its print at the outer end, the sampled colour below, the point it came from at the foot
  const strip = (sw, a) => {
    const g = G(),
      [w, h] = g.strip,
      u = g.u,
      [n1, ...rest] = String(sw.name || '').split(' '),
      label =
        print(n1, PAD, PAD + 6 * u, 32 * u, `700 1px '${FACE().headline}'`, { ls: -0.01 }) +
        (rest.length
          ? print(rest.join(' '), PAD, PAD + 40 * u, 32 * u, `700 1px '${FACE().headline}'`, {
              ls: -0.01,
            })
          : '') +
        rule(PAD, PAD + 84 * u, w - 2 * PAD),
      block = box(
        PAD,
        PAD + 100 * u,
        w - 2 * PAD,
        h - 2 * PAD - 100 * u - 70 * u,
        `background:${sw.colour || '#ddd'}`,
        '<i class="sd-sheen"></i>',
      ),
      foot = print(
        `Sampled · ${sw.where || 'the nails'}`.toUpperCase(),
        PAD,
        h - PAD - 58 * u,
        13 * u,
        `600 1px '${FACE().text}'`,
        { ls: 0.2 },
      );
    return card({ x: g.rivet[0], y: g.rivet[1], w, h, a, inner: label + block + foot });
  };

  // the window card: shut, it shows the deck's colours in hard bands (tip on top); open, the shop's photograph
  const windowCard = (s, o) => {
    const g = G(),
      [w, h] = g.card,
      u = g.u,
      bw = w - 2 * PAD,
      bh = g.photoH,
      // a shut window shows no photograph, so it neither places nor judges one
      win = s.pic && LIB[s.pic] && (o.open ?? 0) > 0 ? windowOf(s, bw, bh) : null,
      kk = win ? lerp(win.k, win.k1, o.cut ?? 0) : 1,
      cx = win ? lerp(win.cx, win.cx1, o.cut ?? 0) : 600,
      cy = win ? lerp(win.cy, win.cy1, o.cut ?? 0) : 0,
      shut = 1 - (o.open ?? 0),
      bands = [...SW].reverse().map((x) => x.colour || '#ddd');
    const photoHtml = win && shut < 1 ? view(s.pic, PAD, PAD, bw, bh, kk, cx, cy) : '';
    const shutter =
      shut > 0
        ? box(
            PAD,
            PAD,
            bw,
            bh,
            `overflow:hidden;clip-path:inset(0 0 ${(1 - shut) * 100}% 0)`,
            bands
              .map((c, i) =>
                box(0, (i * bh) / bands.length, bw, bh / bands.length + 1, `background:${c}`),
              )
              .join('') + '<i class="sd-sheen"></i>',
          )
        : '';
    const y0 = PAD + bh + 16 * u,
      name = s.name
        ? print(s.name, PAD, y0 + 12 * u, 34 * u, `700 1px '${FACE().headline}'`, { ls: -0.01 })
        : '',
      what = s.what ? print(s.what, PAD, y0 + 64 * u, 26 * u, `600 1px ${thaiFace()}`) : '',
      priced = s.price != null && s.scene === 'offer' && (o.open ?? 0) >= 1,
      price = priced
        ? loose(String(s.price), bw + PAD - 4, y0 + 70 * u, 92 * u, headFace(), {
            align: 'r',
            ls: -0.04,
            style: s.unit ? `padding-right:${(s.unit.length * 15 + 14) * u}px` : '',
          }) +
          (s.unit
            ? loose(s.unit, bw + PAD, y0 + 132 * u, 28 * u, `600 1px ${thaiFace()}`, { align: 'r' })
            : '')
        : '',
      acc =
        s.accent && s.scene === 'offer'
          ? text(
              s.accent,
              PAD + 4,
              y0 + 132 * u,
              LOOK.accent.size * 0.9 * u,
              accentFace(),
              LOOK.ink,
              {
                role: 'headline',
                a: o.accent ?? 1,
                style: 'transform:rotate(-3deg)',
              },
            )
          : '';
    return card({
      x: g.rivet[0],
      y: g.rivet[1],
      w,
      h,
      a: o.a,
      s: o.s ?? 1,
      o: o.o ?? 1,
      dx: o.dx ?? 0,
      dy: o.dy ?? 0,
      inner: photoHtml + shutter + rule(PAD, y0, bw) + name + what + price + acc,
    });
  };

  // the brand's card: its colour block with the closing word, the brand's lines printed under it
  const brandCard = (b, a) => {
    const g = G(),
      [w, h] = g.card,
      bw = w - 2 * PAD,
      bh = g.photoH,
      word = BRAND.end?.word || BRAND.name,
      punch = BRAND.end?.punch,
      size = Math.min(
        130,
        fit(word, headFace(), bw - 80, -0.035),
        punch ? fit(punch, headFace(), bw - 80, -0.035) : 130,
      ),
      lines = POST.end || BRAND.end?.lines || [],
      font = `500 1px ${SMALL()}`,
      ls = lines.map((l) => Math.min(34, fit(l, font, bw)));
    for (const [i, l] of lines.entries())
      if (ls[i] < 28)
        fault(`the closing line "${l}" is too long for the brand card: say it shorter`);
    const mid = PAD + bh / 2 - (punch ? size : size / 2),
      block = box(PAD, PAD, bw, bh, `background:${LOOK.signature}`, '<i class="sd-sheen"></i>');
    return card({
      x: g.rivet[0],
      y: g.rivet[1],
      w,
      h,
      a,
      inner:
        block +
        text(word, PAD + bw / 2, mid, size, headFace(), LOOK.ink, {
          align: 'c',
          ls: -0.035,
          role: 'headline',
        }) +
        (punch
          ? text(punch, PAD + bw / 2, mid + size * 1.02, size, headFace(), LOOK.ink, {
              align: 'c',
              ls: -0.035,
              role: 'headline',
            })
          : '') +
        rule(PAD, PAD + bh + 16, bw) +
        lines
          .map((l, i) =>
            text(l, PAD, PAD + bh + 40 + i * 58, Math.max(28, ls[i]), font, LOOK.ink, {
              a: go(b, 0.4, 0.5),
            }),
          )
          .join(''),
    });
  };

  const ground = () =>
    fill(LOOK.paper) +
    `<div style="inset:0;background:radial-gradient(120% 80% at 50% 35%,rgba(255,255,255,.55),rgba(255,255,255,0) 60%)"></div>` +
    grain(0.05);
  const headline = (t, b, fresh) => {
    if (!t) return '';
    const g = G(),
      size = Math.min(g.head, fit(t, headFace(), LOOK.headline.width, -0.035)),
      x = fresh ? go(b, 0, 0.4) : 1;
    return text(t, 64, F.y0, size, headFace(), LOOK.ink, {
      role: 'headline',
      ls: -0.035,
      a: x,
      style: `transform:translateY(${(1 - x) * 30}px)`,
    });
  };
  // the turn word lands a third of the way into the hook, so the page changes before it has stood 3.5 s
  const accentWord = (t, b, at) => {
    const g = G(),
      x = go(b, at, 0.35);
    return text(t, 64, F.y0 + g.head * 1.05, LOOK.accent.size * g.u, accentFace(), LOOK.ink, {
      role: 'headline',
      a: x,
      style: `transform:translateY(${(1 - x) * 20}px) rotate(-4deg)`,
    });
  };
  const caption = (t, b, fresh) =>
    (t
      ? say(t, CAP.ink, { bg: CAP.bg, size: LOOK.caption.size, in: fresh ? go(b, 0.15, 0.4) : 1 })
      : '') + shop(TAG.ink, { style: `background:${TAG.bg};padding:6px 24px 8px;margin-left:4px` });

  // the angles of the three strips at beat t of a scene
  const angles = (s, t) => {
    const ease = (from, to, at, len) => from.map((v, i) => lerp(v, to[i], go(t, at, len, back)));
    if (s.scene === 'hook')
      return LOOK.shut.map((v, i) => (i === 0 ? lerp(v, LOOK.swing, go(t, 1, 0.5, back)) : v));
    if (s.scene === 'offer') {
      const was =
        s.before?.scene === 'hook'
          ? [LOOK.swing, ...LOOK.shut.slice(1)]
          : s.before
            ? LOOK.wide
            : LOOK.shut;
      return ease(was, LOOK.open, 0, 0.8);
    }
    return ease(s.before?.scene === 'offer' ? LOOK.open : LOOK.wide, LOOK.wide, 0, 0.7);
  };
  const strips = (s, t) => {
    const a = angles(s, t);
    return SW.map((sw, i) => strip(sw, a[i])).join('');
  };

  // the words stand over the deck, drawn last
  const hook = (s, t) =>
    ground() +
    strips(s, t) +
    // the shut card already carries the print of the set the offer opens on
    windowCard(
      { ...spans.find((x) => x.scene === 'offer' && x.from > s.from), ...s },
      { a: 0, open: 0 },
    ) +
    headline(s.head, t, s.head !== s.before?.head) +
    (s.accent ? accentWord(s.accent, t, s.beats * 0.35) : '') +
    caption(s.line, t, true);
  // the window card's pose: the stage sees a change only when a picture's box moves, so the card turns as the
  // photograph cuts closer (a crop inside a still window is no change to it)
  // (the feed is short: a card that comes forward there also comes down, clear of the frame's top)
  const POSE = {
    get open() {
      return { a: LOOK.window, s: 1, dx: 0, dy: 0 };
    },
    get lifted() {
      return { a: LOOK.lift, s: 1, dx: 0, dy: 0 };
    },
    get near() {
      return { a: LOOK.near, s: LOOK.nearScale, dx: -70, dy: fmt() === 'feed' ? 60 : 0 };
    },
    get tilted() {
      return { a: LOOK.tilt, s: LOOK.nearScale + 0.04, dx: -60, dy: fmt() === 'feed' ? 70 : 0 };
    },
  };
  const between = (p, q, x) => ({
    a: lerp(p.a, q.a, x),
    s: lerp(p.s, q.s, x),
    dx: lerp(p.dx, q.dx, x),
    dy: lerp(p.dy ?? 0, q.dy ?? 0, x),
  });
  const offer = (s, t) => {
    const was = s.before?.scene === 'close' ? POSE.tilted : { a: 0, s: 1, dx: 0, dy: 0 },
      cut = go(t, s.beats * LOOK.cutAt, 0.35),
      pose = between(between(was, POSE.open, go(t, 0, 0.8, back)), POSE.lifted, cut);
    return (
      ground() +
      strips(s, t) +
      windowCard(s, {
        ...pose,
        open: s.before?.scene === 'close' ? 1 : go(t, 0.3, 0.6, inOut),
        cut,
        accent: go(t, 1.2, 0.35),
      }) +
      headline(s.head || s.before?.head, t, !!s.head && s.head !== s.before?.head) +
      caption(s.line, t, s.line !== s.before?.line)
    );
  };
  const close = (s, t) => {
    const was = s.before?.scene === 'close' ? POSE.tilted : POSE.lifted,
      cut = go(t, s.beats * LOOK.cutAt, 0.35),
      pose = between(between(was, POSE.near, go(t, 0, 0.6, inOut)), POSE.tilted, cut);
    return (
      ground() +
      strips(s, t) +
      // the card keeps the print of the set it opened on; it comes forward on the whole set, then cuts closer
      windowCard({ ...offerBefore(s), ...s }, { ...pose, open: 1, cut }) +
      // the card comes up where the headline stood: a close says its line alone
      caption(s.line, t, s.line !== s.before?.line)
    );
  };
  // the brand's card swings up over the last window card, which stays where it was until it is covered
  const signScene = (s, t) => {
    const was = [...spans].reverse().find((x) => x.from < s.from && x.pic),
      last = was && { ...offerBefore(was), ...was },
      swing = go(t, 0.1, 0.7, back);
    return (
      ground() +
      strips(s, t) +
      (last && swing < 1
        ? windowCard(last, {
            ...(was.scene === 'close' ? POSE.tilted : POSE.lifted),
            open: 1,
            cut: 1,
          })
        : '') +
      brandCard(t, lerp(-70, -3, swing)) +
      caption('', t, false)
    );
  };
  const scene = (b) => spans.find((s) => b < s.to) || spans[spans.length - 1];
  // the offer a close or the sign follows, whose card it still shows
  const offerBefore = (s) =>
    [...spans].reverse().find((x) => x.from < s.from && x.scene === 'offer') || {};
  const keyOf = (s) =>
    s.scene === 'offer'
      ? [s.from + s.beats * 0.4, s.from + s.beats * 0.85]
      : [s.from + s.beats * (s.scene === 'sign' ? 0.85 : s.scene === 'hook' ? 0.8 : 0.6)];
  return {
    faults,
    // where each window stood in the frame size last drawn, for a template to keep (template.mjs lock)
    places: () =>
      spans.map((s) => (s.pic && s.scene !== 'hook' ? (placing[fmt()][s.i] ?? null) : null)),
    google: [],
    faces: [
      [`400 100px '${BRAND.fonts?.accent || 'Rock Salt'}'`, 'Ag8'],
      [`${LOOK.headline.weight} 100px '${FACE().headline}'`, 'Ag8'],
    ],
    pictures: [...new Set(CUT.filter((c) => c.pic).map((c) => c.pic))],
    scenes: spans.map((s) => [s.beats, s.from, s.to]),
    keys: spans.flatMap(keyOf),
    // the feed shows the photograph: each offer after its cut, and each close of another picture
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
      if (s.scene === 'hook') return hook(s, t);
      if (s.scene === 'offer') return offer(s, t);
      if (s.scene === 'close') return close(s, t);
      return signScene(s, t);
    },
  };
})();
// the deck's own paper and print, once
(() => {
  if (!document.head || document.getElementById('sd-style')) return;
  const st = document.createElement('style');
  st.id = 'sd-style';
  st.textContent = `
#r .sd-card{border-radius:6px;box-shadow:0 0 0 1px rgba(0,0,0,.05),0 1px 2px rgba(20,24,28,.12),0 10px 22px -6px rgba(20,24,28,.16),0 34px 60px -24px rgba(20,24,28,.22)}
#r .sd-rivet{width:18px;height:18px;border-radius:50%;z-index:3;background:radial-gradient(circle at 35% 30%,#fff,#d9dde0 45%,#9aa1a6 80%,#7d8489);box-shadow:0 1px 1.5px rgba(0,0,0,.35),inset 0 0 0 1px rgba(0,0,0,.12)}
#r .sd-sheen{inset:0;background:linear-gradient(160deg,rgba(255,255,255,.10),rgba(255,255,255,0) 45%,rgba(0,0,0,.035));box-shadow:inset 0 0 0 1px rgba(0,0,0,.07)}
#r .sd-print{text-transform:none}`;
  document.head.append(st);
})();
