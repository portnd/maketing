// Can a person read it in time? Every line on screen is timed against how long it takes to read.
// Sources: Netflix caps Thai subtitles at 17 letters a second for adults and 13 for children, tone marks and upper/lower vowels not counted;
// the BBC gives 0.33 to 0.375 s a word. Those are limits for people who sit and watch. A feed is glanced at, with a picture to look at too,
// so our own rule is slower: 10 Thai letters a second, 0.4 s an English word or number, 1 s to take in each new page, never under 2.5 s.
export const RULE = { thai: 10, word: 0.4, see: 1, least: 2.5, film: [15, 34] };
export const letters = (t) => (t.match(/[฀-๿]/g) || []).filter((c) => !/[ัิ-ฺ็-๎]/.test(c)).length;
const tokens = (t) => t.match(/[฀-๿]+|[A-Za-z0-9@+][A-Za-z0-9,.'’@+-]*/g) || [];
// the same word twice on one page is read once; known words, such as the shop's name that never leaves the screen, cost nothing
export const readTime = (texts, known = []) => {
  const seen = new Set();
  let s = 0;
  for (const t of [].concat(texts).filter(Boolean))
    for (const w of tokens(t)) {
      if (known.includes(w) || seen.has(w.toLowerCase())) continue;
      seen.add(w.toLowerCase());
      s += /[฀-๿]/.test(w) ? letters(w) / RULE.thai : RULE.word;
    }
  return s;
};
export const needs = (texts, known) => Math.max(RULE.least, RULE.see + readTime(texts, known));
// samples: [{ t: seconds, words: [text] }] in order. Each line counts once, where it stands longest.
export const runs = (samples, end) => {
  const open = new Map(),
    best = new Map();
  const close = (w, to) => {
    const from = open.get(w),
      b = best.get(w);
    open.delete(w);
    if (!b || to - from > b.to - b.from) best.set(w, { text: w, from, to });
  };
  for (const s of samples) {
    for (const w of [...open.keys()]) if (!s.words.includes(w)) close(w, s.t);
    for (const w of s.words) if (!open.has(w)) open.set(w, s.t);
  }
  for (const w of [...open.keys()]) close(w, end);
  return [...best.values()].sort((a, b) => a.from - b.from || a.to - b.to);
};
export const checkLength = (sec) =>
  sec < RULE.film[0] || sec > RULE.film[1]
    ? `the clip lasts ${sec.toFixed(1)} s, keep it between ${RULE.film.join(' and ')}`
    : '';
// Lines that come and go inside the same stretch share its time: the stretch must hold the look and all of their reading. The shortest failing stretch is reported.
export const checkPace = (samples, end, known = []) => {
  const R = runs(samples, end),
    bad = [];
  for (const r of R)
    for (const from of [...new Set(R.map((q) => q.from))]
      .filter((x) => x <= r.from)
      .sort((a, b) => b - a)) {
      const need = needs(
          R.filter((q) => q.from >= from && q.to <= r.to + 0.01).map((q) => q.text),
          known,
        ),
        has = r.to - from;
      if (has < need - 0.05) {
        bad.push({ text: r.text, at: r.from, has, need });
        break;
      }
    }
  return { bad, runs: R };
};
// Too slow is a fault too. Measured on the reference films: a new line by 4.6 s at the latest, a new line at
// least every 6.7 s, no line on for more than 39% of the film. The closing sign (its last stretch) is left out.
export const SLOW = { first: 5, gap: 7, share: 0.45, sign: 6.5 };
export const checkSlow = (R, end) => {
  const body = R.filter((r) => r.from < end - SLOW.sign),
    starts = [...new Set(R.map((r) => +r.from.toFixed(2)))].sort((a, b) => a - b),
    bad = [];
  const first = starts.find((t) => t >= 1);
  if (first === undefined || first > SLOW.first)
    bad.push(
      `nothing new is said until ${first === undefined ? 'the end' : first.toFixed(1) + ' s'}: the reference films say something new by ${SLOW.first} s`,
    );
  for (let i = 1; i < starts.length; i++)
    if (starts[i] - starts[i - 1] > SLOW.gap)
      bad.push(
        `nothing new is said from ${starts[i - 1].toFixed(1)} s to ${starts[i].toFixed(1)} s: at most ${SLOW.gap} s between new lines`,
      );
  for (const r of body)
    if (r.to - r.from > SLOW.share * end)
      bad.push(
        `"${r.text}" stays ${(r.to - r.from).toFixed(1)} s of ${end.toFixed(1)} s: no line stays more than ${Math.round(SLOW.share * 100)}% of the film`,
      );
  return bad;
};
// A page waiting to be read must not stand still (founder, 18 Dec 2026: three pieces in a row held a page
// about 5 s with only the 3% push-in). Before the closing sign, the frame changes at least every HOLD
// seconds: a new picture, or a picture that moves or grows by MOVE of its own size; on a page with no
// photo, a new line.
export const STILL = { hold: 3.5, move: 0.08 };
const moved = (a, b) => {
  const [x, y, w, h] = a,
    [X, Y, W, H] = b,
    size = Math.max(w, h, 1);
  return (
    Math.abs(X - x) > STILL.move * size ||
    Math.abs(Y - y) > STILL.move * size ||
    Math.abs(W - w) > STILL.move * Math.max(w, 1) ||
    Math.abs(H - h) > STILL.move * Math.max(h, 1)
  );
};
// A new caption under the same photo is no change to the eye (a price page held 8 s that way, 18 Dec 2026):
// words count only on a page that has no photo.
const differs = (a, b) => {
  const key = (l) => [...l].sort().join('|');
  if (key(a.pics) !== key(b.pics)) return true;
  if (!a.pics.length && key(a.words) !== key(b.words)) return true;
  const there = new Map((a.boxes?.pics ?? []).map((p) => [p.id, p.box]));
  return (b.boxes?.pics ?? []).some((p) => there.has(p.id) && moved(there.get(p.id), p.box));
};
// samples: [{ t, words, pics, boxes: { pics: [{ id, box: [x, y, w, h] }] } }] in order.
// The closing sign is where the photos end for good; a sign over a photo is taken as the last SLOW.sign seconds.
export const signAt = (samples, end) => {
  const last = samples.findLastIndex((s) => s.pics.length);
  return last >= 0 && last < samples.length - 1 ? samples[last + 1].t : end - SLOW.sign;
};
export const checkStill = (samples, end) => {
  const sign = signAt(samples, end),
    body = samples.filter((s) => s.t < sign),
    bad = [];
  let from = body[0];
  for (const s of body.slice(1).concat({ t: sign, end: true })) {
    if (!s.end && !differs(from, s)) continue;
    // the opening page may hold as long as CRAFT allows a first page (SLOW.first)
    if (s.t - from.t > (from === body[0] ? SLOW.first : STILL.hold))
      bad.push(
        `the frame stands still from ${from.t.toFixed(1)} s to ${s.t.toFixed(1)} s: change the crop, the pose or the picture at least every ${STILL.hold} s, the opening by ${SLOW.first} s (a push-in of a few percent or a new caption under the same photo is not a change)`,
      );
    from = s;
  }
  return bad;
};
// A world is drawn in its own beats. `scenes` says how the song plays it: [song beats, from, to, { rate, on }].
// The world moves from `from` at `rate`, stops just before `to`, and waits there while people read. `on` keeps the slow push-in of the scene before.
export const songBeats = (scenes) => scenes.reduce((a, s) => a + s[0], 0);
export const play = (scenes, s) => {
  let at = 0,
    i = 0;
  while (i < scenes.length - 1 && s >= at + scenes[i][0] - 1e-6) at += scenes[i++][0];
  const [, from, to, o = {}] = scenes[i],
    b = Math.max(from, Math.min(from + (s - at) * (o.rate || 1), to - 0.01));
  let a = i,
    z = i,
    start = at;
  while (scenes[a][3]?.on) start -= scenes[--a][0];
  while (scenes[z + 1]?.[3]?.on) z++;
  return { b, push: (s - start) / scenes.slice(a, z + 1).reduce((x, q) => x + q[0], 0) };
};
