// The house world `chat` ("Chat Bubble", แชตถามร้าน): a chat with the shop, shown big and clean on the brand's
// paper. The customer's lines stand in white bubbles on the right, the shop's in bubbles of the brand's signature
// colour on the left, and each pops in on its beat; the thread scrolls up as a phone's does. Our own bubbles, never
// a messaging app's screen or logo. Every frame carries the label "ตัวอย่างการทักถาม" in its header: the chat is an
// example written by the shop, never a real customer's words or a review, and the label cannot be turned off.
// There is no Thai caption box: the bubbles are the Thai lines (founder's pick of 19 Dec 2026; a box would repeat
// them). The shop's tag stands under the thread, in the brand's caption colours.
//
// post.cut: [{ scene, beats, ... }]
//   chat:  { lines, head?, headAt?, accent? }   a stretch of the chat. The thread runs on from the scene before.
//     lines: [{ me: 'text' } | { shop: 'text' } | { shop: 'typing' } | { pic, at?, focus? }], each with `at`, the
//            beat of its scene on which it pops in (default: one beat after the line before, the first at 0.3).
//            `\n` in a text breaks its line there; otherwise the engine wraps it between Thai words.
//            `{ pic }` is a picture the shop sends: the shop's own work (library kind `work` or `shop`), cropped
//            round its nails (`nailBox`) or round `focus` ([x, y] on its 1200-wide sheet).
//     head:   a big headline under the thread (`\n` between its lines), in on its beats from `headAt`
//     accent: { text, on }: one short word in the brand's accent face beside line `on` of this scene (the turn)
//   sign:  {}                                     the thread leaves upward and the brand's closing sign comes in
// The engine places everything; what it cannot place cleanly (a word wider than a bubble, a bubble of more than
// four lines, an accent with no room beside its bubble, a found picture sent as the shop's, a picture whose cut
// edge or nails would show at the bubble's edge) the film reports as a fault.
W.chat = (() => {
  const LABEL = 'ตัวอย่างการทักถาม';
  const C = BRAND.colours || {},
    cap = BRAND.look?.caption || {},
    // a campaign swaps the signature colour for one of the brand's campaign colours (post.campaign: its key)
    camp = POST.campaign && C.campaign?.[POST.campaign];
  const LOOK = {
    ground: C.paper || '#f7f3ee',
    ink: C.ink || '#000000',
    shop: camp || C.signature || '#89ddfa',
    me: '#ffffff',
    tag: { bg: cap.tag || '#000000', ink: cap.tagText || '#ffffff' },
    // per size of frame: bubble type, the widest bubble, a picture's side, headline and accent sizes, the tag's top
    story: { size: 48, max: 800, pic: 600, head: 178, accent: 88, tag: 1502, top: 252 },
    feed: { size: 44, max: 820, pic: 700, head: 140, accent: 80, tag: 1240, top: 40 },
    padX: 38,
    padY: [24, 28],
    lh: 1.36,
    gap: 22,
    radius: 46,
    tail: 12,
    maxLines: 4,
    pop: 0.35, // beats a bubble takes to pop in
    headStep: 0.5, // beats between the headline's lines
    // the least room kept between a nail and a picture bubble's edge, as a share of its side (the stage's 3% push
    // comes on top)
    nailMargin: 0.06,
  };
  const CUT = POST.cut || [];
  const faults = [],
    fault = (m) => faults.includes(m) || faults.push(m);
  const fmt = () => (F.h > F.w * 1.5 ? 'story' : 'feed');
  const L = () => LOOK[fmt()];
  const bodyFace = (w = 500) => `${w} 1px ${SMALL()}`;
  const headFace = () => `900 1px '${FACE().headline}'`;
  const accentFace = () => `400 1px '${BRAND.fonts?.accent || 'Rock Salt'}'`;

  // the scenes laid end to end
  let at0 = 0;
  const spans = CUT.map((c, i) => {
    const s = { ...c, i, from: at0, to: at0 + c.beats };
    at0 += c.beats;
    return s;
  });
  if (!spans.length || spans[spans.length - 1].scene !== 'sign')
    fault('the chat has no closing sign: end the cut with { "scene": "sign" }');
  if (spans[0] && spans[0].scene !== 'chat') fault('the chat opens with a chat scene');

  // every line of every chat scene, in order, with the beat it pops in on
  const items = [];
  for (const s of spans.filter((x) => x.scene === 'chat')) {
    let last = -0.7;
    (s.lines || []).forEach((l, j) => {
      const at = l.at ?? last + 1;
      last = at;
      const who = l.me !== undefined ? 'me' : 'shop',
        said = l.me ?? l.shop;
      const it = { scene: s.i, j, at: s.from + at, who };
      if (l.pic) {
        it.kind = 'pic';
        it.pic = l.pic;
        it.focus = l.focus;
        it.who = 'shop';
        const p = LIB[l.pic];
        if (!p) fault(`no picture "${l.pic}" in the library`);
        else if (l.me !== undefined)
          fault(
            `${l.pic}: the customer never sends a picture; pictures in the chat are the shop's`,
          );
        else if (!['work', 'shop'].includes(p.kind))
          fault(
            `${l.pic}: a picture the shop sends is the shop's own (library kind "work" or "shop"); a found picture never stands in the shop's chat`,
          );
      } else if (said === 'typing' && who === 'shop') it.kind = 'typing';
      else {
        it.kind = 'text';
        it.text = String(said ?? '');
        if (!it.text.trim()) fault(`scene ${s.i + 1}, line ${j + 1}: an empty bubble`);
      }
      items.push(it);
    });
  }
  // a typing bubble shows until the next line pops in
  items.forEach((it, i) => {
    it.until = it.kind === 'typing' ? (items[i + 1]?.at ?? Infinity) : Infinity;
  });

  // Thai has no spaces between words: a bubble breaks its lines only between words (Intl.Segmenter, as the
  // browser's own dictionary finds them), never inside one. Explicit \n breaks first. Returns the lines, each
  // keeping its own spaces, so the lines joined give back the text.
  const seg =
    typeof Intl !== 'undefined' && Intl.Segmenter
      ? new Intl.Segmenter('th', { granularity: 'word' })
      : null;
  const words = (t) => (seg ? [...seg.segment(t)].map((x) => x.segment) : t.split(/(?<=\s)/));
  const wrap = (t, font, size, max) => {
    const out = [];
    for (const para of String(t).split('\n')) {
      let line = '';
      for (const w of words(para)) {
        const next = line + w;
        if (line.trim() && wide(next.trimEnd(), font) * size > max) {
          out.push(line);
          line = w.trimStart() === '' ? '' : w;
        } else line = next;
        if (wide(w.trim(), font) * size > max)
          fault(`"${w.trim()}" is wider than a bubble: say it in shorter words`);
      }
      out.push(line);
    }
    return out;
  };
  // the size of an item in this frame: { w, h, lines }
  const sizes = {};
  const measure = (it) => {
    const key = `${fmt()}|${items.indexOf(it)}`;
    if (sizes[key]) return sizes[key];
    const l = L();
    let m;
    if (it.kind === 'pic') m = { w: l.pic, h: l.pic };
    else if (it.kind === 'typing') m = { w: 172, h: 88 };
    else {
      const lines = wrap(it.text, bodyFace(), l.size, l.max - 2 * LOOK.padX);
      if (lines.length > LOOK.maxLines)
        fault(
          `"${it.text}" takes ${lines.length} lines in a bubble: at most ${LOOK.maxLines}, say it shorter or split it`,
        );
      const w = Math.max(...lines.map((x) => wide(x.trimEnd(), bodyFace()) * l.size));
      m = {
        w: Math.ceil(w + 2 * LOOK.padX),
        h: Math.ceil(lines.length * l.size * LOOK.lh + LOOK.padY[0] + LOOK.padY[1]),
        lines,
      };
    }
    return (sizes[key] = m);
  };

  // the scene a beat falls in, and the scene's headline (lines and the beats they come in on)
  const sceneAt = (b) => spans.find((s) => b < s.to) || spans[spans.length - 1];
  const headOf = (s) => {
    if (!s?.head) return null;
    const lines = String(s.head).split('\n'),
      last = Math.max(0, ...items.filter((x) => x.scene === s.i).map((x) => x.at - s.from)),
      from = s.headAt ?? last + 0.6;
    return { lines, from, to: from + (lines.length - 1) * LOOK.headStep + 0.4 };
  };
  const headSize = (h) => {
    const s = Math.min(L().head, ...h.lines.map((x) => fit(x, headFace(), 960, -0.035)));
    if (s < 0.5 * L().head)
      fault(
        `the headline "${h.lines.join(' ')}" is too long to stand large: at most two short lines`,
      );
    return s;
  };
  // the frame's fixed places: the header, the tag, and the room the thread has. A headline takes the room's foot
  // while it stands: the room shrinks as it comes in and grows back as the next scene opens
  const header = () => ({ top: L().top, bottom: L().top + 96 });
  const headRoom = (h) => (h ? 44 + h.lines.length * headSize(h) * 0.92 + 40 - 34 : 0);
  const room = (b) => {
    const top = header().bottom + 30,
      s = sceneAt(b),
      h = s?.scene === 'chat' && headOf(s),
      prev = s && spans[s.i - 1],
      ph = prev?.scene === 'chat' && headOf(prev);
    let lift = 0;
    if (h) lift = headRoom(h) * out(go(b - s.from, h.from - 0.2, 0.4, (v) => v));
    else if (ph && s.scene === 'chat')
      lift = headRoom(ph) * (1 - out(go(b, s.from, 0.4, (v) => v)));
    return { top, bottom: L().tag - 34 - lift };
  };
  // how much of its height an item takes at beat b: it grows in as it pops, and a typing bubble shrinks away
  // as the answer comes
  const grow = (it, b) =>
    Math.min(
      out(cl((b - it.at) / LOOK.pop)),
      Number.isFinite(it.until) ? 1 - out(cl((b - it.until) / 0.25)) : 1,
    );
  const shown = (b) => items.filter((x) => x.at <= b && b < x.until + 0.25);
  // a picture's crop in its bubble: the sheet point at the bubble's middle and the scale. Round the nails, as
  // large as keeps every nail a margin in from the edge and no larger than the picture's own pixels; moved inside
  // so a cut-out's straight edges (library `box` and `touches`) stay off the bubble
  const widthOf = (id) =>
    (typeof keep !== 'undefined' &&
      keep.find((i) => i.src.endsWith(`/pictures/${id}${LIB[id].cut ? '-cut.png' : '.jpg'}`))
        ?.naturalWidth) ||
    LIB[id].px ||
    1200;
  const crop = (it, side) => {
    const p = LIB[it.pic] || { h: 1200 },
      nb = Array.isArray(p.nailBox) ? p.nailBox : null,
      sharp = (0.97 * widthOf(it.pic)) / 1200,
      inner = side * (1 - 2 * LOOK.nailMargin) * 0.97;
    let k = nb ? inner / Math.max(nb[2] - nb[0], nb[3] - nb[1]) : side / Math.min(1200, p.h);
    k = Math.min(k, sharp);
    // a photograph (no cut-out) fills its bubble: never smaller than its own sheet allows
    if (!p.cut) k = Math.max(k, side / Math.min(1200, p.h));
    let [cx, cy] = it.focus || (nb ? [(nb[0] + nb[2]) / 2, (nb[1] + nb[3]) / 2] : [600, p.h / 2]);
    const half = side / 2 / k,
      lim = (v, lo, hi) => (lo > hi ? (lo + hi) / 2 : Math.min(Math.max(v, lo), hi));
    if (!p.cut) {
      cx = lim(cx, half, 1200 - half);
      cy = lim(cy, half, p.h - half);
    } else if (Array.isArray(p.box)) {
      const t = p.touches || '',
        [x0, y0, x1, y1] = p.box;
      if (t.includes('L')) cx = Math.max(cx, x0 + 2 + half);
      if (t.includes('R')) cx = Math.min(cx, x1 - 2 - half);
      if (t.includes('T')) cy = Math.max(cy, y0 + 2 + half);
      if (t.includes('B')) cy = Math.min(cy, y1 - 2 - half);
      const show =
        (t.includes('L') && cx - half < x0 + 2) ||
        (t.includes('R') && cx + half > x1 - 2) ||
        (t.includes('T') && cy - half < y0 + 2) ||
        (t.includes('B') && cy + half > y1 - 2);
      if (show)
        fault(`${it.pic} (${fmt()}): a straight edge of its photograph shows in the bubble`);
    }
    if (nb) {
      const m = side * LOOK.nailMargin * 0.5,
        X = (sx) => side / 2 + (sx - cx) * k,
        Y = (sy) => side / 2 + (sy - cy) * k;
      if (X(nb[0]) < m || X(nb[2]) > side - m || Y(nb[1]) < m || Y(nb[3]) > side - m)
        fault(`${it.pic} (${fmt()}): a nail runs out of its bubble: set "focus" on the nails`);
    }
    return { at: [cx, cy], k };
  };

  const esc = (t) =>
    String(t).replace(
      /[&<>"]/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c],
    );
  // one item at (x, y) in the thread, popped in by p (0..1)
  const bubble = (it, x, y, p) => {
    const m = measure(it),
      l = L(),
      mine = it.who === 'me',
      r = LOOK.radius,
      shape = mine ? `${r}px ${r}px ${LOOK.tail}px ${r}px` : `${r}px ${r}px ${r}px ${LOOK.tail}px`,
      k = lerp(0.86, 1, back(p)),
      a = cl(p / 0.45),
      wrapIn = (inner, bg, extra = '') =>
        `<div style="left:${x}px;top:${y}px;width:${m.w}px;height:${m.h}px;opacity:${a};transform:scale(${k});transform-origin:${mine ? '100%' : '0'} 100%"><div style="inset:0;border-radius:${shape};background:${bg};${extra}"></div>${inner}</div>`;
    if (it.kind === 'pic') {
      const q = crop(it, m.w);
      return wrapIn(
        `<div style="left:0;top:0;width:${m.w}px;height:${m.h}px;overflow:hidden;border-radius:${shape}">${pic(it.pic, m.w / 2, m.h / 2, q.k, { at: q.at })}</div>`,
        LOOK.shop,
      );
    }
    if (it.kind === 'typing')
      return wrapIn(
        [0, 1, 2]
          .map(
            (i) =>
              `<div style="left:${40 + i * 36}px;top:34px;width:20px;height:20px;border-radius:50%;background:${LOOK.ink};opacity:${[1, 0.55, 0.25][(i + Math.floor(p * 6)) % 3]}"></div>`,
          )
          .join(''),
        LOOK.shop,
      );
    return wrapIn(
      text(m.lines.map(esc).join('<br>'), LOOK.padX, LOOK.padY[0], l.size, bodyFace(), LOOK.ink, {
        lh: LOOK.lh,
        a,
      }),
      mine ? LOOK.me : LOOK.shop,
      mine ? 'box-shadow:0 2px 0 rgba(0,0,0,.05),0 10px 30px rgba(0,0,0,.06)' : '',
    );
  };
  // where each item on show stands at beat b: { it, x, y, w, h, p }. The thread stands on the room's foot, as a
  // phone's does: each new line comes in at the bottom and pushes the ones before it up, under the header
  const layout = (b) => {
    const r = room(b),
      list = shown(b).map((it) => {
        const m = measure(it),
          x = it.who === 'me' ? F.w - 60 - m.w : 60;
        return { it, x, w: m.w, h: m.h, p: go(b, it.at, LOOK.pop, (v) => v), g: grow(it, b) };
      });
    let y = r.bottom;
    for (let i = list.length - 1; i >= 0; i--) {
      const q = list[i];
      y -= q.h * q.g;
      q.y = y;
      y -= LOOK.gap * q.g;
    }
    return { room: r, list };
  };
  // the accent word beside its line: { x, y, size, w } or null when there is no room
  const accentAt = (s, box) => {
    const size = L().accent,
      w = wide(s.accent.text, accentFace()) * size,
      x = box.it.who === 'me' ? box.x - 40 - w : box.x + box.w + 40;
    if (x < 40 || x + w > F.w - 40) {
      fault(
        `the accent "${s.accent.text}" has no room beside its bubble (${fmt()}): shorten the bubble or the word`,
      );
      return null;
    }
    return { x, y: box.y + box.h / 2 - size * 0.55, size, w };
  };
  // how far into an item its first thing worth keeping whole starts: a picture's nails, else its own top
  const edgeOf = (q) => {
    const nb = q.it.kind === 'pic' && LIB[q.it.pic]?.nailBox;
    if (!Array.isArray(nb)) return 0;
    const c = crop(q.it, q.w);
    return Math.max(0, q.h / 2 + (nb[1] - c.at[1]) * c.k);
  };
  const thread = (b, lift = 0, fade = 1) => {
    const { room: r, list } = layout(b),
      s = sceneAt(b);
    let html = '';
    for (const q of list) {
      // a line scrolled above the thread's top fades as it goes; a picture slides under the header until its
      // nails reach it, then fades, so no nail is ever seen cut by the header
      const vis = cl(1 - (r.top - q.y - edgeOf(q)) / 40);
      if (vis <= 0 || q.y > F.h) continue;
      html += `<div style="inset:0;opacity:${vis}">${bubble(q.it, q.x, q.y - r.top + 8, q.p)}</div>`;
      if (s?.scene === 'chat' && s.accent && q.it.scene === s.i && q.it.j === s.accent.on) {
        const a = accentAt(s, q);
        if (a) {
          // never over the header's rule: the word keeps below the thread's top while its bubble rises
          a.y = Math.max(a.y, r.top + 34);
          const e = go(b, q.it.at + 0.4, 0.35);
          html += text(esc(s.accent.text), a.x, a.y - r.top + 8, a.size, accentFace(), LOOK.ink, {
            role: 'headline',
            a: Math.min(e, vis),
            style: `transform:rotate(-7deg) translateY(${(1 - e) * 20}px);transform-origin:0 50%`,
          });
        }
      }
    }
    return `<div style="left:0;top:${r.top - 8}px;width:${F.w}px;height:${r.bottom - r.top + 16}px;overflow:hidden;opacity:${fade};transform:translateY(${-lift}px)">${html}</div>`;
  };
  // the header: the shop's name and the example label, which no post can take away
  const head = () => {
    const h = header();
    return (
      `<div style="left:60px;top:${h.top}px;width:${F.w - 120}px;height:${h.bottom - h.top}px;border-bottom:3px solid ${LOOK.ink}"></div>` +
      `<div class="hd" style="left:60px;top:${h.top + 20}px;font:800 42px/1 '${FACE().text}';letter-spacing:-.01em;color:${LOOK.ink};white-space:nowrap">${esc(BRAND.name || BRAND.end?.word || '')}</div>` +
      `<div class="lb" data-label="example" style="right:60px;top:${h.top + 12}px;font:600 30px/1 '${FACE().thai}';color:${LOOK.ink};padding:14px 24px 16px;border:3px solid ${LOOK.ink};border-radius:999px;background:${LOOK.ground};white-space:nowrap">${LABEL}</div>`
    );
  };
  const tag = (a = 1) =>
    text(esc(BRAND.shopLabel), 60, L().tag, 30, `600 1px ${SMALL()}`, LOOK.tag.ink, {
      role: 'shop',
      a,
      style: `background:${LOOK.tag.bg};padding:14px 22px 16px;line-height:1`,
    });
  const headline = (s, b) => {
    const h = headOf(s);
    if (!h) return '';
    const size = headSize(h),
      y0 = L().tag - 44 - h.lines.length * size * 0.92;
    return h.lines
      .map((x, i) => {
        const e = go(b - s.from, h.from + i * LOOK.headStep, 0.4);
        return text(esc(x), 60, y0 + i * size * 0.92, size, headFace(), LOOK.ink, {
          role: 'headline',
          ls: -0.035,
          a: e,
          style: `transform:translateY(${(1 - e) * 30}px)`,
        });
      })
      .join('');
  };
  const draw = (b) => {
    const s = sceneAt(b);
    if (!s) return fill(LOOK.ground);
    if (s.scene === 'sign') {
      const t = b - s.from,
        // the thread as the last chat left it, lifted away before the sign comes in
        lastChat = s.from - 1e-3;
      if (t < 0.6)
        return (
          fill(LOOK.ground) + head() + thread(lastChat, out(t / 0.6) * 400, 1 - cl(t / 0.3)) + tag()
        );
      return (
        sign(t - 0.6, { bg: LOOK.ground, ink: LOOK.ink, dot: LOOK.shop }) + (t < 1.3 ? tag(1) : '')
      );
    }
    return fill(LOOK.ground) + head() + thread(b) + headline(s, b) + tag();
  };
  // the stills: a story where every picture has come in, where every headline is whole, and at the end of every
  // chat scene; the sign once it is whole. A feed picture at the end of every chat scene that sent a picture
  const keyList = () => {
    const k = [];
    for (const s of spans) {
      if (s.scene === 'sign') {
        k.push(s.from + s.beats * 0.85);
        continue;
      }
      for (const it of items.filter((x) => x.scene === s.i && x.kind === 'pic'))
        k.push(Math.min(it.at + 0.9, s.to - 0.05));
      const h = headOf(s);
      if (h) k.push(Math.min(s.from + h.to + 0.3, s.to - 0.05));
      k.push(s.to - 0.05);
    }
    return k
      .sort((a, b) => a - b)
      .filter((x, i, a) => !i || x - a[i - 1] > 0.6)
      .map((x) => Math.round(x * 100) / 100);
  };
  return {
    faults,
    // a chat places nothing by hand: its crops follow from the words and the pictures
    places: () =>
      spans.map((s) =>
        s.scene === 'chat'
          ? items
              .filter((x) => x.scene === s.i && x.kind === 'pic')
              .map((x) => ({ line: x.j, ...crop(x, L().pic) }))
          : null,
      ),
    google: [],
    faces: [[`400 100px '${BRAND.fonts?.accent || 'Rock Salt'}'`, 'Ag8']],
    pictures: [...new Set(items.filter((x) => x.kind === 'pic').map((x) => x.pic))],
    scenes: spans.map((s) => [s.beats, s.from, s.to]),
    keys: keyList(),
    feed: spans
      .filter((s) => s.scene === 'chat' && items.some((x) => x.scene === s.i && x.kind === 'pic'))
      .map((s) => Math.round((s.to - 0.05) * 100) / 100),
    draw,
    // for the tests and for a worker reading a fault: the parts the world is made of
    parts: {
      LABEL,
      LOOK,
      items,
      spans,
      wrap,
      measure,
      room,
      grow,
      shown,
      layout,
      crop,
      keyList,
      edgeOf,
      accentAt,
    },
  };
})();
