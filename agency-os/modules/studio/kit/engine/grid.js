// The house world `grid` (Grid Reveal, ตารางเปิดทีละช่อง; chosen by the founder on 19 Dec 2026): a strict Swiss
// grid that opens one cell per beat, splits a block into cells, and merges every cell into one frame for the sign.
// A worker chooses the cells, the pictures and the words; the grid, the brand's colours and type do the rest.
//
// post.cut: [{ scene, beats, ... }]
//   page: { cells: [cell, ...], line? }  the cells open in the order listed, one every `look.grid.every` beats. A cell
//         the page before had in the same place with the same content stays put; a cell inside a solid block of the
//         page before grows out of it (a split). Squares no cell takes stay open ground: the guide's open frame.
//   sign: { pic? }                        every cell slides into one frame of the brand's ink, which carries the
//         brand's closing words; `pic`, a cut-out, stands in the foot row.
// cell: { kind, cell: [col, row, cols?, rows?], ground?, beat? }  ground: paper | signature | ink (the brand's
//   colours); beat: when it opens, in beats from the page's start (default: its turn, one a beat)
//   word:   { word: 'HOW/MANY', accent? }   Latin lines set to the cell's width, an accent word under them
//   number: { big: '1,200', unit?, label? } one number to the cell's width; numbers ending on one row share a size
//   list:   { title?, items: [...] }        a ruled list, one item a beat
//   photo:  { pic, at?: [x, y], zoom? }     a photograph filling the cell, every nail kept inside it
//   cutout: { pic, zoom? }                  a cut-out standing in the cell on its ground: a person's head near the
//                                           top, a hand on its nails, the photograph's cut edges out of the cell
//   empty:  {}                              a ruled empty cell
// Every Latin line is placed by its measured ink (letter-spacing added by hand: canvas leaves it out), so numbers in
// one row share one baseline and one cap height. What the grid cannot place cleanly is a fault: a nail out of its
// cell, a picture past its own pixels, a cut edge in view, words that do not fit, a price beside a found picture.
W.grid = (() => {
  const LOOK = {
    cols: 2,
    rows: 4,
    margin: { story: 40, feed: 35 },
    gutter: 16,
    inset: 32, // words stand this far inside their cell
    weight: 800,
    ls: -0.02,
    label: { story: 40, feed: 32 }, // a Thai label or unit
    list: { story: 40, feed: 30 }, // a list item
    least: 60, // the smallest a Latin line may be set before it is a fault
    every: 1, // beats between two cells opening
    reveal: 0.5, // beats a cell's wipe takes
    split: 0.5, // beats a block takes to split into its cells
    merge: 0.6, // beats the cells take to merge for the sign
    fade: 0.3, // beats a cell that leaves takes to fade
    // a picture grows this much per beat while it stays, up to `most` (the frame changes at least every 3.5 s:
    // pace.mjs STILL), never past its own pixels or its nails' room
    grow: 0.02,
    most: 0.25,
    face: 0.3, // a person's face takes this share of its cell's shorter side
    sharp: 0.97, // the largest a picture is drawn, as a share of its own pixels
    nailMargin: 12, // every painted nail stands this far inside its cell
    melt: 60, // a box closer than this (sum of RGB differences) to what lies under it takes the other colour
    caption: { size: 46, bg: '#ffffff', ink: '#000000', alt: null },
    tag: { bg: '#000000', ink: '#ffffff', alt: null },
  };
  const merge = (from) => {
    for (const [k, v] of Object.entries(from || {}))
      LOOK[k] = v && typeof v === 'object' && !Array.isArray(v) ? { ...LOOK[k], ...v } : v;
  };
  // the brand's caption and tag (look.scenes), then anything the brand sets for this world (look.grid)
  const S = BRAND.look?.scenes || {};
  merge({ caption: S.caption, tag: S.tag, ...(S.sharp ? { sharp: S.sharp } : {}) });
  merge(BRAND.look?.grid);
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
  const by = (o) => (o && typeof o === 'object' ? (o[fmt()] ?? o.story) : o);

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
  const dist = (a, b) => rgb(a).reduce((s, v, i) => s + Math.abs(v - rgb(b)[i]), 0);
  const hex = (g) => PAL[g] || g || PAL.paper;
  // the brand's ink or paper, whichever reads best on a ground; the signature colour for an accent where it reads
  const inkOn = (g) =>
    contrast(hex(g), PAL.ink) >= contrast(hex(g), PAL.paper) ? PAL.ink : PAL.paper;
  const accentOn = (g) => (contrast(hex(g), PAL.signature) >= 4.5 ? PAL.signature : inkOn(g));
  // the first box ({ bg, ink }) that does not melt into the ground under it
  const boxOn = (g, list) => list.find((c) => dist(c.bg, hex(g)) >= LOOK.melt) || list[0];

  // the grid in this size of frame: margin, gutter, column width and row height
  const geo = () => {
    const m = by(LOOK.margin),
      g = LOOK.gutter;
    return {
      m,
      g,
      cw: (F.w - 2 * m - (LOOK.cols - 1) * g) / LOOK.cols,
      rh: (F.h - 2 * m - (LOOK.rows - 1) * g) / LOOK.rows,
    };
  };
  const rect = ([c, r, cs = 1, rs = 1]) => {
    const { m, g, cw, rh } = geo();
    return {
      x: m + c * (cw + g),
      y: m + r * (rh + g),
      w: cs * cw + (cs - 1) * g,
      h: rs * rh + (rs - 1) * g,
    };
  };
  const lerpRect = (a, b, e) => ({
    x: lerp(a.x, b.x, e),
    y: lerp(a.y, b.y, e),
    w: lerp(a.w, b.w, e),
    h: lerp(a.h, b.h, e),
  });
  const inside = (o, R) =>
    o.x >= R.x - 0.5 &&
    o.y >= R.y - 0.5 &&
    o.x + o.w <= R.x + R.w + 0.5 &&
    o.y + o.h <= R.y + R.h + 0.5;
  const cross = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const shrink = (R, d) => ({ x: R.x + d, y: R.y + d, w: R.w - 2 * d, h: R.h - 2 * d });
  // the clip that shows a cell wiped in from its left edge, `e` of the way
  const wipe = (R, e) =>
    `clip-path:inset(${R.y}px ${F.w - R.x - R.w * cl(e)}px ${F.h - R.y - R.h}px ${R.x}px)`;

  // ink, measured: canvas ink boxes leave out letter-spacing, so it is added by hand (Grid Reveal sample, 19 Dec)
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
  // the size at which a line's ink is exactly `width` wide
  const fitInk = (t, weight, family, width, ls = 0) => {
    const q = inkOf(t, weight, family, 100, ls);
    return Math.floor((width * 100) / Math.max(1, q.l + q.r));
  };
  // a line placed by its ink: its ink's left (or right, or middle) edge at x, its baseline at `base`
  const inkLine = (t, o) => {
    const q = inkOf(t, o.weight, o.family, o.size, o.ls || 0),
      x = o.align === 'r' ? o.x - q.r : o.align === 'c' ? o.x - (q.r - q.l) / 2 : o.x + q.l,
      top = o.base - ((o.size - (q.fa + q.fd)) / 2 + q.fa);
    return text(t, x, top, o.size, `${o.weight} 1px '${o.family}'`, o.colour, {
      role: o.role || 'headline',
      ls: o.ls || 0,
      a: o.a ?? 1,
      style: o.style || '',
    });
  };
  const head = () => FACE().headline;
  const thai = () => FACE().thai;
  const accentFace = () => BRAND.fonts?.accent || 'Rock Salt';
  const small = (w = 600) => `${w} 1px ${SMALL()}`;

  // pictures: the largest scale on the 1200-wide sheet that still shows no more than the picture's own pixels
  const widthOf = (id, cut) =>
    keep.find((i) => i.src.endsWith(`/pictures/${id}${cut ? '-cut.png' : '.jpg'}`))?.naturalWidth ||
    1200;
  const sharpOf = (id, cut) => (LOOK.sharp * widthOf(id, cut)) / 1200;
  // the box round every painted nail on the 1200-wide sheet (a whole photograph shares its cut-out's)
  const nailBox = (id) => {
    const p = LIB[id] || {},
      n = p.nailBox || LIB[p.wholeOf]?.nailBox;
    return Array.isArray(n) ? n : null;
  };
  const faceBox = (id) => (Array.isArray(LIB[id]?.face) ? LIB[id].face : null);
  // where a sheet box lands in the frame when sheet point (ax, ay) stands at (x, y) at scale k
  const onFrame = (b, ax, ay, x, y, k) => ({
    x: x + (b[0] - ax) * k,
    y: y + (b[1] - ay) * k,
    w: (b[2] - b[0]) * k,
    h: (b[3] - b[1]) * k,
  });

  // the sheet, read once: pages, their cells, which cells stay, split or leave, and when each opens
  const KINDS = ['word', 'number', 'list', 'photo', 'cutout', 'empty'];
  const SOLID = ['word', 'number', 'list'];
  const groundOf = (c) =>
    c.ground ||
    { word: 'ink', number: 'signature', list: 'paper', cutout: 'signature' }[c.kind] ||
    null;
  const keyOf = (c) =>
    JSON.stringify([
      c.kind,
      c.cell,
      groundOf(c),
      c.pic,
      c.zoom,
      c.word,
      c.accent,
      c.big,
      c.unit,
      c.label,
      c.title,
      c.items,
    ]);
  const holds = (p, q) =>
    p[0] <= q[0] &&
    p[1] <= q[1] &&
    p[0] + (p[2] || 1) >= q[0] + (q[2] || 1) &&
    p[1] + (p[3] || 1) >= q[1] + (q[3] || 1) &&
    (p[2] || 1) * (p[3] || 1) > (q[2] || 1) * (q[3] || 1);
  let at = 0;
  const spans = CUT.map((c, i) => {
    const s = { ...c, i, from: at, to: at + c.beats };
    at += c.beats;
    return s;
  });
  spans.forEach((s, i) => {
    const where = `page ${i + 1}`;
    if (!['page', 'sign'].includes(s.scene))
      fault(`${where}: no scene "${s.scene}" in the grid (page or sign)`);
    if (!(s.beats > 0)) fault(`${where}: a scene needs beats`);
    if (s.scene === 'sign' && s.pic && !LIB[s.pic]?.cut)
      fault(`${where}: the sign's foot takes a cut-out, not "${s.pic}"`);
    if (s.scene !== 'page') return;
    const prev = spans[i - 1]?.scene === 'page' ? spans[i - 1] : null;
    let n = 0;
    s.cells = (s.cells || []).map((c, j) => {
      const cell = { ...c, j, span: s, g: groundOf(c), key: keyOf(c) },
        w = `${where} cell ${j + 1}`,
        [col, row, cs = 1, rs = 1] = c.cell || [];
      if (!KINDS.includes(c.kind)) fault(`${w}: no kind "${c.kind}" (${KINDS.join(', ')})`);
      if (
        !Array.isArray(c.cell) ||
        col < 0 ||
        row < 0 ||
        col + cs > LOOK.cols ||
        row + rs > LOOK.rows
      ) {
        fault(
          `${w}: its cell [col, row, cols, rows] must lie in the ${LOOK.cols} x ${LOOK.rows} grid`,
        );
        cell.cell = [0, 0, 1, 1];
      }
      // a cell the sheet got wrong is a fault and is drawn as its ground only
      const bad = (m) => {
        fault(`${w}: ${m}`);
        cell.bad = true;
      };
      if (!KINDS.includes(c.kind)) cell.bad = true;
      if (['photo', 'cutout'].includes(c.kind) && !LIB[c.pic]) bad(`no picture "${c.pic}"`);
      if (c.kind === 'cutout' && LIB[c.pic] && !LIB[c.pic].cut) bad(`${c.pic} has no cut-out`);
      if (c.kind === 'word' && !c.word) bad('a word cell needs its word');
      if (c.kind === 'number' && !c.big) bad('a number cell needs its number (big)');
      if (c.kind === 'list' && !c.items?.length) bad('a list needs its items');
      const twin = prev?.cells.find((p) => p.key === cell.key && !p.next);
      if (twin) {
        twin.next = cell;
        Object.assign(cell, { since: twin.since, beat: twin.beat, stays: true });
      } else {
        cell.beat = s.from + (c.beat ?? n++ * LOOK.every);
        cell.since = cell.beat;
        // a solid cell inside a solid block of the page before grows out of it
        if (SOLID.includes(c.kind)) {
          cell.parent = prev?.cells.find((p) => SOLID.includes(p.kind) && holds(p.cell, cell.cell));
          if (cell.parent) cell.beat = cell.since = Math.max(cell.beat, s.from + LOOK.split);
        }
      }
      return cell;
    });
    // two cells of a page never share a square of the grid
    s.cells.forEach((a, x) =>
      s.cells.slice(x + 1).forEach((b) => {
        const box2 = (c) => ({ x: c.cell[0], y: c.cell[1], w: c.cell[2] || 1, h: c.cell[3] || 1 });
        if (cross(box2(a), box2(b)))
          fault(`${where}: cells ${a.j + 1} and ${b.j + 1} share a square of the grid`);
      }),
    );
    // when each cell is whole (a list once its last item is in), and the page once all are
    s.cells.forEach((c) => {
      c.whole =
        (c.stays ? s.from : c.beat + LOOK.reveal) +
        (c.kind === 'list' && !c.stays ? ((c.items?.length || 1) - 1) * LOOK.every : 0);
    });
    s.done = Math.max(s.from, ...s.cells.map((c) => c.whole));
    if (s.done > s.to)
      fault(`${where}: its last cell opens after the page ends: give it more beats`);
  });
  // how long each cell stays: to the end of the last page that keeps it
  for (let i = spans.length - 1; i >= 0; i--)
    for (const c of spans[i].cells || []) c.until = c.next ? c.next.until : spans[i].to;

  // the words of a cell lie in a band: its inside, under the safe top, above the caption
  const band = (R) => {
    const top = Math.max(R.y + LOOK.inset, F.safe[0] + 12),
      bottom = Math.min(R.y + R.h - LOOK.inset, F.label - 4 - 28);
    return { top, bottom, h: bottom - top };
  };
  // how the stage sees a line (stage.js seen, seen.mjs checkSeen): its span's box from the font's ascent to its
  // descent, of which the middle three fifths stand for its ink when two words are checked against each other. Every
  // box stays inside its own cell, or the stage reads the next cell's colour as this word's ground
  const seenOf = (q, base, turn = 0) => ({
    top: base - q.fa,
    bottom: base + q.fd,
    mid: [base - q.fa + 0.2 * (q.fa + q.fd) - turn, base - q.fa + 0.8 * (q.fa + q.fd) + turn],
  });
  const TURN = Math.sin((4 * Math.PI) / 180) / 2;
  // lines stacked from the band's foot up: each by its ink (a gap between inks), by the stage's box (no overlap)
  // and inside its cell. [{ q, turn }] from the top; gives each line's baseline, or null when they do not fit
  const stack = (R, items, gap) => {
    const B = band(R),
      out = [];
    let ink = B.bottom,
      mid = Infinity;
    for (let i = items.length - 1; i >= 0; i--) {
      const { q, turn = 0 } = items[i],
        base = Math.min(
          ink - q.d,
          mid - (-q.fa + 0.8 * (q.fa + q.fd)) - turn,
          R.y + R.h - 1 - q.fd,
        ),
        v = seenOf(q, base, turn);
      if (base - q.a < B.top - 0.5 || v.top < R.y + 1) return null;
      out[i] = base;
      ink = base - q.a - gap;
      mid = v.mid[0] - 4;
    }
    return out;
  };
  // Latin lines set to the cell's width, an accent word under them turned a little, shrunk together until they fit
  const wordCell = (c, R, e, where) => {
    const lines = (Array.isArray(c.word) ? c.word : String(c.word).split('/'))
        .map((x) => x.trim())
        .filter(Boolean),
      W2 = R.w - 2 * LOOK.inset,
      top = Math.min(...lines.map((l) => fitInk(l, LOOK.weight, head(), W2, LOOK.ls)));
    const items = (z) => [
      ...lines.map((t) => ({ t, q: inkOf(t, LOOK.weight, head(), z, LOOK.ls), size: z })),
      ...(c.accent
        ? [
            (() => {
              const a = Math.min(fitInk(c.accent, 400, accentFace(), W2), Math.round(z * 0.42)),
                q = inkOf(c.accent, 400, accentFace(), a);
              return { t: c.accent, q, size: a, accent: true, turn: (q.l + q.r) * TURN };
            })(),
          ]
        : []),
    ];
    let size = top,
      set = stack(R, items(size), size * 0.08);
    while (!set && size > LOOK.least)
      set = stack(R, items((size = Math.floor(size * 0.96))), size * 0.08);
    if (!set || size < LOOK.least) {
      fault(`${where}: "${lines.join(' ')}" does not fit its cell: fewer letters or a bigger cell`);
      return '';
    }
    return items(size)
      .map((x, i) =>
        x.accent
          ? inkLine(x.t, {
              x: R.x + R.w - LOOK.inset,
              base: set[i],
              size: x.size,
              weight: 400,
              family: accentFace(),
              colour: accentOn(c.g),
              align: 'r',
              a: e,
              style: 'transform:rotate(-4deg);transform-origin:100% 50%',
            })
          : inkLine(x.t, {
              x: R.x + LOOK.inset,
              base: set[i],
              size,
              weight: LOOK.weight,
              family: head(),
              colour: inkOn(c.g),
              ls: LOOK.ls,
              a: e,
            }),
      )
      .join('');
  };
  // a number cell: its label at the band's top, the number on the band's foot, the unit on the number's baseline
  const unitSize = () => by(LOOK.label);
  const numberAt = (c, z) => {
    const R = rect(c.cell),
      B = band(R),
      q = inkOf(c.big, LOOK.weight, head(), z, LOOK.ls),
      base = Math.min(B.bottom - q.d, R.y + R.h - 1 - q.fd),
      v = seenOf(q, base);
    let floor = B.top,
      mid = B.top;
    if (c.label) {
      const u = unitSize(),
        p = inkOf(c.label, 600, FACE().text, u),
        t = B.top + (u - (p.fa + p.fd)) / 2;
      floor = B.top + u + 12;
      mid = t + 0.8 * (p.fa + p.fd) + 4;
    }
    return base - q.a >= floor && v.mid[0] >= mid && v.top >= R.y + 1 ? base : null;
  };
  const ownNumberSize = (c) => {
    const R = rect(c.cell),
      unit = c.unit ? inkOf(c.unit, 600, thai(), unitSize()) : null,
      W2 = R.w - 2 * LOOK.inset - (unit ? unit.l + unit.r + 16 : 0);
    let z = fitInk(c.big, LOOK.weight, head(), W2, LOOK.ls);
    while (z > LOOK.least && numberAt(c, z) === null) z = Math.floor(z * 0.97);
    return z;
  };
  const numberSize = (s, c) => {
    const row = (x) => x.cell[1] + (x.cell[3] || 1);
    return Math.min(
      ...s.cells.filter((x) => x.kind === 'number' && row(x) === row(c)).map(ownNumberSize),
    );
  };
  const numberCell = (s, c, R, e, where) => {
    const B = band(R),
      size = numberSize(s, c),
      ink = inkOn(c.g),
      base = numberAt(c, size);
    if (base === null || size < LOOK.least) {
      fault(`${where}: "${c.big}" does not fit its cell`);
      return '';
    }
    let html = '';
    if (c.label) {
      if (wide(c.label, small()) * unitSize() > R.w - 2 * LOOK.inset)
        fault(`${where}: the label "${c.label}" is wider than its cell`);
      html += text(c.label, R.x + LOOK.inset, B.top, unitSize(), small(), ink, {
        role: 'copy',
        a: e,
      });
    }
    html += inkLine(c.big, {
      x: R.x + LOOK.inset,
      base,
      size,
      weight: LOOK.weight,
      family: head(),
      colour: ink,
      ls: LOOK.ls,
      a: e,
    });
    if (c.unit)
      html += inkLine(c.unit, {
        x: R.x + R.w - LOOK.inset,
        base,
        size: unitSize(),
        weight: 600,
        family: thai(),
        colour: accentOn(c.g),
        align: 'r',
        role: 'copy',
        a: e,
      });
    return html;
  };
  // a ruled list: a rule drawn across and a square of the accent colour before each item, one item a beat
  const listCell = (c, R, b, e, where) => {
    const B = band(R),
      ink = inkOn(c.g),
      W2 = R.w - 2 * LOOK.inset,
      n = c.items.length,
      need = (z) => (c.title ? z * 1.5 + 12 : 0) + n * z * 2;
    let size = by(LOOK.list),
      top = B.top,
      html = '';
    if (need(size) > B.h) size = Math.floor((size * B.h) / need(size));
    if (size < 28) fault(`${where}: the list does not fit its cell: fewer items or a bigger cell`);
    if (c.title) {
      html += text(c.title, R.x + LOOK.inset, top, size, small(700), ink, { role: 'copy', a: e });
      top += size * 1.5 + 12;
    }
    c.items.forEach((t, i) => {
      const f = c.stays ? 1 : go(b, c.beat + i * LOOK.every, LOOK.reveal, inOut),
        y = top + i * size * 2;
      if (wide(t, small()) * size + size * 0.75 > W2)
        fault(`${where}: "${t}" is wider than its cell`);
      html +=
        box(R.x + LOOK.inset, y, W2 * f, 2, `background:${ink}`) +
        box(
          R.x + LOOK.inset,
          y + size * 0.72,
          size * 0.36,
          size * 0.36,
          `background:${accentOn(c.g)};opacity:${f}`,
        ) +
        text(t, R.x + LOOK.inset + size * 0.75, y + size * 0.4, size, small(), ink, {
          role: 'copy',
          a: f,
        });
    });
    return html;
  };
  // the growth a picture may take over its stay, at most `most`, never past `top`
  const grown = (c, k0, top) =>
    Math.max(k0, Math.min(k0 * (1 + Math.min(LOOK.most, LOOK.grow * (c.until - c.since))), top));
  const progress = (c, b) => cl((b - c.since) / Math.max(0.01, c.until - c.since));
  const keptOf = (c) => c.span?.place?.[fmt()]?.cells?.[c.j] || null;
  // a photograph filling its cell: on its nails (or its focus), never past its own pixels, nails inside the cell
  const photoPlace = (c, R, where) => {
    const p = LIB[c.pic],
      cover = Math.max(R.w / 1200, R.h / p.h),
      top = sharpOf(c.pic, false),
      n = nailBox(c.pic),
      mg = LOOK.nailMargin,
      kept = keptOf(c);
    if (cover > top)
      fault(
        `${where}: ${c.pic} is too small for its cell: it would be enlarged ${((cover / top) * LOOK.sharp).toFixed(2)} times`,
      );
    const room = n
      ? Math.min((R.w - 2 * mg) / (n[2] - n[0]), (R.h - 2 * mg) / (n[3] - n[1]))
      : Infinity;
    if (room < cover)
      fault(`${where}: the nails of ${c.pic} do not fit in its cell: give it a bigger cell`);
    const k0 = Math.max(cover, Math.min(kept?.k ?? cover * (c.zoom || 1), top, room)),
      k1 = grown(c, k0, Math.max(k0, Math.min(top, room)));
    const focus = kept?.at || c.at || (n ? [(n[0] + n[2]) / 2, (n[1] + n[3]) / 2] : [600, p.h / 2]);
    // the focus, moved so every nail stays inside the cell at the closest scale, then held on the sheet
    const hw = R.w / 2 / k1,
      hh = R.h / 2 / k1;
    let [cx, cy] = focus;
    if (n) {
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
        if (!inside(onFrame(n, x, y, R.x + R.w / 2, R.y + R.h / 2, k), shrink(R, mg - 1)))
          fault(`${where}: a nail of ${c.pic} runs out of its cell`);
      }
    return {
      k0,
      k1,
      centre,
      cover,
      kept: { at: [Math.round(cx), Math.round(cy)], k: +k0.toFixed(4) },
    };
  };
  const photoCell = (c, R, b, where) => {
    const q = photoPlace(c, R, where),
      k = lerp(q.k0, q.k1, progress(c, b)),
      [x, y] = q.centre(k);
    c.place = { ax: x, ay: y, x: R.x + R.w / 2, y: R.y + R.h / 2, k };
    return photo(c.pic, R.x, R.y, R.w, R.h, { cx: x, cy: y, k: k / q.cover });
  };
  // a cut-out in its cell: a person's head near the top, a hand on its nails; the photograph's cut edges outside
  const cutPlace = (c, R, where) => {
    const p = LIB[c.pic],
      top = sharpOf(c.pic, true),
      n = nailBox(c.pic),
      f = faceBox(c.pic),
      b = p.box,
      t = p.touches || '',
      mg = LOOK.nailMargin,
      kept = keptOf(c);
    if (!Array.isArray(b)) {
      fault(`${where}: ${c.pic} has no box (its body on the 1200-wide sheet) in the library`);
      return null;
    }
    const person = (p.subject || (p.kind !== 'work' && f ? 'person' : 'hands')) === 'person';
    let k,
      ax,
      ay,
      x,
      y,
      room = top;
    if (person) {
      // the face a set share of the cell's shorter side, the top of the body just under the cell's top
      k =
        (f ? (Math.min(R.w, R.h) * LOOK.face) / (f[3] - f[1]) : R.h / (b[3] - b[1])) *
        (c.zoom || 1);
      ax = p.headX ?? (b[0] + b[2]) / 2;
      ay = b[1];
      // in a wide cell the person stands to the right, clear of the caption and the tag
      [x, y] = [R.x + R.w * (R.w > R.h * 1.5 ? 0.72 : 0.5), R.y + R.h * 0.08];
    } else {
      const g = n || b;
      room = Math.min(top, (R.w - 2 * mg) / (g[2] - g[0]), (R.h - 2 * mg) / (g[3] - g[1]));
      // a hand starts a little smaller and grows to fill its room
      k =
        (Math.min(1, c.zoom || 1) * room) /
        (1 + Math.min(LOOK.most, LOOK.grow * (c.until - c.since)));
      [ax, ay] = [(g[0] + g[2]) / 2, (g[1] + g[3]) / 2];
      [x, y] = [R.x + R.w / 2, R.y + R.h / 2];
    }
    if (k > top) {
      if (person) k = top;
      else
        fault(
          `${where}: ${c.pic} is too small for its cell: it would be enlarged ${((k / top) * LOOK.sharp).toFixed(2)} times`,
        );
    }
    if (kept) [k, x, y] = [kept.k, R.x + kept.dx, R.y + kept.dy];
    // the photograph's cut edges go out of the cell
    const body = () => onFrame(b, ax, ay, x, y, k);
    let o = body();
    if (t.includes('L') && o.x > R.x) x -= o.x - R.x + 2;
    if (t.includes('R') && body().x + o.w < R.x + R.w) x += R.x + R.w - (body().x + o.w) + 2;
    if (t.includes('B') && o.y + o.h < R.y + R.h) y += R.y + R.h - (o.y + o.h) + 2;
    if (t.includes('T') && body().y > R.y) y -= body().y - R.y + 2;
    // it grows about its anchor only as far as every nail stays inside the cell
    const nailRoom = !n
      ? Infinity
      : Math.min(
          ...[
            [x - R.x - mg, ax - n[0]],
            [R.x + R.w - mg - x, n[2] - ax],
            [y - R.y - mg, ay - n[1]],
            [R.y + R.h - mg - y, n[3] - ay],
          ].map(([room2, run]) => (run > 0 ? room2 / run : Infinity)),
        );
    const k1 = grown(c, k, Math.max(k, Math.min(room, nailRoom)));
    for (const kk of [k, k1]) {
      o = onFrame(b, ax, ay, x, y, kk);
      if (
        (t.includes('L') && o.x > R.x) ||
        (t.includes('R') && o.x + o.w < R.x + R.w) ||
        (t.includes('B') && o.y + o.h < R.y + R.h) ||
        (t.includes('T') && o.y > R.y)
      )
        fault(`${where}: a straight edge of ${c.pic}'s photograph shows in its cell`);
      if (n && !inside(onFrame(n, ax, ay, x, y, kk), shrink(R, mg - 1)))
        fault(`${where}: a nail of ${c.pic} runs out of its cell`);
      if (f && !inside(onFrame(f, ax, ay, x, y, kk), R))
        fault(`${where}: the face of ${c.pic} is cut by its cell`);
    }
    return {
      k,
      k1,
      ax,
      ay,
      x,
      y,
      kept: { k: +k.toFixed(4), dx: Math.round(x - R.x), dy: Math.round(y - R.y) },
    };
  };
  const cutCell = (c, R, b, where) => {
    const q = cutPlace(c, R, where);
    if (!q) return '';
    const k = lerp(q.k, q.k1, progress(c, b));
    c.place = { ax: q.ax, ay: q.ay, x: q.x, y: q.y, k };
    return pic(c.pic, q.x, q.y, k, { at: [q.ax, q.ay] });
  };
  // a cell of a block as the block splits: its gutters with the other cells still closed, so the cells tile the
  // block and the gutters open as they settle
  const closed = (P, R) => {
    const h = LOOK.gutter / 2,
      x0 = R.x > P.x + 1 ? R.x - h : R.x,
      y0 = R.y > P.y + 1 ? R.y - h : R.y,
      x1 = R.x + R.w < P.x + P.w - 1 ? R.x + R.w + h : R.x + R.w,
      y1 = R.y + R.h < P.y + P.h - 1 ? R.y + R.h + h : R.y + R.h;
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  };
  // one cell at beat b: its ground (grown out of its parent while a block splits) and its content, wiped in
  const drawCell = (s, c, b, a = 1) => {
    const R = rect(c.cell),
      where = `page ${s.i + 1} cell ${c.j + 1} (${fmt()})`,
      split = c.parent && !c.stays,
      e = c.stays ? 1 : go(b, c.beat, LOOK.reveal, inOut);
    if (e <= 0 && !(split && b >= s.from)) return '';
    let inner = '';
    if (c.bad) inner = '';
    else if (c.kind === 'word') inner = wordCell(c, R, e, where);
    else if (c.kind === 'number') inner = numberCell(s, c, R, e, where);
    else if (c.kind === 'list') inner = listCell(c, R, b, e, where);
    else if (c.kind === 'photo') inner = photoCell(c, R, b, where);
    else if (c.kind === 'cutout') inner = cutCell(c, R, b, where);
    else if (c.kind === 'empty') inner = box(R.x, R.y, R.w, R.h, `border:2px solid ${PAL.ink}`);
    const g = split ? go(b, s.from, LOOK.split, inOut) : 1,
      bg = split ? lerpRect(closed(rect(c.parent.cell), R), R, g) : R,
      colour = split ? mix(hex(c.parent.g), hex(c.g), g) : hex(c.g),
      ground = c.g
        ? `<div style="inset:0;${split ? '' : wipe(R, e)}">${box(bg.x, bg.y, bg.w, bg.h, `background:${colour}`)}</div>`
        : '';
    return `<div style="inset:0;opacity:${a}">${ground}<div style="inset:0;${wipe(R, e)}">${inner}</div></div>`;
  };
  // a page beside a price: never a found picture of nails, never the shop's set of another price
  const prices = (s) =>
    (s.cells || [])
      .filter((c) => c.kind === 'number')
      .flatMap((c) => String(c.big).match(/\d[\d,]{2,}/g) || []);
  const besidePrice = (s) => {
    const P = prices(s);
    if (!P.length) return;
    for (const c of s.cells.filter((x) => x.pic && LIB[x.pic])) {
      const p = LIB[c.pic],
        nails = nailBox(c.pic) || p.nails === true || p.nailPx > 0;
      if (p.kind === 'stock' && nails && !['hidden', 'gloved'].includes(p.nails))
        fault(
          `page ${s.i + 1}: ${c.pic} is a found picture of nails beside the price ${P.join(', ')}: it would read as the shop's work at that price`,
        );
      const own = BRAND.facts?.[String(p.price || '').match(/\(([\w-]+)\)/)?.[1]]?.numbers;
      if (own)
        for (const x of P.filter((x) => !own.includes(x)))
          fault(
            `page ${s.i + 1}: ${c.pic} is the ${own.join(' / ')} set (library price); it never stands beside ${x}`,
          );
    }
  };
  spans.filter((s) => s.scene === 'page').forEach(besidePrice);

  // the caption and the tag in the house place, moved onto the grid's text line; each box takes the colour that
  // does not melt into the cell under it, and neither stands on nails or a face
  const captionAt = () => ({ x: geo().m + LOOK.inset, y: F.label - 4 });
  const under = (cells, x, y) =>
    cells.find((c) => {
      const R = rect(c.cell);
      return x >= R.x && x < R.x + R.w && y >= R.y && y < R.y + R.h;
    }) || null;
  const captionBox = (t) => {
    const { x, y } = captionAt(),
      z = LOOK.caption.size;
    return { x, y, w: wide(t, small()) * z + 48, h: z * 1.5 };
  };
  const tagBox = () => ({
    x: captionAt().x + 4,
    y: F.label + 100,
    w: wide(BRAND.shopLabel, small()) * 40 + 48,
    h: 54,
  });
  const onPicture = (c, B, what) => {
    if (!c?.place || !['photo', 'cutout'].includes(c.kind)) return;
    const { ax, ay, x, y, k } = c.place,
      n = nailBox(c.pic),
      f = faceBox(c.pic);
    if (n && cross(onFrame(n, ax, ay, x, y, k), B))
      fault(`${c.pic} (${fmt()}): ${what} stands on its nails`);
    if (f && cross(onFrame(f, ax, ay, x, y, k), B))
      fault(`${c.pic} (${fmt()}): ${what} stands on a face`);
  };
  const groundUnder = (c) => (!c ? 'paper' : c.kind === 'photo' ? null : c.g || 'paper');
  const caption = (cells, t, b, from) => {
    const cap = captionBox(t || ''),
      tg = tagBox(),
      gc = under(cells, cap.x + 4, cap.y + cap.h / 2),
      gt = under(cells, tg.x + 4, tg.y + tg.h / 2);
    if (t) onPicture(gc, cap, 'the Thai line');
    onPicture(gt, tg, 'the shop tag');
    const cb = boxOn(groundUnder(gc) ?? '#808080', [
        { bg: LOOK.caption.bg, ink: LOOK.caption.ink },
        { bg: LOOK.caption.alt || LOOK.caption.bg, ink: LOOK.caption.ink },
      ]),
      tb = boxOn(groundUnder(gt) ?? '#808080', [
        { bg: LOOK.tag.bg, ink: LOOK.tag.ink },
        { bg: LOOK.tag.alt?.bg || LOOK.tag.bg, ink: LOOK.tag.alt?.ink || LOOK.tag.ink },
      ]);
    return `<div style="inset:0;transform:translateX(${captionAt().x - 56}px)">${
      t ? say(t, cb.ink, { bg: cb.bg, size: LOOK.caption.size, in: go(b, from + 0.15, 0.4) }) : ''
    }${shop(tb.ink, { style: `background:${tb.bg};padding:6px 24px 8px;margin-left:4px` })}</div>`;
  };

  const page = (s, b) => {
    const prev = spans[s.i - 1]?.scene === 'page' ? spans[s.i - 1] : null,
      t = b - s.from;
    let html = fill(PAL.paper);
    // the cells of the page before that this one drops fade out
    if (prev && t < LOOK.fade)
      for (const c of prev.cells.filter((x) => !x.next))
        html += drawCell(prev, c, prev.to - 0.001, 1 - t / LOOK.fade);
    for (const c of s.cells) html += drawCell(s, c, b);
    return html + caption(s.cells, s.line || '', b, s.from);
  };
  // the sign: the cells of the page before slide into one frame of ink, which carries the brand's closing words
  const sign = (s, b) => {
    const prev = spans[s.i - 1]?.scene === 'page' ? spans[s.i - 1] : null,
      t = b - s.from,
      M = rect([0, 0, LOOK.cols, LOOK.rows - 1]),
      e = go(t, 0, LOOK.merge, inOut),
      ink = inkOn('ink');
    let html = fill(PAL.paper);
    if (prev && e < 1)
      for (const c of prev.cells) {
        const R = lerpRect(rect(c.cell), M, e);
        html += box(
          R.x,
          R.y,
          R.w,
          R.h,
          `background:${mix(c.g && c.kind !== 'photo' ? hex(c.g) : PAL.ink, PAL.ink, e)}`,
        );
        if (t < LOOK.fade) html += drawCell(prev, c, prev.to - 0.001, 1 - t / LOOK.fade);
      }
    else html += box(M.x, M.y, M.w, M.h, `background:${PAL.ink}`);
    const foot =
      s.pic && LIB[s.pic]?.cut
        ? {
            kind: 'cutout',
            pic: s.pic,
            cell: [0, LOOK.rows - 1, LOOK.cols, 1],
            g: 'signature',
            j: 0,
            span: s,
            since: s.from,
            until: s.to,
            beat: s.from,
          }
        : null;
    if (foot) html += drawCell(s, foot, b);
    // the closing words: the brand's word and punch to the frame's width, then its lines
    const words = [BRAND.end?.word || BRAND.name, BRAND.end?.punch].filter(Boolean),
      lines = POST.end || BRAND.end?.lines || [],
      lz = by(LOOK.label) + 4,
      B = band(M),
      W2 = M.w - 2 * LOOK.inset;
    let size = Math.min(...words.map((w) => fitInk(w, LOOK.weight, head(), W2 * 0.92, LOOK.ls)));
    const tall = (z) =>
      words.reduce(
        (h, w) =>
          h +
          inkOf(w, LOOK.weight, head(), z, LOOK.ls).a +
          inkOf(w, LOOK.weight, head(), z, LOOK.ls).d,
        0,
      ) +
      z * 0.1 * (words.length - 1) +
      40 +
      lines.length * lz * 1.6;
    if (tall(size) > B.h)
      size = Math.floor(
        (size * (B.h - 40 - lines.length * lz * 1.6)) / (tall(size) - 40 - lines.length * lz * 1.6),
      );
    const u = (x) => go(t, LOOK.merge + x, 0.5, inOut),
      cx = M.x + M.w / 2;
    let y = B.top + (B.h - tall(size)) / 2;
    words.forEach((w, i) => {
      const q = inkOf(w, LOOK.weight, head(), size, LOOK.ls);
      y += q.a;
      html += inkLine(w, {
        x: cx,
        base: y,
        size,
        weight: LOOK.weight,
        family: head(),
        colour: i ? accentOn('ink') : ink,
        ls: LOOK.ls,
        align: 'c',
        a: u(i * 0.3),
        style: `transform:translateY(${(1 - u(i * 0.3)) * 30}px)`,
      });
      y += q.d + size * 0.1;
    });
    y += 40 - size * 0.1;
    lines.forEach((l, i) => {
      const contact = BRAND.contact && l.startsWith(BRAND.contact);
      html += text(l, cx, y + i * lz * 1.6, lz, small(500), contact ? accentOn('ink') : ink, {
        align: 'c',
        a: u(0.6 + i * 0.2),
      });
    });
    return html + caption(foot ? [foot] : [], null, b, s.from);
  };

  const pages = spans.filter((s) => s.scene === 'page');
  const last = (s) => Math.min(s.to - 0.05, Math.max(s.done + 0.1, s.from + s.beats * 0.9));
  return {
    faults,
    // for a template to keep: the crop of every photograph and the stand of every cut-out, by page and cell
    places: () =>
      spans.map((s) => {
        if (s.scene !== 'page') return null;
        const cells = s.cells.map((c) => {
          const w = `page ${s.i + 1} cell ${c.j + 1} (${fmt()})`;
          if (c.kind === 'photo' && LIB[c.pic]) return photoPlace(c, rect(c.cell), w).kept;
          if (c.kind === 'cutout' && LIB[c.pic]?.cut)
            return cutPlace(c, rect(c.cell), w)?.kept ?? null;
          return null;
        });
        return cells.some(Boolean) ? { cells } : null;
      }),
    google: [],
    faces: [
      [`${LOOK.weight} 100px '${FACE().headline}'`, 'Ag8'],
      [`400 100px '${BRAND.fonts?.accent || 'Rock Salt'}'`, 'Ag8'],
    ],
    pictures: [
      ...new Set(
        CUT.flatMap((c) => [
          ...(c.cells || []).map((x) => x.pic),
          c.scene === 'sign' && c.pic,
        ]).filter((p) => p && LIB[p]),
      ),
    ],
    // the pictures grow on their own (LOOK.grow): the stage's push-in would add to it
    push: false,
    scenes: spans.map((s) => [s.beats, s.from, s.to]),
    // a story when at least half of a page's new cells are open (two of three, never one block on bare ground) and
    // when all are, and the sign once it is whole
    keys: spans.flatMap((s) => {
      if (s.scene === 'sign') return [s.from + s.beats * 0.85];
      if (s.scene !== 'page') return [];
      const fresh = s.cells.filter((c) => !c.stays).sort((a, b) => a.whole - b.whole),
        half = fresh.length >= 3 ? fresh[Math.ceil(fresh.length / 2) - 1].whole + 0.05 : null;
      return half !== null && half < last(s) - 0.5 ? [half, last(s)] : [last(s)];
    }),
    feed: pages.map(last),
    draw(b) {
      const s = spans.find((x) => b < x.to) || spans[spans.length - 1];
      if (!s) return fill(PAL.paper);
      return s.scene === 'page' ? page(s, b) : sign(s, b);
    },
    // the parts, for the tests
    parts: {
      LOOK,
      PAL,
      spans,
      rect,
      geo,
      inkOf,
      fitInk,
      inkLine,
      inkOn,
      accentOn,
      boxOn,
      contrast,
      band,
      nailBox,
      onFrame,
      photoPlace,
      cutPlace,
      prices,
      captionAt,
      under,
      sharpOf,
      wipe,
      grown,
      seenOf,
      stack,
      numberAt,
      closed,
    },
  };
})();
