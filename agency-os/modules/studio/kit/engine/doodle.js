// The house world `doodle` (Doodle Room, the founder's pick of 19 Dec 2026): a real cut-out person in a small room
// drawn in crayon on the brand's paper. The room is drawn by code, never clip art: one room in true one-point
// perspective, projected again from every frame's camera, so its lines keep their weight when the camera moves.
// Its colours are the brand's: the paper (colours.paper), the line (colours.ink), the colouring in the signature
// colour (colours.signature); brand.json `look.doodle` sets any of the house values below, key by key.
//
// post.cut: [{ scene, beats, ... }]
//   room:  { pic?, print?, head, accent?, line?, view?, place? }  the room draws itself on the beat, one object a
//          beat (walls, window, desk, chair, the framed print, the rug), round `pic`, a cut-out person standing or
//          crouching on the drawn floor; `print` hangs in the frame on the wall (the shop's work, small). The camera
//          comes slowly in. A room after a room or a print is drawn already. view: wide | near | back | { x, z, py }
//   print: { pic, head, accent?, line?, at?, zoom? }  the picture on the wall lifts off it into a white-mount card
//          that fills the frame: here the shop's nails go large. Part way through it cuts closer round the nails
//   sign:  { pic?, line? }  the brand's closing sign over the room seen from further back: its name with a drawn
//          underline, the place and LINE, and the Thai line
// `at` is the focus on the picture's 1200-wide sheet (the nails, `nailBox`, unless set). A cut-out print stands on
// the signature colour; a picture whose cut-out must not be shown alone (library `close: "photo"`) as its photograph.
// The engine stands the person where no words fall on them, their face or the print, and keeps every nail inside
// its frame; where it cannot, the film reports a fault. A sitter is placed by the library's `floor` ([x, y] on the
// sheet, the floor point under the feet) and `heightM` (metres from it to the top of its `box`); without them it
// guesses, and film.mjs flags the picture (check.mjs checkSitters). `place` keeps where a template's sitter stood.
W.doodle = (() => {
  const C = BRAND.colours || {};
  // the house defaults
  const LOOK = {
    paper: C.paper || C.ground?.[0] || '#f7f3ee',
    ink: C.ink || '#000000',
    colour: C.signature || C.ground?.[1] || '#89ddfa',
    // a shadow is graphite, not the ink: soft enough to read as light on the floor
    shade: '#2a2a2a',
    mount: '#ffffff',
    weight: 4.2,
    headline: { weight: 800, size: 262, feedSize: 210, x: 62, top: -10, ls: -0.045, width: 900 },
    accent: { size: 84, feedSize: 66, turn: -6, gap: 24, at: 1.5, every: true },
    // the Thai line's box takes the signature colour, the tag the ink (the client's guide: sky blue box on cream)
    caption: { size: 46, bg: null, ink: null, every: true },
    tag: { bg: null, ink: '#ffffff' },
    // the room draws one object every `every` beats, each in `stroke` beats
    every: 1,
    stroke: 0.6,
    // metres the camera comes in over a room scene
    dolly: 0.3,
    // the feed's camera is longer: its sitter fills enough of the frame to hold it (a feed picture holds a photograph
    // over 30% of the frame, the brand's rules/feed-holds-picture.mjs)
    cam: { y: 0.9, story: { f: 1400, py: 945 }, feed: { f: 1440, py: 698, floorNear: 1.6 } },
    // the room is seen from the middle, a step to either side, or from further back (the sign). A camera nearer
    // than the wide one cannot show the wall between the headline and the Thai line
    views: {
      wide: { x: 0, z: 0 },
      left: { x: -0.3, z: 0 },
      right: { x: 0.3, z: 0 },
      back: { x: 0, z: -1 },
    },
    // metres: X right, Y up from the floor, Z away from the camera
    room: {
      wallZ: 3.4,
      wallX: 1.15,
      wallY: 2.45,
      window: { x0: -1.02, x1: -0.58, y0: 1.16, y1: 1.86 },
      desk: { x0: -1.04, x1: -0.54, z0: 3.0, top: 0.74 },
      chair: { x: -0.2, z: 2.98, rot: -14 },
      frame: { x0: -0.45, x1: 0.33, y0: 1.18, y1: 1.8 },
      // the rug under a sitter, as shares of the sitter's width
      rug: { rx: 0.5, rz: 0.3, back: 0.05 },
    },
    // where a sitter may stand: depth Z, and the places across the floor tried, the house place first
    // (the feed's sitter stands a little nearer, to hold the frame)
    sitter: { Z: 2.5, feedZ: 2.4, xs: [0.3, 0.35, 0.25, 0.4, 0.45, 0.15, 0.55, 0, -0.15] },
    // the print as a card: its right margin, turn, white mount, the room it keeps from the headline and the caption,
    // its shape, the beat share at which it cuts closer, how much closer, and its slow drift
    card: {
      right: 130,
      rot: 2,
      mount: 22,
      gap: 60,
      foot: 90,
      ratio: 0.8,
      lift: 0.7,
      cut: 0.55,
      closer: 1.6,
      drift: 0.06,
    },
    nailMargin: 16,
    sharp: 0.97,
  };
  for (const [k, v] of Object.entries(BRAND.look?.doodle || {}))
    LOOK[k] =
      v && typeof v === 'object' && !Array.isArray(v) && LOOK[k] && typeof LOOK[k] === 'object'
        ? { ...LOOK[k], ...v }
        : v;
  LOOK.caption.bg ??= LOOK.colour;
  LOOK.caption.ink ??= LOOK.ink;
  LOOK.tag.bg ??= LOOK.ink;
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
  const sitterZ = () => (fmtOf() === 'feed' ? (LOOK.sitter.feedZ ?? LOOK.sitter.Z) : LOOK.sitter.Z);
  const where = (c) => `${c.pic || c.scene} (${fmtOf()})`;

  // ---- numbers that repeat: a seeded random, so every frame draws the same strokes ----------------------------
  const rng = (seed) => {
    let s = seed >>> 0;
    return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
  };
  const seedOf = (t) => {
    let h = 2166136261;
    for (const ch of String(t)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
    return h >>> 0;
  };
  const f1 = (v) => (Math.round(v * 10) / 10).toString();

  // ---- the camera: one-point perspective, metres to pixels ----------------------------------------------------
  const NEAR = 0.12;
  const camera = (c) => ({
    ...c,
    p(X, Y, Z) {
      const d = Z - c.z;
      return [c.px + (c.f * (X - c.x)) / d, c.py - (c.f * (Y - c.y)) / d, d];
    },
  });
  // a segment cut where it passes the camera's near plane; null when all of it lies behind
  const clipSeg = (a, b, cz) => {
    const da = a[2] - cz,
      db = b[2] - cz;
    if (da < NEAR && db < NEAR) return null;
    if (da < NEAR) {
      const t = (NEAR - da) / (db - da);
      a = a.map((v, i) => v + (b[i] - v) * t);
    }
    if (db < NEAR) {
      const t = (NEAR - db) / (da - db);
      b = b.map((v, i) => v + (a[i] - v) * t);
    }
    return [a, b];
  };
  const viewOf = (v) =>
    v && typeof v === 'object' ? { x: 0, z: 0, ...v } : LOOK.views[v] || LOOK.views.wide;
  // the camera of a view in this size of frame, come `dz` metres closer
  const camOf = (view, dz = 0) => {
    const v = viewOf(view),
      k = LOOK.cam[fmtOf()];
    const cam = camera({
      x: v.x || 0,
      y: LOOK.cam.y,
      z: (v.z || 0) + dz,
      f: k.f,
      px: F.w / 2,
      py: k.py + (v.py || 0),
    });
    // the side floor lines run toward the camera, and stop above the Thai line: a room is drawn round its words,
    // never through them
    const stop = F.label - 40,
      words = stop > cam.py ? cam.z + (cam.f * cam.y) / (stop - cam.py) : Infinity;
    cam.floorNear = Math.max(cam.z + 0.2, v.floorNear ?? k.floorNear ?? -Infinity, words);
    return cam;
  };

  // ---- the pen: crayon strokes as SVG, in three layers (colouring, shadow, line) -------------------------------
  const pen = (cam, idp) => {
    const L = { fill: [], shadow: [], ink: [] },
      defs = [];
    let n = 0;
    const dash = (x) =>
      x >= 1
        ? ''
        : ` pathLength="1" stroke-dasharray="1 2" stroke-dashoffset="${(1 - x).toFixed(3)}"`;
    // a confident line: a slight overshoot at both ends, a tiny jitter and bow, an optional faint second pass.
    // It takes its eight random numbers before it is clipped, so the lines after it never change between frames
    const line = (a, b, o) => {
      const r = Array.from({ length: 8 }, o.R),
        on = o.on ?? 1,
        s = on > 0 && clipSeg(a, b, cam.z);
      if (!s) return;
      const P = cam.p(...s[0]),
        Q = cam.p(...s[1]),
        dx = Q[0] - P[0],
        dy = Q[1] - P[1],
        len = Math.hypot(dx, dy) || 1,
        ux = dx / len,
        uy = dy / len,
        ov = o.over ?? Math.min(10, len * 0.05),
        j = (v) => (v - 0.5) * 1.4,
        x1 = P[0] - ux * ov * (0.4 + r[0] * 0.6) + j(r[1]),
        y1 = P[1] - uy * ov * (0.4 + r[0] * 0.6) + j(r[2]),
        x2 = Q[0] + ux * ov * (0.4 + r[3] * 0.6) + j(r[4]),
        y2 = Q[1] + uy * ov * (0.4 + r[3] * 0.6) + j(r[5]),
        bow = (r[6] - 0.5) * Math.min(4, len * 0.012),
        mx = (x1 + x2) / 2 - uy * bow,
        my = (y1 + y2) / 2 + ux * bow,
        w = o.w ?? LOOK.weight,
        c = o.colour || LOOK.ink,
        layer = L[o.layer || 'ink'];
      layer.push(
        `<path d="M${f1(x1)},${f1(y1)} Q${f1(mx)},${f1(my)} ${f1(x2)},${f1(y2)}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" opacity="${o.op ?? 0.92}"${o.mask ? ` mask="url(#${o.mask})"` : ''}${dash(on)}/>`,
      );
      if (o.second)
        layer.push(
          `<path d="M${f1(x1 + 1.6)},${f1(y1 - 1)} Q${f1(mx + 1.6)},${f1(my - 0.8)} ${f1(x2 - 3.2)},${f1(y2 + 0.6)}" fill="none" stroke="${c}" stroke-width="${f1(w * 0.55)}" stroke-linecap="round" opacity="0.38"${dash(on)}/>`,
        );
    };
    const poly = (pts, o) => {
      for (let i = 0; i < pts.length - (o.open ? 1 : 0); i++)
        line(pts[i], pts[(i + 1) % pts.length], o);
    };
    const rect = (x0, y0, x1, y1, z, o) =>
      poly(
        [
          [x0, y0, z],
          [x1, y0, z],
          [x1, y1, z],
          [x0, y1, z],
        ],
        o,
      );
    const curve = (pts3, o) => {
      const on = o.on ?? 1,
        P = pts3.map((q) => cam.p(...q));
      if (on <= 0 || P.some((q) => q[2] < NEAR)) return;
      L[o.layer || 'ink'].push(
        `<path d="M${P.map((q) => `${f1(q[0])},${f1(q[1])}`).join(' L')}${o.close ? ' Z' : ''}" fill="none" stroke="${o.colour || LOOK.ink}" stroke-width="${o.w ?? LOOK.weight}" stroke-linecap="round" stroke-linejoin="round" opacity="${o.op ?? 0.92}"${dash(on)}/>`,
      );
    };
    // colouring: back-and-forth strokes clipped to a shape, `gapM` metres apart where the shape stands. Each stroke
    // keeps its own index and random numbers from the shape's middle, so a moving camera spreads them, never shuffles
    const hatch = (pts3, o) => {
      const on = o.on ?? 1,
        P = pts3.map((q) => cam.p(...q));
      if (on <= 0 || P.some((q) => q[2] < NEAR)) return;
      const id = `${idp}h${++n}`;
      defs.push(
        `<clipPath id="${id}"><path d="M${P.map((q) => `${f1(q[0])},${f1(q[1])}`).join(' L')} Z"/></clipPath>`,
      );
      const xs = P.map((q) => q[0]),
        ys = P.map((q) => q[1]),
        depth = P.reduce((a, q) => a + q[2], 0) / P.length,
        gap = Math.max(2.5, (o.gapM * cam.f) / depth),
        cx = (Math.min(...xs) + Math.max(...xs)) / 2,
        cy = (Math.min(...ys) + Math.max(...ys)) / 2,
        half =
          Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) / 2 + 30,
        ang = ((o.angle ?? -38) * Math.PI) / 180,
        ca = Math.cos(ang),
        sa = Math.sin(ang),
        kmax = Math.ceil(half / gap) + 1;
      let s = '';
      for (let k = -kmax; k <= kmax; k++) {
        // drawn on from one side to the other
        if ((k + kmax) / (2 * kmax) > on) continue;
        const r = rng(o.seed + (k + 4096) * 7919),
          t = (k + (r() - 0.5) * 0.5) * gap,
          ox = cx - sa * t,
          oy = cy + ca * t,
          a = (r() - 0.5) * 0.06,
          wv = (r() - 0.5) * 3,
          w = (o.w ?? LOOK.weight) * (0.8 + r() * 0.45),
          op = (o.op ?? 0.95) * (0.75 + r() * 0.25);
        s += `<path d="M${f1(ox - ca * half)},${f1(oy - sa * half + a * half)} Q${f1(ox - sa * wv)},${f1(oy + ca * wv)} ${f1(ox + ca * half)},${f1(oy + sa * half - a * half)}" stroke="${o.colour || LOOK.colour}" stroke-width="${f1(w)}" fill="none" opacity="${op.toFixed(2)}" stroke-linecap="round"/>`;
      }
      L[o.layer || 'fill'].push(`<g clip-path="url(#${id})">${s}</g>`);
    };
    return { L, defs, line, poly, rect, curve, hatch };
  };
  // the crayon: a gentle wobble, a ragged edge and the tooth of the paper. Its colours are computed in sRGB, or the
  // tooth comes out as sparse speckle (19 Dec 2026). `wax` is the softer one for colouring; `clean` trims the halo
  // of a cut-out's edge
  const filters = (idp) => {
    const box = `x="0" y="0" width="${F.w}" height="${F.h}" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB"`;
    return (
      `<filter id="${idp}cr" ${box}><feTurbulence type="fractalNoise" baseFrequency="0.022" numOctaves="2" seed="4" result="warp"/><feDisplacementMap in="SourceGraphic" in2="warp" scale="3.2" xChannelSelector="R" yChannelSelector="G" result="wob"/><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="1" seed="3" result="fine"/><feDisplacementMap in="wob" in2="fine" scale="1.8" xChannelSelector="R" yChannelSelector="G" result="rag"/><feTurbulence type="fractalNoise" baseFrequency="0.45" numOctaves="2" seed="11" result="tooth"/><feColorMatrix in="tooth" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  6 0 0 0 -2.1" result="toothA"/><feComposite in="rag" in2="toothA" operator="in"/></filter>` +
      `<filter id="${idp}wx" ${box}><feTurbulence type="fractalNoise" baseFrequency="0.02" numOctaves="2" seed="8" result="warp"/><feDisplacementMap in="SourceGraphic" in2="warp" scale="4" xChannelSelector="R" yChannelSelector="G" result="wob"/><feTurbulence type="fractalNoise" baseFrequency="0.5" numOctaves="2" seed="21" result="tooth"/><feColorMatrix in="tooth" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  5 0 0 0 -1.9" result="toothA"/><feComposite in="wob" in2="toothA" operator="in"/></filter>` +
      `<filter id="${idp}cl" color-interpolation-filters="sRGB"><feMorphology in="SourceAlpha" operator="erode" radius="0.8" result="e"/><feGaussianBlur in="e" stdDeviation="0.5" result="eb"/><feComposite in="SourceGraphic" in2="eb" operator="in"/></filter>`
    );
  };
  const IDP = 'dd';
  const sheet = (p) =>
    svg(
      `<defs>${filters(IDP)}${p.defs.join('')}</defs><g filter="url(#${IDP}wx)">${p.L.fill.join('')}</g><g filter="url(#${IDP}wx)">${p.L.shadow.join('')}</g><g filter="url(#${IDP}cr)">${p.L.ink.join('')}</g>`,
    );

  // ---- the room -------------------------------------------------------------------------------------------
  const ORDER = ['room', 'window', 'desk', 'chair', 'frame', 'rug'];
  // the frame's photograph window on the screen, for a camera
  const frameRect = (cam) => {
    const fr = LOOK.room.frame,
      z = LOOK.room.wallZ - 0.002,
      m = 0.053,
      a = cam.p(fr.x0 + m, fr.y1 - m, z),
      b = cam.p(fr.x1 - m, fr.y0 + m, z);
    return { x: a[0], y: a[1], w: b[0] - a[0], h: b[1] - a[1] };
  };
  // the rug's outline on the floor under a sitter `w` metres wide whose feet stand at (x, z)
  const rugAt = (x, z, w) => {
    const r = LOOK.room.rug,
      pts = [];
    for (let a = 0; a < 360; a += 6) {
      const q = (a * Math.PI) / 180;
      pts.push([x + Math.cos(q) * r.rx * w, 0, z + r.back + Math.sin(q) * r.rz * w]);
    }
    return pts;
  };
  // o: { on: { object: progress 0..1 }, sitter: { X, Z, w, shR, shZ } | null }
  const drawRoom = (cam, o) => {
    const P = pen(cam, IDP),
      R = LOOK.room,
      on = (k) => o.on?.[k] ?? 1,
      rand = (k) => rng(seedOf(k));
    const { wallZ, wallX, wallY } = R;
    if (on('room') > 0) {
      const g = { R: rand('room'), on: on('room') };
      P.line([-wallX, 0, wallZ], [wallX, 0, wallZ], { ...g, w: 4.4, second: true, over: 14 });
      P.line([-wallX, 0, wallZ], [-wallX, 0, cam.floorNear], { ...g, w: 4.4, over: 0 });
      P.line([wallX, 0, wallZ], [wallX, 0, cam.floorNear], { ...g, w: 4.4, over: 0 });
      // the wall corners fade upward, as crayon pressure eases off
      const top = cam.p(0, wallY, wallZ)[1],
        bot = cam.p(0, 0, wallZ)[1];
      P.defs.push(
        `<linearGradient id="${IDP}fg" gradientUnits="userSpaceOnUse" x1="0" y1="${f1(bot)}" x2="0" y2="${f1(top)}"><stop offset="0" stop-color="#fff"/><stop offset="0.6" stop-color="#fff"/><stop offset="1" stop-color="#000"/></linearGradient><mask id="${IDP}fm" maskUnits="userSpaceOnUse" x="0" y="0" width="${F.w}" height="${F.h}"><rect x="0" y="0" width="${F.w}" height="${F.h}" fill="url(#${IDP}fg)"/></mask>`,
      );
      for (const x of [-wallX, wallX])
        P.line([x, 0, wallZ], [x, wallY, wallZ], { ...g, w: 4.4, over: 4, mask: `${IDP}fm` });
      P.line([-wallX + 0.02, 0.09, wallZ], [wallX - 0.02, 0.09, wallZ], {
        ...g,
        w: 2.6,
        op: 0.6,
        over: 2,
      });
      for (const x of [-1.05, 1.05])
        P.line([x, 0, wallZ], [x, 0, wallZ - 0.55], { ...g, w: 2.4, op: 0.45, over: 0 });
    }
    if (on('window') > 0) {
      const w = R.window,
        z = wallZ - 0.001,
        g = { R: rand('window'), on: on('window'), w: 4.2 };
      P.hatch(
        [
          [w.x0 + 0.05, w.y1 - 0.05, z],
          [w.x1 - 0.05, w.y1 - 0.05, z],
          [w.x1 - 0.05, w.y0 + 0.42, z],
          [w.x0 + 0.05, w.y0 + 0.62, z],
        ],
        { on: on('window'), seed: seedOf('sky'), gapM: 0.024, angle: -30, op: 0.75, w: 3.6 },
      );
      P.rect(w.x0, w.y0, w.x1, w.y1, z, g);
      P.rect(w.x0 + 0.05, w.y0 + 0.05, w.x1 - 0.05, w.y1 - 0.05, z, {
        ...g,
        w: 2.6,
        op: 0.75,
        over: 2,
      });
      P.line([(w.x0 + w.x1) / 2, w.y0 + 0.05, z], [(w.x0 + w.x1) / 2, w.y1 - 0.05, z], {
        ...g,
        w: 3.2,
      });
      P.line(
        [w.x0 + 0.05, (w.y0 + w.y1) / 2 + 0.06, z],
        [w.x1 - 0.05, (w.y0 + w.y1) / 2 + 0.06, z],
        { ...g, w: 3.2 },
      );
      // the sill, standing out of the wall
      const s = [
        [w.x0 - 0.06, w.y0 - 0.035, wallZ - 0.07],
        [w.x1 + 0.06, w.y0 - 0.035, wallZ - 0.07],
        [w.x1 + 0.06, w.y0, wallZ - 0.07],
        [w.x0 - 0.06, w.y0, wallZ - 0.07],
      ];
      P.poly(s, { ...g, w: 3.4, over: 3 });
      P.line(s[3], [w.x0 - 0.06, w.y0, wallZ], { ...g, w: 3.4, over: 3 });
      P.line(s[2], [w.x1 + 0.06, w.y0, wallZ], { ...g, w: 3.4, over: 3 });
      const gx = w.x1 - 0.17,
        gy = w.y1 - 0.14;
      P.line([gx, gy, z], [gx + 0.09, gy + 0.07, z], { ...g, w: 2.6, op: 0.55, over: 0 });
      P.line([gx + 0.01, gy - 0.07, z], [gx + 0.07, gy - 0.025, z], {
        ...g,
        w: 2.6,
        op: 0.55,
        over: 0,
      });
    }
    if (on('desk') > 0) {
      const d = R.desk,
        z1 = wallZ - 0.01,
        t = d.top,
        th = 0.04,
        g = { R: rand('desk'), on: on('desk'), w: 4.2 };
      P.poly(
        [
          [d.x0, t, d.z0],
          [d.x1, t, d.z0],
          [d.x1, t, z1],
          [d.x0, t, z1],
        ],
        g,
      );
      P.line([d.x0, t - th, d.z0], [d.x1, t - th, d.z0], g);
      P.line([d.x0, t, d.z0], [d.x0, t - th, d.z0], { ...g, over: 1 });
      P.line([d.x1, t, d.z0], [d.x1, t - th, d.z0], { ...g, over: 1 });
      P.line([d.x0 + 0.04, t - th - 0.07, d.z0 + 0.03], [d.x1 - 0.04, t - th - 0.07, d.z0 + 0.03], {
        ...g,
        w: 2.6,
        op: 0.6,
        over: 1,
      });
      for (const x of [d.x0 + 0.035, d.x1 - 0.035]) {
        P.line([x, 0, d.z0 + 0.03], [x, t - th, d.z0 + 0.03], { ...g, w: 4.6, over: 1 });
        P.line([x, 0, z1 - 0.03], [x, t - th - 0.07, z1 - 0.03], { ...g, w: 3, op: 0.5, over: 0 });
      }
      // three bottles of polish in the signature colour
      const bz = d.z0 + 0.2;
      [
        [-0.07, 0.07],
        [0, 0.085],
        [0.07, 0.07],
      ].forEach(([dx, h], i) => {
        const x = d.x1 - 0.2 + dx,
          bw = 0.045;
        P.hatch(
          [
            [x, t, bz],
            [x + bw, t, bz],
            [x + bw, t + h, bz],
            [x, t + h, bz],
          ],
          { on: on('desk'), seed: seedOf('bottle' + i), gapM: 0.0096, w: 3.4, angle: -60 },
        );
        P.rect(x, t, x + bw, t + h, bz, { ...g, w: 2.8, over: 1 });
        P.rect(x + 0.012, t + h, x + bw - 0.012, t + h + 0.05, bz, { ...g, w: 2.8, over: 1 });
      });
      // a small white pot with a few leaves in line only (the brand's colours have no green)
      const px = d.x0 + 0.17,
        pz = d.z0 + 0.22,
        pr = 0.07,
        ph = 0.12,
        ring = (y, r, a0, a1) => {
          const out = [];
          for (let a = a0; a <= a1; a += 12) {
            const q = (a * Math.PI) / 180;
            out.push([px + Math.cos(q) * r, y, pz + Math.sin(q) * r]);
          }
          return out;
        };
      P.curve(ring(t + ph, pr, 0, 360), { on: on('desk'), w: 3, close: true });
      P.curve(ring(t, pr * 0.8, 180, 360), { on: on('desk'), w: 3 });
      P.line([px - pr, t + ph, pz], [px - pr * 0.8, t, pz], { ...g, w: 3, over: 0 });
      P.line([px + pr, t + ph, pz], [px + pr * 0.8, t, pz], { ...g, w: 3, over: 0 });
      for (const [dx, h, len] of [
        [-0.115, 0.1, 0.075],
        [-0.06, 0.17, 0.08],
        [0.015, 0.2, 0.085],
        [0.085, 0.15, 0.08],
        [0.125, 0.085, 0.07],
      ]) {
        const base = [px + dx * 0.15, t + ph - 0.01],
          ang = Math.atan2(h, dx),
          st = [base[0] + Math.cos(ang) * 0.045, base[1] + Math.sin(ang) * 0.045],
          tip = [st[0] + Math.cos(ang) * len, st[1] + Math.sin(ang) * len],
          nx = -Math.sin(ang),
          ny = Math.cos(ang),
          A = [],
          B = [];
        P.line([base[0], base[1], pz], [st[0], st[1], pz], { ...g, w: 2.6, over: 0 });
        for (let k = 0; k <= 10; k++) {
          const u = k / 10,
            w = 0.026 * Math.sin(Math.PI * Math.pow(u, 0.8)),
            x = st[0] + (tip[0] - st[0]) * u,
            y = st[1] + (tip[1] - st[1]) * u;
          A.push([x + nx * w, y + ny * w, pz]);
          B.push([x - nx * w, y - ny * w, pz]);
        }
        P.curve([...A, ...B.reverse()], { on: on('desk'), w: 2.8, close: true });
        P.curve(
          [
            [st[0], st[1], pz],
            [st[0] + Math.cos(ang) * len * 0.8, st[1] + Math.sin(ang) * len * 0.8, pz],
          ],
          { on: on('desk'), w: 1.6, op: 0.45 },
        );
      }
    }
    if (on('chair') > 0) {
      const c = R.chair,
        rot = (c.rot * Math.PI) / 180,
        ca = Math.cos(rot),
        sa = Math.sin(rot),
        T = (x, y, z) => [c.x + x * ca + z * sa, y, c.z - x * sa + z * ca],
        g = { R: rand('chair'), on: on('chair'), w: 4.2 },
        s = 0.2,
        seat = 0.46,
        sth = 0.045,
        top = 0.9,
        colour = { on: on('chair'), gapM: 0.013, angle: -28, w: 4.6 };
      P.hatch([T(-s, seat, -s), T(s, seat, -s), T(s, seat, s), T(-s, seat, s)], {
        ...colour,
        seed: seedOf('seat'),
      });
      P.poly([T(-s, seat, -s), T(s, seat, -s), T(s, seat, s), T(-s, seat, s)], g);
      P.line(T(-s, seat - sth, -s), T(s, seat - sth, -s), g);
      P.line(T(-s, seat, -s), T(-s, seat - sth, -s), { ...g, over: 1 });
      P.line(T(s, seat, -s), T(s, seat - sth, -s), { ...g, over: 1 });
      for (const x of [-s + 0.02, s - 0.02])
        P.line(T(x, seat - sth, -s + 0.02), T(x * 1.04, 0, -s - 0.005), { ...g, w: 4.4, over: 1 });
      for (const x of [-s + 0.02, s - 0.02]) {
        P.line(T(x, 0, s + 0.01), T(x, seat - sth, s - 0.02), { ...g, w: 3.4, op: 0.7, over: 0 });
        P.line(T(x, seat, s - 0.02), T(x * 1.02, top, s + 0.04), { ...g, w: 4.4, over: 1 });
      }
      const rail = [],
        rail2 = [];
      for (let i = 0; i <= 12; i++) {
        const u = -1 + (2 * i) / 12,
          bend = (1 - u * u) * 0.03;
        rail.push(T(u * (s - 0.02) * 1.02, top + 0.005, s + 0.04 + bend));
        rail2.push(T(u * (s - 0.02) * 1.01, top - 0.1, s + 0.025 + bend));
      }
      P.hatch([...rail, ...rail2.slice().reverse()], { ...colour, seed: seedOf('rail') });
      P.curve(rail, { on: on('chair'), w: 4.4 });
      P.curve(rail2, { on: on('chair'), w: 3.4 });
      P.line(T(-s + 0.03, 0.16, -s), T(s - 0.03, 0.16, -s), { ...g, w: 2.8, op: 0.7, over: 0 });
    }
    if (on('frame') > 0) {
      const fr = R.frame,
        z = wallZ - 0.002,
        m = 0.045,
        g = { R: rand('frame'), on: on('frame'), w: 4.4 };
      P.rect(fr.x0, fr.y0, fr.x1, fr.y1, z, { ...g, second: true });
      P.rect(fr.x0 + m, fr.y0 + m, fr.x1 - m, fr.y1 - m, z, { ...g, w: 2.6, op: 0.75, over: 2 });
      P.line([fr.x0 + 0.12, fr.y1, z], [(fr.x0 + fr.x1) / 2, fr.y1 + 0.05, z], {
        ...g,
        w: 2.4,
        op: 0.55,
        over: 0,
      });
      P.line([fr.x1 - 0.12, fr.y1, z], [(fr.x0 + fr.x1) / 2, fr.y1 + 0.05, z], {
        ...g,
        w: 2.4,
        op: 0.55,
        over: 0,
      });
    }
    if (on('rug') > 0 && o.sitter?.rug) {
      const pts = rugAt(o.sitter.X, o.sitter.Z, o.sitter.w);
      P.hatch(pts, {
        on: on('rug'),
        seed: seedOf('rug'),
        gapM: 0.0107,
        angle: -16,
        op: 0.85,
        w: 5,
      });
      P.curve(pts, {
        on: on('rug'),
        layer: 'fill',
        colour: LOOK.colour,
        w: 4,
        close: true,
        op: 0.95,
      });
    }
    // the sitter's shadow: graphite hatching in two flat ovals on the floor
    if (o.sitter) {
      const s = o.sitter,
        oval = (rx, rz) => {
          const pts = [];
          for (let a = 0; a < 360; a += 6) {
            const q = (a * Math.PI) / 180;
            pts.push([s.X + Math.cos(q) * rx, 0, s.Z + 0.03 + Math.sin(q) * rz]);
          }
          return pts;
        };
      P.hatch(oval(s.shR, s.shZ), {
        layer: 'shadow',
        colour: LOOK.shade,
        seed: seedOf('shadow'),
        gapM: 0.0091,
        angle: -12,
        op: 0.4,
        w: 3.2,
      });
      P.hatch(oval(s.shR * 0.72, s.shZ * 0.55), {
        layer: 'shadow',
        colour: LOOK.shade,
        seed: seedOf('shadow2'),
        gapM: 0.0076,
        angle: 28,
        op: 0.3,
        w: 3,
      });
    }
    return P;
  };

  // ---- pictures ------------------------------------------------------------------------------------------
  const widthOf = (id) =>
    keep.find((i) => i.src.endsWith(`/pictures/${id}-cut.png`))?.naturalWidth ||
    keep.find((i) => i.src.endsWith(`/pictures/${id}.jpg`))?.naturalWidth ||
    1200;
  const sharpOf = (id) => (LOOK.sharp * widthOf(id)) / 1200;
  const nailBox = (id) => (Array.isArray(LIB[id]?.nailBox) ? LIB[id].nailBox : null);
  const focusOf = (id, at) => {
    const n = nailBox(id);
    return at || (n ? [(n[0] + n[2]) / 2, (n[1] + n[3]) / 2] : [600, LIB[id].h / 2]);
  };
  // a cut-out stands on the signature colour; one whose cut-out must not stand alone, as its photograph
  const onPanel = (id) => {
    const p = LIB[id];
    return !!p.cut && p.close !== 'photo' && p.finish?.body !== 'FAIL';
  };
  // how a picture fills the window r at zoom z round its focus: { k, cx, cy }, the focus moved only as far as keeps
  // the window on the picture (so a cut-out's cut edges lie past the window's)
  const fitIn = (id, r, z = 1, at) => {
    const p = LIB[id],
      k = Math.min(z * Math.max(r.w / 1200, r.h / p.h), sharpOf(id)),
      f = focusOf(id, at);
    return {
      k,
      cx: Math.min(Math.max(f[0], r.w / 2 / k), 1200 - r.w / 2 / k),
      cy: Math.min(Math.max(f[1], r.h / 2 / k), p.h - r.h / 2 / k),
    };
  };
  // where the nails stand on the screen when a picture fills the window r: [x0, y0, x1, y1] or null
  const nailsIn = (id, r, q) => {
    const n = nailBox(id);
    if (!n) return null;
    return [
      r.x + r.w / 2 + (n[0] - q.cx) * q.k,
      r.y + r.h / 2 + (n[1] - q.cy) * q.k,
      r.x + r.w / 2 + (n[2] - q.cx) * q.k,
      r.y + r.h / 2 + (n[3] - q.cy) * q.k,
    ];
  };
  const inside = (b, r, m) =>
    b[0] >= r.x + m && b[2] <= r.x + r.w - m && b[1] >= r.y + m && b[3] <= r.y + r.h - m;
  // the largest zoom up to `want` at which every nail stays inside the window, a margin in
  const nailZoom = (id, r, want, at) => {
    let z = want;
    while (
      z > 1 &&
      nailsIn(id, r, fitIn(id, r, z, at)) &&
      !inside(nailsIn(id, r, fitIn(id, r, z, at)), r, LOOK.nailMargin)
    )
      z -= 0.01;
    return Math.max(1, z);
  };
  const panel = (id, r, o = {}) => {
    const q = fitIn(id, r, o.z, o.at);
    if (!onPanel(id))
      return photo(id, r.x, r.y, r.w, r.h, {
        cx: q.cx,
        cy: q.cy,
        k: o.z || 1,
        style: o.style || '',
      });
    return box(
      r.x,
      r.y,
      r.w,
      r.h,
      `overflow:hidden;background:${LOOK.colour};${o.style || ''}`,
      pic(id, r.w / 2, r.h / 2, q.k, { at: [q.cx, q.cy] }),
    );
  };

  // ---- the sitter ----------------------------------------------------------------------------------------
  // the box of what is opaque in a cut-out, on its 1200-wide sheet: the library's `box`, else measured once
  const boxes = {};
  const bodyBox = (id) => {
    if (boxes[id]) return boxes[id];
    const p = LIB[id];
    if (Array.isArray(p.box)) return (boxes[id] = p.box);
    const img = keep.find((i) => i.src.endsWith(`/pictures/${id}-cut.png`));
    let b = [0, 0, 1200, p.h];
    if (img && typeof document !== 'undefined') {
      const W2 = 300,
        H2 = Math.round((W2 * p.h) / 1200),
        cv = document.createElement('canvas');
      cv.width = W2;
      cv.height = H2;
      const g = cv.getContext('2d');
      g.drawImage(img, 0, 0, W2, H2);
      const d = g.getImageData(0, 0, W2, H2).data;
      let [x0, y0, x1, y1] = [W2, H2, -1, -1];
      for (let y = 0; y < H2; y++)
        for (let x = 0; x < W2; x++)
          if (d[4 * (y * W2 + x) + 3] > 128) {
            x0 = Math.min(x0, x);
            x1 = Math.max(x1, x);
            y0 = Math.min(y0, y);
            y1 = Math.max(y1, y);
          }
      if (x1 >= 0) b = [x0 * 4, y0 * 4, (x1 + 1) * 4, (y1 + 1) * 4];
    }
    return (boxes[id] = b);
  };
  // a sitter's floor point and size: the library's `floor` and `heightM`, else a guess from its box (feet at the
  // middle of its foot; a body much taller than wide stands, 1.6 m, else crouches or sits, 1.1 m)
  const sitterOf = (id) => {
    const p = LIB[id],
      b = bodyBox(id),
      hasFloor = Array.isArray(p.floor) && p.floor.length === 2 && p.floor.every(Number.isFinite),
      hasH = Number.isFinite(p.heightM) && p.heightM > 0,
      floor = hasFloor ? p.floor : [(b[0] + b[2]) / 2, b[3]],
      heightM = hasH ? p.heightM : b[3] - b[1] > 1.8 * (b[2] - b[0]) ? 1.6 : 1.1;
    return {
      id,
      box: b,
      floor,
      heightM,
      // sheet pixels a metre
      perM: Math.max(1, floor[1] - b[1]) / heightM,
      guessed: !hasFloor || !hasH,
    };
  };
  // where a sitter stands on the screen, its floor point at (X, 0, Z): the floor point, its scale on the sheet, its
  // body and its face as screen boxes
  const stand = (s, cam, X, Z) => {
    const P = cam.p(X, 0, Z),
      k = cam.f / s.perM / P[2],
      on = (b) => [
        P[0] + (b[0] - s.floor[0]) * k,
        P[1] + (b[1] - s.floor[1]) * k,
        P[0] + (b[2] - s.floor[0]) * k,
        P[1] + (b[3] - s.floor[1]) * k,
      ],
      face = LIB[s.id].face;
    return { x: P[0], y: P[1], k, body: on(s.box), face: Array.isArray(face) ? on(face) : null };
  };
  // how wide a sitter is in metres, and the shadow it throws on the floor
  const widthM = (s) => (s.box[2] - s.box[0]) / s.perM;
  const shadowOf = (s, X, Z, rug = true) => {
    const w = widthM(s);
    return {
      X: X + ((s.box[0] + s.box[2]) / 2 - s.floor[0]) / s.perM,
      Z,
      w,
      rug,
      shR: 0.42 * w,
      shZ: 0.2 * w,
    };
  };

  // ---- words ---------------------------------------------------------------------------------------------
  const headFace = () => `${LOOK.headline.weight} 1px '${FACE().headline}'`;
  const accentFace = () => `400 1px '${BRAND.fonts?.accent || 'Rock Salt'}'`;
  const small = () => `600 1px ${SMALL()}`;
  // where the headline and its accent stand: the accent beside the headline's end, a little below, or under it
  // when there is no room beside
  const headLayout = (c) => {
    const feed = fmtOf() === 'feed',
      H = LOOK.headline,
      size = Math.min(feed ? H.feedSize : H.size, fit(c.head || ' ', headFace(), H.width, H.ls)),
      y = F.y0 + H.top,
      w = wide(c.head || '', headFace(), H.ls) * size,
      out = { size, x: H.x, y, w, bottom: y + size * (/[gjpqy,]/.test(c.head || '') ? 1 : 0.88) };
    if (c.accent) {
      const s = feed ? LOOK.accent.feedSize : LOOK.accent.size,
        aw = wide(c.accent, accentFace()) * s,
        // beside the headline's end when the headline, a little smaller, leaves it room; else under its end
        room = F.w - 50 - H.x - LOOK.accent.gap - aw,
        small = Math.min(size, fit(c.head || ' ', headFace(), room, H.ls));
      if (small >= 0.85 * size) {
        const sw = (w * small) / size;
        Object.assign(out, { size: small, w: sw, bottom: y + (out.bottom - y) * (small / size) });
        out.accent = {
          x: H.x + sw + LOOK.accent.gap,
          y: y + small * 0.5,
          size: s,
          w: aw,
          h: s * 1.3,
        };
      } else
        out.accent = {
          x: Math.max(H.x, H.x + w - aw),
          y: y + size * 0.95,
          size: s,
          w: aw,
          h: s * 1.3,
        };
      out.bottom = Math.max(out.bottom, out.accent.y + out.accent.h);
    }
    return out;
  };
  const head = (c, b) => {
    const L = headLayout(c),
      x = go(b, 0, 0.4);
    return text(c.head, L.x, L.y, L.size, headFace(), LOOK.ink, {
      ls: LOOK.headline.ls,
      role: 'headline',
      a: x,
      style: `transform:translateY(${(1 - x) * 30}px)`,
    });
  };
  const accent = (c, b) => {
    const A = headLayout(c).accent;
    if (!A) return '';
    const x = go(b, Math.min(LOOK.accent.at, c.beats * 0.4), 0.35);
    return text(c.accent, A.x, A.y, A.size, accentFace(), LOOK.ink, {
      role: 'headline',
      a: x,
      style: `transform:rotate(${LOOK.accent.turn}deg) translateY(${(1 - x) * 20}px);transform-origin:0 50%`,
    });
  };
  const caption = (t, b) =>
    (t
      ? say(t, LOOK.caption.ink, {
          bg: LOOK.caption.bg,
          size: LOOK.caption.size,
          in: go(b, 0.15, 0.4),
        })
      : '') +
    shop(LOOK.tag.ink, {
      style: `background:${LOOK.tag.bg};padding:6px 24px 8px;margin-left:4px`,
    });
  // the boxes the words of a scene take on the screen, named for the fault that names them
  const zones = (c) => {
    const f = small(),
      cs = LOOK.caption.size,
      out = [
        {
          name: 'the tag',
          r: [60, F.label + 94, 60 + wide(BRAND.shopLabel, f) * 40 + 48, F.label + 148],
        },
      ];
    if (c.line)
      out.push({
        name: 'the Thai line',
        r: [56, F.label - 4, 56 + wide(c.line, f) * cs + 48, F.label - 4 + cs * 1.5],
        sky: true,
      });
    if (c.head) {
      const L = headLayout(c);
      out.push({
        name: 'the headline',
        r: [L.x, L.y + L.size * 0.15, L.x + L.w, L.y + L.size * 0.88],
      });
      if (L.accent)
        out.push({
          name: 'the accent word',
          r: [L.accent.x, L.accent.y, L.accent.x + L.accent.w, L.accent.y + L.accent.h],
        });
    }
    return out;
  };
  const meets = (a, b, m = 0) =>
    a[0] < b[2] + m && a[2] > b[0] - m && a[1] < b[3] + m && a[3] > b[1] - m;
  const rectBox = (r) => [r.x, r.y, r.x + r.w, r.y + r.h];

  // ---- where a sitter stands in a scene --------------------------------------------------------------------
  // where a sitter's shadow and rug lie: under the middle of its body, on the floor
  const middleX = (s, X) => X + ((s.box[0] + s.box[2]) / 2 - s.floor[0]) / s.perM;
  // whether the rug under a sitter at X would lie under a box of words at camera `cam`
  const rugUnder = (c, s, X, cam) => {
    const rug = rugAt(middleX(s, X), sitterZ(), widthM(s)).map((p) => cam.p(...p));
    return zones(c).some((z) =>
      rug.some(
        ([x, y]) => x > z.r[0] - 10 && x < z.r[2] + 10 && y > z.r[1] - 10 && y < z.r[3] + 10,
      ),
    );
  };
  // what standing at X costs: off the frame or past its own pixels 1e9, a word on the face 1e6, a word on the body
  // or the body over the print 10 each, a rug the words would stand on (it is then left out) 1. Judged as the
  // scene opens and as it ends
  const costAt = (c, s, X, why) => {
    const Z = sitterZ(),
      ends = c.scene === 'room' ? [0, LOOK.dolly] : [0];
    let n = 0;
    for (const dz of ends) {
      const cam = camOf(c.scene === 'sign' ? 'back' : c.view, dz),
        q = stand(s, cam, X, Z),
        zs = zones(c);
      if (rugUnder(c, s, X, cam)) n += 1;
      if (q.body[0] < 8 || q.body[2] > F.w - 8 || q.body[1] < 0) {
        n += 1e9;
        why?.add('the sitter runs off the frame');
      }
      if (q.k > sharpOf(c.pic)) {
        n += 1e9;
        why?.add('the sitter is drawn larger than its own pixels');
      }
      if (c.print) {
        const fr = rectBox(frameRect(cam));
        if (meets(q.body, fr, 8)) {
          n += 10;
          why?.add('the sitter stands over the print');
        }
      }
      for (const z of zs) {
        if (q.face && meets(z.r, q.face, 16)) {
          n += 1e6;
          why?.add(`${z.name} crosses the face`);
        }
        if (meets(z.r, q.body, 12)) {
          n += 10;
          why?.add(`${z.name} stands on the sitter`);
        }
      }
    }
    return n;
  };
  const placing = {};
  const placed = (c) => {
    const key = `${F.h}|${JSON.stringify(c)}`;
    if (placing[key]) return placing[key];
    const s = sitterOf(c.pic),
      kept = c.place?.[fmtOf()],
      tries = kept && Number.isFinite(kept.X) ? [kept.X] : LOOK.sitter.xs;
    let best = { n: Infinity, X: tries[0], why: [] };
    for (const X of tries) {
      const why = new Set(),
        n = costAt(c, s, X, why);
      if (n < best.n) best = { n, X, why: [...why] };
      if (n === 0) break;
    }
    if (best.n >= 10)
      fault(
        `${where(c)}: ${kept ? "at the template's place" : 'at every place tried'} ${best.why.join(', ')}: choose another sitter, shorter words or a scene without one`,
      );
    // the rug is coloured in: where words would stand on it (the Thai line's sky box would melt into it), the
    // room has none and the sitter stands on its shadow alone
    const ends = c.scene === 'room' ? [0, LOOK.dolly] : [0],
      rug = !ends.some((dz) =>
        rugUnder(c, s, best.X, camOf(c.scene === 'sign' ? 'back' : c.view, dz)),
      );
    return (placing[key] = { s, X: best.X, Z: sitterZ(), rug, kept: { X: best.X } });
  };
  const sitterImg = (c, cam) => {
    const q = placed(c),
      t = stand(q.s, cam, q.X, q.Z),
      tone = LIB[c.pic].tone;
    return pic(c.pic, t.x, t.y, t.k, {
      at: q.s.floor,
      filter: `${tone && tone !== 'none' ? tone + ' ' : ''}url(#${IDP}cl)`,
    });
  };

  // ---- the print in its frame on the wall ------------------------------------------------------------------
  const wallPrint = (c, cam, a) => {
    if (!c.print || !LIB[c.print] || a <= 0) return '';
    const r = frameRect(cam),
      key = `${F.h}|wall|${c.print}`;
    if (!placing[key]) {
      placing[key] = true;
      const n = nailsIn(c.print, r, fitIn(c.print, r));
      if (n && !inside(n, r, 2))
        fault(
          `${c.print} (${fmtOf()}, print on the wall): a nail runs out of the frame on the wall`,
        );
    }
    return panel(c.print, r, { style: `opacity:${a}` });
  };

  // ---- the card: a print lifted off the wall -----------------------------------------------------------------
  const cardRect = (c) => {
    const K = LOOK.card,
      top = headLayout(c).bottom + K.gap,
      bottom = F.label - K.foot,
      h = bottom - top,
      w = Math.min(F.w - 2 * K.right, Math.round(h * K.ratio));
    return { x: F.w - K.right - w, y: top, w, h };
  };
  // the white mount, a crayon border with overshoot at the corners, and a hatched shadow down and to the right
  const card = (r, rot, a) => {
    const R = rng(31),
      m = LOOK.card.mount * a,
      x = r.x - m,
      y = r.y - m,
      w = r.w + 2 * m,
      h = r.h + 2 * m,
      cx = x + w / 2,
      cy = y + h / 2,
      off = 22 * a;
    let shadow = '';
    for (let t = -h, i = 0; t < w + h; t += 6 + R() * 2, i++)
      shadow += `<path d="M${f1(x + t)},${f1(y + h + off + 10)} L${f1(x + t + h + 40)},${f1(y - 30)}" stroke="${LOOK.shade}" stroke-width="3" opacity="${(0.3 + R() * 0.12).toFixed(2)}"/>`;
    const pts = [
      [x, y],
      [x + w, y],
      [x + w, y + h],
      [x, y + h],
    ];
    let border = '';
    for (let i = 0; i < 4; i++) {
      const [ax, ay] = pts[i],
        [bx, by] = pts[(i + 1) % 4],
        L = Math.hypot(bx - ax, by - ay) || 1,
        ux = (bx - ax) / L,
        uy = (by - ay) / L,
        ov = 9 + R() * 6;
      border +=
        `<path d="M${f1(ax - ux * ov)},${f1(ay - uy * ov)} L${f1(bx + ux * ov)},${f1(by + uy * ov)}" stroke="${LOOK.ink}" stroke-width="4.6" stroke-linecap="round" fill="none" opacity="0.92"/>` +
        `<path d="M${f1(ax - ux * 3 + 1.5)},${f1(ay - uy * 3 - 1.2)} L${f1(bx + ux * 2 + 1.5)},${f1(by + uy * 2 - 1.2)}" stroke="${LOOK.ink}" stroke-width="2.4" stroke-linecap="round" fill="none" opacity="0.35"/>`;
    }
    return svg(
      `<defs><clipPath id="${IDP}sc"><path d="M${f1(x + off)},${f1(y + h)} L${f1(x + w)},${f1(y + h)} L${f1(x + w)},${f1(y + off)} L${f1(x + w + off)},${f1(y + off * 1.6)} L${f1(x + w + off)},${f1(y + h + off)} L${f1(x + off * 1.6)},${f1(y + h + off)} Z"/></clipPath></defs><g transform="rotate(${f1(rot)} ${f1(cx)} ${f1(cy)})"><g filter="url(#${IDP}wx)" clip-path="url(#${IDP}sc)">${shadow}</g><rect x="${f1(x)}" y="${f1(y)}" width="${f1(w)}" height="${f1(h)}" fill="${LOOK.mount}"/><g filter="url(#${IDP}cr)">${border}</g></g>`,
    );
  };
  // how much closer a print cuts, as large as keeps its nails inside the card at the end of its drift
  const shots = {};
  const printShot = (c) => {
    const key = `${F.h}|${JSON.stringify(c)}`;
    if (shots[key]) return shots[key];
    const r = cardRect(c),
      K = LOOK.card,
      most = nailZoom(c.pic, r, (c.zoom || K.closer) * (1 + K.drift), c.at) / (1 + K.drift),
      z = most >= 1.1 ? most : 1;
    const end = fitIn(c.pic, r, z * (1 + K.drift), c.at),
      first = fitIn(c.pic, r, 1, c.at);
    for (const q of [first, end]) {
      const n = nailsIn(c.pic, r, q);
      if (n && !inside(n, r, LOOK.nailMargin))
        fault(
          `${where(c)}: a nail runs out of the print: set "at" on the nails, or choose a picture with room round them`,
        );
      if (n)
        for (const zn of zones(c))
          if (meets(zn.r, n, 0)) fault(`${where(c)}: ${zn.name} stands on a nail`);
    }
    if (r.h < 0.3 * F.h)
      fault(`${where(c)}: the headline leaves the print too little room: say it shorter`);
    return (shots[key] = { r, z });
  };

  // ---- scenes --------------------------------------------------------------------------------------------
  const drawnBefore = (c) => !!c.before && ['room', 'print'].includes(c.before.scene);
  // how far each object of the room has drawn on at beat b of a scene: one object a beat, in ORDER; the frame only
  // round a print and the rug only under a sitter
  const progress = (c, b) => {
    const list = ORDER.filter((k) => (k !== 'frame' || c.print) && (k !== 'rug' || c.pic));
    return Object.fromEntries(
      ORDER.map((k) => {
        const i = list.indexOf(k);
        return [
          k,
          i < 0 ? 0 : drawnBefore(c) ? 1 : go(b, i * LOOK.every, LOOK.stroke, (x) => cl(x)),
        ];
      }),
    );
  };
  const scene = (c, b, view, dz) => {
    const cam = camOf(view, dz),
      on = progress(c, b),
      q = c.pic && LIB[c.pic] ? placed(c) : null,
      room = drawRoom(cam, {
        on,
        sitter: q ? shadowOf(q.s, q.X, q.Z, q.rug) : null,
      });
    return {
      cam,
      html: sheet(room) + wallPrint(c, cam, on.frame ?? 0) + (q ? sitterImg(c, cam) : ''),
    };
  };
  // the words of a room never stand on its print, from the first frame to the end of the camera's move
  const checked = {};
  const roomWords = (c) => {
    const key = `${F.h}|${JSON.stringify(c)}`;
    if (checked[key]) return;
    checked[key] = true;
    for (const dz of c.scene === 'room' ? [0, LOOK.dolly] : [0]) {
      const cam = camOf(c.scene === 'sign' ? 'back' : c.view, dz),
        fr = rectBox(frameRect(cam)),
        R = LOOK.room,
        // the floor line along the foot of the back wall, and the side floor lines down to the camera's feet
        floor = [
          [-R.wallX, R.wallX].map((x) => cam.p(x, 0, R.wallZ)),
          [-R.wallX, R.wallX].map((x) => [cam.p(x, 0, R.wallZ), cam.p(x, 0, cam.floorNear)]),
        ];
      const win = R.window,
        wa = cam.p(win.x0 - 0.06, win.y1, R.wallZ),
        wb = cam.p(win.x1 + 0.06, win.y0 - 0.035, R.wallZ),
        fa = cam.p(R.frame.x0, R.frame.y1 + 0.05, R.wallZ),
        fb = cam.p(R.frame.x1, R.frame.y0, R.wallZ);
      for (const z of zones(c)) {
        if (c.print && meets(z.r, fr, 6))
          fault(`${where(c)}: ${z.name} stands on the print on the wall`);
        if (
          meets(z.r, [wa[0], wa[1], wb[0], wb[1]], 6) ||
          (c.print && meets(z.r, [fa[0], fa[1], fb[0], fb[1]], 6))
        )
          fault(`${where(c)}: ${z.name} stands on the drawn window or frame: say it shorter`);
        if (z.name === 'the headline' || z.name === 'the accent word') continue;
        const crosses = (a, b) => {
          // a straight floor line within 12 px of a box of words, sampled along its length
          for (let t = 0; t <= 1; t += 0.02) {
            const x = a[0] + (b[0] - a[0]) * t,
              y = a[1] + (b[1] - a[1]) * t;
            if (x > z.r[0] - 12 && x < z.r[2] + 12 && y > z.r[1] - 12 && y < z.r[3] + 12)
              return true;
          }
          return false;
        };
        if (crosses(...floor[0]) || floor[1].some((s) => crosses(...s)))
          fault(`${where(c)}: the room's floor line runs through ${z.name}: choose another view`);
      }
    }
  };
  const roomScene = (c, b) => {
    roomWords(c);
    const dz = LOOK.dolly * inOut(b / c.beats),
      { html } = scene(c, b, c.view, dz);
    return fill(LOOK.paper) + html + head(c, b) + accent(c, b) + caption(c.line, b);
  };
  const printScene = (c, b) => {
    if (!c.pic || !LIB[c.pic]) {
      fault(`print (${fmtOf()}): a print needs a picture ("pic")`);
      return fill(LOOK.paper);
    }
    const cam = camOf('wide'),
      room = drawRoom(cam, { on: { frame: 0, rug: 0 } }),
      { r, z } = printShot(c),
      from = frameRect(cam),
      K = LOOK.card,
      x = c.before ? go(b, 0, K.lift) : 1,
      R = {
        x: lerp(from.x, r.x, x),
        y: lerp(from.y, r.y, x),
        w: lerp(from.w, r.w, x),
        h: lerp(from.h, r.h, x),
      },
      rot = K.rot * x,
      kz = (b >= c.beats * K.cut ? z : 1) * (1 + (K.drift * b) / c.beats);
    return (
      fill(LOOK.paper) +
      sheet(room) +
      card(R, rot, x) +
      panel(c.pic, R, { z: kz, at: c.at, style: `transform:rotate(${rot}deg)` }) +
      head(c, b) +
      accent(c, b) +
      caption(c.line, b)
    );
  };
  // the closing sign: the brand's name with an underline drawn in the signature colour, the place and LINE
  const signScene = (c, b) => {
    const word = [BRAND.end.word, BRAND.end.punch].filter(Boolean).join(' '),
      f = headFace(),
      size = Math.min(150, fit(word, f, 960, LOOK.headline.ls)),
      y = F.y0 + LOOK.headline.top,
      w = wide(word, f, LOOK.headline.ls) * size,
      u = go(b, 0.3, 0.6, (x) => cl(x)),
      // under the descenders, as a hand underlines a name
      uy = y + size * 1.1,
      R = rng(seedOf('underline')),
      wave = [0, 1, 2, 3, 4].map((i) => [540 - w / 2 + (w * i) / 4, uy + (R() - 0.5) * 8]),
      d = `M${wave.map(([px, py]) => `${f1(px)},${f1(py)}`).join(' L')}`,
      under = svg(
        `<path d="${d}" fill="none" stroke="${LOOK.colour}" stroke-width="12" stroke-linecap="round" stroke-linejoin="round" filter="url(#${IDP}wx)" pathLength="1" stroke-dasharray="1 2" stroke-dashoffset="${(1 - u).toFixed(3)}"/>`,
      ),
      dz = -0.15 * inOut(b / c.beats),
      { html } = scene(c, b, 'back', dz),
      x = go(b, 0, 0.4);
    roomWords(c);
    return (
      fill(LOOK.paper) +
      html +
      (u > 0 ? under : '') +
      text(word, 540, y, size, f, LOOK.ink, {
        align: 'c',
        ls: LOOK.headline.ls,
        role: 'headline',
        a: x,
        style: `transform:translateY(${(1 - x) * 30}px)`,
      }) +
      (POST.end || BRAND.end.lines)
        .map((l, i) =>
          text(l, 540, uy + 34 + i * 54, 38, `500 1px ${SMALL()}`, LOOK.ink, {
            align: 'c',
            a: go(b, 0.8, 0.5),
          }),
        )
        .join('') +
      caption('', b)
    );
  };

  // the locked look has an accent word in every piece and a Thai line on every room and print, unless the brand's
  // look.doodle says otherwise
  if (LOOK.accent.every !== false && !CUT.some((c) => c.accent))
    fault('no scene carries the accent word: the look has one in every piece');
  if (LOOK.caption.every !== false)
    for (const c of CUT.filter(
      (c) => ['room', 'print'].includes(c.scene) && !String(c.line || '').trim(),
    ))
      fault(
        `${c.scene} "${c.head || ''}": no Thai line: every room and print carries one in its box`,
      );
  // the sign says the place and LINE and nothing else (engine/rules/address-in-sign.mjs): a Thai line there stands
  // beside the address
  for (const c of CUT.filter((c) => c.scene === 'sign' && c.line))
    fault(
      `the sign carries no Thai line ("${c.line}"): say it on the scene before, or in the caption`,
    );
  for (const c of CUT.filter((c) => c.scene === 'print' && !c.head))
    fault(`a print has no headline${c.pic ? ` ("${c.pic}")` : ''}: its card is laid out under one`);
  for (const c of CUT)
    for (const id of [c.pic, c.print].filter(Boolean))
      if (!LIB[id]) fault(`no picture "${id}" in the library`);

  const at = (b) => spans.find((s) => b < s.to) || spans[spans.length - 1];
  return {
    faults,
    push: false,
    // where each sitter stands in this size of frame, for a template to keep (template.mjs lock)
    places: () =>
      spans.map((s) =>
        s.pic && LIB[s.pic] && (s.scene === 'room' || s.scene === 'sign') ? placed(s).kept : null,
      ),
    google: [],
    faces: [[`400 100px '${BRAND.fonts?.accent || 'Rock Salt'}'`, 'Ag8']],
    pictures: [...new Set(CUT.flatMap((c) => [c.pic, c.print]).filter((id) => id && LIB[id]))],
    scenes: spans.map((s) => [s.beats, s.from, s.to]),
    // a story when a room is drawn whole, two of a print (landed, and cut closer), one of the sign
    keys: spans.flatMap((s) =>
      s.scene === 'print'
        ? [s.from + Math.min(2.2, s.beats * LOOK.card.cut - 0.3), s.to - 0.4]
        : s.scene === 'sign'
          ? [s.from + s.beats * 0.85]
          : [s.to - 0.4],
    ),
    // a feed picture of every print and of every room with a sitter: a room alone holds no photograph large
    feed: spans
      .filter((s) => s.scene === 'print' || (s.scene === 'room' && s.pic))
      .map((s) => s.to - 0.4),
    // the parts, for the tests
    parts: {
      LOOK,
      camera,
      clipSeg,
      camOf,
      rng,
      seedOf,
      drawRoom,
      progress,
      frameRect,
      sitterOf,
      stand,
      costAt,
      placed,
      fitIn,
      nailsIn,
      nailZoom,
      cardRect,
      printShot,
      headLayout,
      zones,
    },
    draw(b) {
      const s = at(b),
        t = b - s.from;
      if (s.scene === 'room') return roomScene(s, t);
      if (s.scene === 'print') return printScene(s, t);
      return signScene(s, t);
    },
  };
})();
