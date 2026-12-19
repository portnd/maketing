// The house world `filmstrip` ("Film Strip", แถบฟิล์ม): the shop's own work on cut lengths of 35 mm film laid on the
// brand's paper, as on a contact sheet. Two strips glide past each other, a grease pencil in the brand's signature
// colour circles the pick, and the camera pushes into that frame until it fills the screen. Positive (slide) film:
// the frames keep the pictures' own colours, nothing is inverted or tinted, so a nail colour is never changed.
// The film is drawn to ISO 1007 (135 film): 35 mm wide, 24 x 36 mm frames on a 38 mm pitch, KS perforations; the
// edge printing is our own (the brand's name and frame numbers), never a real maker's.
//
// post.cut: [{ scene, beats, ... }]
//   roll:  { strips, mark?, head?, accent?, line? }  the contact sheet
//     strips: [[frame, ...], [frame, ...]]: one or two strips of one to four frames each. A frame is a picture id
//             (its photograph), or { pic, ground: true } for its cut-out on the brand's ground, with `focus`
//             ([x, y] on its 1200-wide sheet) when the crop should not centre on its nails (`nailBox`).
//     mark:   [strip, frame]: the frame the grease pencil circles; the next zoom fills the screen with it
//     head:   one short headline (Latin, one line), accent: one word in the accent face after it
//     line:   the Thai line, in the brand's caption box, under the headline
//   zoom:  { line? }                                 the marked frame of the roll before fills the screen
//   sign:  {}                                        the brand's closing sign
// The engine places everything. What it cannot place cleanly (nails that do not fit their frame, a cut-out's
// straight edge in a frame, a found picture on the shop's film, a line too long for one row, a zoom with no marked
// frame) the film reports as a fault.
W.filmstrip = (() => {
  // the film, in millimetres (ISO 1007)
  const MM = {
    w: 35,
    imgW: 24,
    imgH: 36,
    pitch: 38,
    imgX: 5.5,
    perfW: 1.98,
    perfH: 2.79,
    perfPitch: 4.75,
    perfEdge: 2.01,
    lead: 1,
    tail: 1,
  };
  const C = BRAND.colours || {},
    S = BRAND.look?.scenes || {};
  const LOOK = {
    paper: C.paper || '#f7f3ee',
    ink: C.ink || '#000000',
    // the pencil and a cut-out's ground: the brand's signature colour
    pencil: C.signature || '#89ddfa',
    ground: S.ground || C.signature || '#89ddfa',
    caption: {
      bg: S.caption?.alt || C.signature || '#ffffff',
      ink: S.caption?.ink || C.ink || '#000000',
    },
    tag: { bg: S.tag?.bg || '#000000', ink: S.tag?.ink || '#ffffff' },
    // the film base: near-black reversal rebate with the slightest cool cast, light edge printing
    base: ['#16181c', '#0c0d10', '#0a0b0d'],
    rim: '#3a3d44',
    sheen: '#2a2d33',
    print: '#efe9df',
    // per size of frame: where the words start, where the film may reach, the zoom's scale and the foot of its piece
    story: { top: 266, foot: 1880, zoom: 30, pieceFoot: 1370, words: 1412 },
    feed: { top: 52, foot: 1320, zoom: 24, pieceFoot: 1018, words: 1056 },
    head: 140,
    accent: 72,
    capSize: 50,
    gap: 60, // between two strips
    glide: 16, // px a beat the strips glide past each other
    nailMargin: 0.05,
    rot: [-1.3, 1.1],
  };
  const CUT = POST.cut || [];
  const faults = [],
    fault = (m) => faults.includes(m) || faults.push(m);
  const fmt = () => (F.h > F.w * 1.5 ? 'story' : 'feed');
  const L = () => LOOK[fmt()];
  const headFace = () => `900 1px '${FACE().headline}'`;
  const accentFace = () => `400 1px '${BRAND.fonts?.accent || 'Rock Salt'}'`;
  const capFace = () => `600 1px ${SMALL()}`;
  const esc = (t) =>
    String(t).replace(
      /[&<>"]/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c],
    );

  // the scenes laid end to end; each zoom takes the marked frame of the roll before it
  let at0 = 0;
  const spans = CUT.map((c, i) => {
    const s = { ...c, i, from: at0, to: at0 + c.beats };
    at0 += c.beats;
    return s;
  });
  const frameOf = (f) => (typeof f === 'string' ? { pic: f } : { ...f });
  for (const s of spans) {
    if (s.scene === 'roll') {
      s.strips = (s.strips || []).map((st) => (st || []).map(frameOf));
      if (!s.strips.length || s.strips.length > 2)
        fault(`roll ${s.i + 1}: one or two strips of film, each of one to four frames`);
      for (const st of s.strips)
        if (!st.length || st.length > 4) fault(`roll ${s.i + 1}: a strip holds one to four frames`);
      if (s.mark && !s.strips[s.mark[0]]?.[s.mark[1]])
        fault(`roll ${s.i + 1}: "mark" [${s.mark}] names no frame on its strips`);
      for (const f of s.strips.flat()) {
        const p = LIB[f.pic];
        if (!p) fault(`no picture "${f.pic}" in the library`);
        else if (!['work', 'shop'].includes(p.kind))
          fault(
            `${f.pic}: the film holds the shop's own pictures (library kind "work" or "shop"); a found picture is never shown as the shop's film`,
          );
        else if (f.ground && !p.cut)
          fault(`${f.pic}: "ground" needs its cut-out (pictures/${f.pic}-cut.png)`);
      }
    } else if (s.scene === 'zoom') {
      const r = spans[s.i - 1];
      if (r?.scene !== 'roll' || !r.mark)
        fault(
          `zoom ${s.i + 1}: a zoom comes right after a roll with a "mark", and fills the screen with that frame`,
        );
      else s.roll = r;
      if (s.head) fault(`zoom ${s.i + 1}: a zoom carries a line, not a headline`);
    } else if (s.scene !== 'sign')
      fault(`scene ${s.i + 1}: no scene "${s.scene}" in the film strip`);
  }
  if (!spans.length || spans[spans.length - 1].scene !== 'sign')
    fault('the film has no closing sign: end the cut with { "scene": "sign" }');
  const pictures = [
    ...new Set(
      spans.filter((s) => s.scene === 'roll').flatMap((s) => s.strips.flat().map((f) => f.pic)),
    ),
  ].filter((id) => LIB[id]);

  // the file a frame shows: its cut-out on the ground, else its photograph
  const fileOf = (f) => `/pictures/${f.pic}${f.ground ? '-cut.png' : '.jpg'}`;
  const widthOf = (f) =>
    (typeof keep !== 'undefined' && keep.find((i) => i.src.endsWith(fileOf(f)))?.naturalWidth) ||
    LIB[f.pic]?.px ||
    1200;
  // a frame's crop in a window of w x h px: the sheet point at the window's middle and the scale. Round the nails
  // with a margin, as large as the picture's own pixels allow; a photograph always covers its window, a cut-out's
  // straight edges (library `box`, `touches`) stay out of it
  const crop = (f, w, h) => {
    const p = LIB[f.pic] || { h: 1200 },
      nb = Array.isArray(p.nailBox) ? p.nailBox : null,
      sharp = (0.97 * widthOf(f)) / 1200,
      m = LOOK.nailMargin,
      cover = Math.max(w / 1200, h / p.h);
    let k = nb
      ? Math.min((w * (1 - 2 * m)) / (nb[2] - nb[0]), (h * (1 - 2 * m)) / (nb[3] - nb[1]))
      : cover;
    k = Math.min(k, sharp);
    if (!f.ground) k = Math.max(k, cover);
    if (k > sharp * 1.0001) fault(`${f.pic} (${fmt()}): its photograph is too small for its frame`);
    let [cx, cy] = f.focus || (nb ? [(nb[0] + nb[2]) / 2, (nb[1] + nb[3]) / 2] : [600, p.h / 2]);
    const hw = w / 2 / k,
      hh = h / 2 / k,
      lim = (v, lo, hi) => (lo > hi ? (lo + hi) / 2 : Math.min(Math.max(v, lo), hi));
    if (!f.ground) {
      cx = lim(cx, hw, 1200 - hw);
      cy = lim(cy, hh, p.h - hh);
    } else if (Array.isArray(p.box)) {
      const t = p.touches || '',
        [x0, y0, x1, y1] = p.box;
      if (t.includes('L')) cx = Math.max(cx, x0 + 2 + hw);
      if (t.includes('R')) cx = Math.min(cx, x1 - 2 - hw);
      if (t.includes('T')) cy = Math.max(cy, y0 + 2 + hh);
      if (t.includes('B')) cy = Math.min(cy, y1 - 2 - hh);
      if (
        (t.includes('L') && cx - hw < x0 + 2) ||
        (t.includes('R') && cx + hw > x1 - 2) ||
        (t.includes('T') && cy - hh < y0 + 2) ||
        (t.includes('B') && cy + hh > y1 - 2)
      )
        fault(`${f.pic} (${fmt()}): a straight edge of its photograph shows in its frame`);
    }
    if (nb) {
      const X = (sx) => w / 2 + (sx - cx) * k,
        Y = (sy) => h / 2 + (sy - cy) * k;
      if (X(nb[0]) < -1 || X(nb[2]) > w + 1 || Y(nb[1]) < -1 || Y(nb[3]) > h + 1)
        fault(
          `${f.pic} (${fmt()}): its nails do not fit one frame: set "focus" on the nails, or choose another picture`,
        );
    }
    return { at: [cx, cy], k };
  };

  // the film base of a strip of n frames, drawn in millimetres and scaled to s px a millimetre
  let uid = 0;
  const lengthOf = (n) => MM.lead + n * MM.pitch - 2 + MM.tail;
  const film = (n, s, first = 1) => {
    const id = `fs${uid++}`,
      len = lengthOf(n),
      perfs = [],
      y0 = MM.lead - 1;
    for (let k = -1; k < n * 8 + 2; k++) {
      const py = y0 + k * MM.perfPitch + (MM.perfPitch - MM.perfH) / 2;
      if (py < -0.01 || py + MM.perfH > len + 0.01) continue;
      for (const px of [MM.perfEdge, MM.w - MM.perfEdge - MM.perfW]) perfs.push([px, py]);
    }
    const r = (x, y, w, h, a) =>
      `<rect x="${+x.toFixed(3)}" y="${+y.toFixed(3)}" width="${+w.toFixed(3)}" height="${+h.toFixed(3)}" ${a}/>`;
    const word = esc(String(BRAND.name || BRAND.end?.word || '').toUpperCase());
    const print = (t, x, y, size = 1.05) =>
      `<text transform="translate(${x} ${+y.toFixed(3)}) rotate(90)" font-family="${FACE().text}" font-weight="600" font-size="${size}" letter-spacing="0.12" fill="${LOOK.print}" fill-opacity="0.88" dominant-baseline="central">${t}</text>`;
    let edge = '';
    for (let i = 0; i < n; i++) {
      const iy = MM.lead + i * MM.pitch,
        num = first + i;
      edge +=
        print(num, 1, iy + 1.2) +
        print(`▸${num}A`, 1, iy + 20.2) +
        print(word, 1, iy + 8.2, 0.95) +
        print(num, MM.w - 1, iy + 1.2) +
        print(`▸${num}A`, MM.w - 1, iy + 20.2);
      // a drawn code track, not a real maker's code
      for (let b = 0; b < 11; b++)
        if ([1, 0, 1, 1, 0, 1, 0, 0, 1, 1, 0][(b + num) % 11])
          edge += r(
            MM.w - 1.55,
            iy + 26 + b * 0.62,
            1.1,
            0.38,
            `fill="${LOOK.print}" fill-opacity="0.8"`,
          );
    }
    return (
      `<svg style="left:0;top:0;width:${MM.w * s}px;height:${len * s}px;overflow:visible" viewBox="0 0 ${MM.w} ${+len.toFixed(3)}">` +
      `<defs><mask id="${id}m" maskUnits="userSpaceOnUse" x="-1" y="-1" width="${MM.w + 2}" height="${len + 2}">${r(0, 0, MM.w, len, 'fill="#fff"')}${perfs.map(([x, y]) => r(x, y, MM.perfW, MM.perfH, 'rx="0.5" fill="#000"')).join('')}</mask>` +
      `<linearGradient id="${id}b" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="${LOOK.base[0]}"/><stop offset="0.06" stop-color="${LOOK.base[1]}"/><stop offset="0.5" stop-color="${LOOK.base[2]}"/><stop offset="0.94" stop-color="${LOOK.base[1]}"/><stop offset="1" stop-color="${LOOK.base[0]}"/></linearGradient></defs>` +
      `<g mask="url(#${id}m)">${r(0, 0, MM.w, len, `fill="url(#${id}b)"`)}${perfs.map(([x, y]) => r(x - 0.06, y - 0.06, MM.perfW + 0.12, MM.perfH + 0.12, `rx="0.56" fill="none" stroke="${LOOK.rim}" stroke-width="0.12"`)).join('')}${edge}${r(0, 0, 0.18, len, `fill="${LOOK.sheen}"`)}${r(MM.w - 0.18, 0, 0.18, len, `fill="${LOOK.sheen}"`)}</g></svg>`
    );
  };
  // a frame's picture in its window (px in the strip), seen at opacity a
  const windowAt = (f, s, i, a = 1) => {
    if (a <= 0) return '';
    const w = MM.imgW * s,
      h = MM.imgH * s,
      q = crop(f, w, h),
      p = LIB[f.pic],
      o = { at: q.at, photo: !f.ground },
      // a photograph whose cut-out carries retouched skin shows that skin over it, as the stage's photo() does
      skin = !f.ground && p?.cut && p.finish?.skin === 'retouched';
    return `<div style="left:${MM.imgX * s}px;top:${(MM.lead + i * MM.pitch) * s}px;width:${w}px;height:${h}px;overflow:hidden;border-radius:${0.45 * s}px;opacity:${a};background:${f.ground ? LOOK.ground : LOOK.base[2]}">${pic(f.pic, w / 2, h / 2, q.k, o)}${skin ? pic(f.pic, w / 2, h / 2, q.k, { at: q.at }) : ''}</div>`;
  };
  // a whole strip at (x, y) px, turned rot degrees about its top left. o.vis(i): each frame's opacity
  const strip = (frames, x, y, s, rot, o = {}) =>
    `<div style="left:${x}px;top:${y}px;width:${MM.w * s}px;height:${lengthOf(frames.length) * s}px;transform:rotate(${rot}deg);transform-origin:0 0;opacity:${o.a ?? 1};filter:drop-shadow(0 ${0.16 * s}px ${0.28 * s}px rgba(0,0,0,.22))">${film(frames.length, s, o.first)}${frames.map((f, i) => windowAt(f, s, i, o.vis ? o.vis(i) : 1)).join('')}${o.extra || ''}</div>`;

  // the grease pencil: one loop round a frame, started at the top right, once round and past its start, as a hand
  // draws it; a superellipse so it hugs a 2:3 frame. Points in px about the frame's middle
  const loop = (s, seed = 0) => {
    const rx = 18.7 * s,
      ry = 22.6 * s,
      pts = [],
      a0 = -1.05,
      sweep = 2 * Math.PI + 0.75,
      N = 46;
    for (let k = 0; k <= N; k++) {
      const t = k / N,
        a = a0 + sweep * t,
        c = Math.cos(a),
        sn = Math.sin(a),
        ex = Math.sign(c) * Math.abs(c) ** 0.78,
        ey = Math.sign(sn) * Math.abs(sn) ** 0.78,
        wob = 1 + 0.018 * Math.sin(a * 3 + seed) + 0.012 * Math.sin(a * 7 + seed * 2);
      pts.push([rx * ex * wob * (1 + 0.045 * t), ry * ey * wob * (1 + 0.02 * t)]);
    }
    const f = (v) => +v.toFixed(2);
    let d = `M ${f(pts[0][0])} ${f(pts[0][1])}`;
    for (let k = 0; k < pts.length - 1; k++) {
      const p0 = pts[Math.max(0, k - 1)],
        p1 = pts[k],
        p2 = pts[k + 1],
        p3 = pts[Math.min(pts.length - 1, k + 2)];
      d += ` C ${f(p1[0] + (p2[0] - p0[0]) / 6)} ${f(p1[1] + (p2[1] - p0[1]) / 6)} ${f(p2[0] - (p3[0] - p1[0]) / 6)} ${f(p2[1] - (p3[1] - p1[1]) / 6)} ${f(p2[0])} ${f(p2[1])}`;
    }
    return d;
  };
  // the pencil drawn on by p (0..1) round the frame whose middle is (cx, cy) px in its strip; waxy, its grain sized
  // in screen pixels whatever the scale
  const pencil = (s, cx, cy, p, a = 1) => {
    if (p <= 0 || a <= 0) return '';
    const id = `wx${uid++}`,
      w = 1.05 * s;
    return (
      `<svg style="left:${cx}px;top:${cy}px;width:1px;height:1px;overflow:visible;opacity:${a}"><defs><filter id="${id}" x="-20%" y="-20%" width="140%" height="140%" filterUnits="objectBoundingBox">` +
      `<feTurbulence type="fractalNoise" baseFrequency="0.36" numOctaves="2" seed="7" result="n"/><feDisplacementMap in="SourceGraphic" in2="n" scale="${+(w * 0.36).toFixed(2)}" xChannelSelector="R" yChannelSelector="G" result="d"/>` +
      `<feTurbulence type="fractalNoise" baseFrequency="4.6" numOctaves="1" seed="3" result="g"/><feColorMatrix in="g" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -0.7 1.38" result="ga"/><feComposite in="d" in2="ga" operator="in"/></filter></defs>` +
      `<path d="${loop(s)}" pathLength="1" fill="none" stroke="${LOOK.pencil}" stroke-width="${+w.toFixed(2)}" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="1 1" stroke-dashoffset="${+(1 - p).toFixed(4)}" filter="url(#${id})"/></svg>`
    );
  };

  // the words of a roll: the headline (one line, its accent after it), the Thai line in the caption box under it,
  // and the tag; returns { html, foot } (foot: where the film may start)
  const headSize = (t) => Math.min(LOOK.head, fit(t, headFace(), 700, -0.035));
  const capFits = (t) => wide(t, capFace()) * LOOK.capSize + 48 <= F.w - 120;
  const words = (s, b) => {
    const x = 60;
    let y = L().top,
      html = '';
    if (s.head) {
      const size = headSize(s.head),
        e = go(b - s.from, 0.3, 0.4);
      if (size < 0.6 * LOOK.head)
        fault(`the headline "${s.head}" is too long: at most one short line`);
      html += text(esc(s.head), x, y, size, headFace(), LOOK.ink, {
        role: 'headline',
        ls: -0.035,
        a: e,
        style: `transform:translateY(${(1 - e) * 24}px)`,
      });
      if (s.accent) {
        const ax = x + wide(s.head, headFace(), -0.035) * size + 28,
          aw = wide(s.accent, accentFace()) * LOOK.accent;
        if (ax + aw > F.w - 40)
          fault(`the accent "${s.accent}" has no room after the headline "${s.head}" (${fmt()})`);
        else
          html += text(esc(s.accent), ax, y + size * 0.18, LOOK.accent, accentFace(), LOOK.ink, {
            role: 'headline',
            a: go(b - s.from, 0.9, 0.35),
            style: 'transform:rotate(-6deg);transform-origin:0 60%',
          });
      }
      y += size * 1.02 + 22;
    }
    if (s.line) {
      if (!capFits(s.line))
        fault(`the line "${s.line}" is too long for one row (${fmt()}): say it shorter`);
      html += say(esc(s.line), LOOK.caption.ink, {
        bg: LOOK.caption.bg,
        x,
        y,
        size: LOOK.capSize,
        in: go(b - s.from, s.head ? 2 : 0.3, 0.45, inOut),
      });
      y += LOOK.capSize * 1.5 + 16;
    }
    html += tag(x, y);
    return { html, foot: y + 58 + 34 };
  };
  const tag = (x, y, a = 1) =>
    text(esc(BRAND.shopLabel), x, y, 30, `600 1px ${SMALL()}`, LOOK.tag.ink, {
      role: 'shop',
      a,
      style: `background:${LOOK.tag.bg};padding:12px 20px 14px;line-height:1`,
    });

  // where a roll's strips stand at beat b: [{ frames, x, y, s, rot, first }] and the roll's words
  const rollLayout = (s, b) => {
    const w = words(s, b),
      n = s.strips.length,
      most = Math.max(...s.strips.map((st) => st.length)),
      glide = LOOK.glide * s.beats,
      room = L().foot - w.foot - glide,
      sc = Math.min(room / (lengthOf(most) + 4), (F.w - 160 - (n - 1) * LOOK.gap) / (n * MM.w), 20),
      wide2 = n * MM.w * sc + (n - 1) * LOOK.gap,
      x0 = (F.w - wide2) / 2,
      t = cl((b - s.from) / s.beats),
      enter = go(b - s.from, 0, 0.6);
    if (sc * MM.imgW < 150)
      fault(
        `roll ${s.i + 1}: the frames come out too small (${fmt()}): fewer frames or fewer words`,
      );
    const list = s.strips.map((frames, i) => {
      // the first strip glides up, the second down, past each other; each comes in from its own side
      // the strips hang under the words (the pencil's reach, 4 mm, kept clear of them), the foot of the frame left
      // to the paper
      const dir = i % 2 ? 1 : -1,
        len = lengthOf(frames.length) * sc,
        base = w.foot + 4 * sc + Math.min(40, Math.max(0, (room - 4 * sc - len) / 2)) + glide / 2;
      return {
        frames,
        x: x0 + i * (MM.w * sc + LOOK.gap),
        y: base + dir * glide * (t - 0.5) + -dir * (1 - enter) * 90,
        s: sc,
        rot: LOOK.rot[i % 2],
        a: enter,
        first: 1 + i * 6,
      };
    });
    return { words: w, list };
  };
  // the middle of frame f of a placed strip, in the frame's px (its turn included)
  const middle = (st, f) => {
    const lx = (MM.imgX + MM.imgW / 2) * st.s,
      ly = (MM.lead + f * MM.pitch + MM.imgH / 2) * st.s,
      r = (st.rot * Math.PI) / 180;
    return [st.x + lx * Math.cos(r) - ly * Math.sin(r), st.y + lx * Math.sin(r) + ly * Math.cos(r)];
  };
  const MARK = 1.4; // beat of the roll on which the pencil starts
  const roll = (s, b, o = {}) => {
    const { words: w, list } = rollLayout(s, b);
    let html = '';
    list.forEach((st, i) => {
      const marked = s.mark && s.mark[0] === i,
        lx = (MM.imgX + MM.imgW / 2) * st.s,
        extra = marked
          ? pencil(
              st.s,
              lx,
              (MM.lead + s.mark[1] * MM.pitch + MM.imgH / 2) * st.s,
              go(b - s.from, MARK, 0.5, inOut),
            )
          : '';
      html += strip(st.frames, st.x, st.y, st.s, st.rot, { a: st.a, first: st.first, extra });
    });
    return html + (o.words === false ? '' : w.html);
  };

  // the zoom: the camera pushes from the marked frame on the roll's last beat into that frame alone, cut from its
  // strip, on the paper; then leans in and out on the beat so the frame never stands still
  const PUSH = 1.2,
    LEAN = 4.5;
  const lean = (t) => {
    const k = Math.floor((t - PUSH) / LEAN),
      u = inOut((t - PUSH - k * LEAN) / 0.6);
    return k <= 0 ? 1 : k % 2 ? lerp(1, 1.12, u) : lerp(1.12, 1, u);
  };
  const zoomAt = (s, b) => {
    const r = s.roll,
      t = b - s.from,
      from = rollLayout(r, r.to - 1e-3).list[r.mark[0]],
      [mx, my] = middle(from, r.mark[1]),
      e = inOut(t / PUSH);
    // LEAN beats after it arrives the camera leans 12% closer, LEAN beats later back, and so on
    const s1 = L().zoom * lean(t),
      sc = lerp(from.s, s1, e),
      // the piece's foot stays put while it leans, so the words under it stay clear
      cy1 = L().pieceFoot - (MM.imgH / 2 + 1) * s1,
      cx = lerp(mx, F.w / 2, e),
      cy = lerp(my, cy1, e),
      rot = lerp(from.rot, 0, e);
    return { from, sc, cx, cy, rot, e, t };
  };
  const zoom = (s, b) => {
    const r = s.roll;
    if (!r) return fill(LOOK.paper);
    const z = zoomAt(s, b),
      f = r.strips[r.mark[0]][r.mark[1]],
      rest = 1 - cl(z.t / 0.35);
    // everything else on the sheet fades before the push could carry it off the frame
    let html = '';
    if (rest > 0) {
      const { list, words: w } = rollLayout(r, r.to - 1e-3);
      // the roll's words go with it
      html += `<div style="inset:0;opacity:${rest}">${w.html}</div>`;
      list.forEach((st, i) => {
        const k = z.sc / st.s,
          // where this strip lands when the camera, scaled by k about the marked frame, moves it
          [mx, my] = middle(z.from, r.mark[1]),
          x = z.cx + (st.x - mx) * k,
          y = z.cy + (st.y - my) * k;
        html += strip(st.frames, x, y, z.sc, st.rot + (z.rot - z.from.rot), {
          a: rest,
          first: st.first,
          vis: (j) => (i === r.mark[0] && j === r.mark[1] ? 0 : 1),
        });
      });
    }
    // the marked frame alone, cut from its strip: the frame and a millimetre of film each side
    const r2 = (z.rot * Math.PI) / 180,
      lx = (MM.imgX + MM.imgW / 2) * z.sc,
      ly = (MM.lead + MM.imgH / 2) * z.sc,
      x = z.cx - (lx * Math.cos(r2) - ly * Math.sin(r2)),
      y = z.cy - (lx * Math.sin(r2) + ly * Math.cos(r2));
    html += strip([f], x, y, z.sc, z.rot, {
      first: r.mark[1] + 1 + r.mark[0] * 6,
      extra: pencil(z.sc, lx, ly, 1, 1 - cl(z.t / 0.4)),
    });
    const wy = L().words;
    if (s.line && !capFits(s.line))
      fault(`the line "${s.line}" is too long for one row (${fmt()}): say it shorter`);
    return (
      fill(LOOK.paper) +
      html +
      (s.line
        ? say(esc(s.line), LOOK.caption.ink, {
            bg: LOOK.caption.bg,
            x: 60,
            y: wy,
            size: LOOK.capSize,
            in: go(z.t, PUSH - 0.2, 0.45, inOut),
          })
        : '') +
      tag(60, wy + LOOK.capSize * 1.5 + 16)
    );
  };

  const sceneAt = (b) => spans.find((s) => b < s.to) || spans[spans.length - 1];
  const draw = (b) => {
    uid = 0;
    const s = sceneAt(b);
    if (!s) return fill(LOOK.paper);
    if (s.scene === 'roll') return fill(LOOK.paper) + roll(s, b);
    if (s.scene === 'zoom') return zoom(s, b);
    return sign(b - s.from, { bg: LOOK.paper, ink: LOOK.ink, dot: LOOK.pencil });
  };
  // the stills: each roll once it has settled and its pencil is drawn; each zoom once it has arrived and again
  // after its first lean; the sign once whole. The feed: each zoom once it has arrived
  const r2 = (x) => Math.round(x * 100) / 100;
  const keyList = () =>
    spans
      .flatMap((s) =>
        s.scene === 'roll'
          ? [s.from + Math.max(MARK + 0.8, s.beats * 0.85)]
          : s.scene === 'zoom'
            ? [
                s.from + PUSH + 0.6,
                ...(s.beats > PUSH + LEAN + 1 ? [s.from + PUSH + LEAN + 0.8] : []),
              ]
            : [s.from + s.beats * 0.85],
      )
      .filter((x) => x < at0)
      .map(r2);
  return {
    faults,
    // where each roll stood its strips on its last beat, and each zoom its frame, for a template to keep
    places: () =>
      spans.map((s) =>
        s.scene === 'roll'
          ? rollLayout(s, s.to - 1e-3).list.map((st) => ({
              x: r2(st.x),
              y: r2(st.y),
              s: r2(st.s),
              rot: st.rot,
            }))
          : s.scene === 'zoom' && s.roll
            ? (() => {
                const z = zoomAt(s, s.from + PUSH);
                return { cx: r2(z.cx), cy: r2(z.cy), s: r2(z.sc) };
              })()
            : null,
      ),
    google: [],
    faces: [[`400 100px '${BRAND.fonts?.accent || 'Rock Salt'}'`, 'Ag8']],
    pictures,
    scenes: spans.map((s) => [s.beats, s.from, s.to]),
    keys: keyList(),
    feed: spans.filter((s) => s.scene === 'zoom' && s.roll).map((s) => r2(s.from + PUSH + 0.6)),
    draw,
    // the world moves every picture itself (glide, push, lean): the stage's slow push-in would undo a lean
    push: false,
    parts: {
      MM,
      LOOK,
      spans,
      crop,
      film,
      lengthOf,
      loop,
      pencil,
      rollLayout,
      middle,
      zoomAt,
      lean,
      keyList,
      capFits,
      headSize,
    },
  };
})();
