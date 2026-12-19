// Pure rules for a post. No browser, no files: everything comes in as data, problems come out as text.
import { houseLookOf } from './house.mjs';
export const SAFE = {
  feed: { l: 40, r: 1040, t: 40, b: 1310 },
  story: { l: 60, r: 1020, t: 250, b: 1590 },
};
const digits = (s) => s.match(/\d[\d,]*/g) || [];

export function checkWords(post, brand, lib, today = new Date()) {
  const out = [],
    all = post.scenes.map((s) => [s.word, s.punch, s.label].filter(Boolean).join(' ')),
    caption = post.caption || '';
  const text = [...all, caption].join('\n');
  if (!post.id || !post.job)
    out.push('post needs an id and a job: what should the reader do next?');
  if (!caption) out.push('post has no caption');
  const facts = (post.facts || [])
    .map((id) => {
      if (!brand.facts[id]) out.push(`unknown fact "${id}"`);
      return brand.facts[id];
    })
    .filter(Boolean);
  const allowed = new Set(
    [...facts, brand.facts.place]
      .flatMap((f) => f.numbers || [])
      .concat(post.allow || [])
      .flatMap(digits),
  );
  for (const n of digits(text))
    if (!allowed.has(n)) out.push(`number ${n} is not in any listed fact`);
  for (const f of facts)
    if (!text.includes(f.mustSay)) out.push(`the fact needs the words "${f.mustSay}"`);
  // a price must say what it buys in the same scene
  post.scenes.forEach((s, i) => {
    for (const f of facts)
      for (const n of (f.numbers || []).filter((n) => /\d{3}/.test(n)))
        if (all[i].includes(n) && !all[i].includes(f.mustSay))
          out.push(`scene ${i + 1}: ${n} appears without "${f.mustSay}"`);
  });
  let bare = text;
  for (const c of brand.approvedClaims || []) bare = bare.split(c.text).join('');
  // Thai has no spaces between words: ดวง (luck) sits inside ดวงตา (eye). Words listed here are no claim.
  for (const w of brand.forbiddenExcept || []) bare = bare.split(w).join(' ');
  for (const w of brand.forbidden)
    if (bare.toLowerCase().includes(w.toLowerCase())) out.push(`forbidden words: ${w}`);
  for (const s of post.scenes) {
    const p = lib[s.picture];
    if (!p) {
      out.push(`no picture "${s.picture}" in the library`);
      continue;
    }
    if (p.kind === 'stock') {
      if (!p.licenceChecked || !p.page) out.push(`${s.picture}: licence not checked`);
      if (/งานจริง|ผลงาน|real work/i.test([s.word, s.punch, s.label].join(' ')))
        out.push(`${s.picture}: a stock picture is called the brand's work`);
    }
    // a reserve picture has a condition; the post says in words how it meets it
    if (p.status?.startsWith('reserve') && !post.meets?.[s.picture])
      out.push(`${s.picture}: ${p.status}`);
    if (p.use === 'campaign' && !post.campaign)
      out.push(`${s.picture}: loud picture, campaign posts only`);
    // a house world was tried on every picture once (library `houseLook`, per world: `houseLook.doodle`): one that
    // has no clean place there is not laid in it, so no worker finds that out a piece at a time
    const tried = houseLookOf(p, post.world);
    if (tried?.fits === false) out.push(`${s.picture}: does not fit the house look: ${tried.why}`);
    if (s.word && s.word.length > 14) out.push(`headline "${s.word}" is longer than 14 letters`);
  }
  const used = post.scenes.map((s) => s.picture);
  if (new Set(used).size < used.length) out.push('the same picture is used twice');
  if (brand.contact && !caption.includes(brand.contact))
    out.push(`the caption never says how to reach the brand: ${brand.contact}`);
  if (post.until && new Date(post.until + 'T23:59:59+07:00') < today)
    out.push(`expired on ${post.until}`);
  return out;
}

// no picture goes out before its skin is retouched, its body checked and a pair of eyes has seen it; a changed file needs all three again
export const SKIN = ['retouched', 'clean', 'none'];
export function checkFinish(post, lib, hash = () => null) {
  const out = [];
  for (const id of new Set(post.scenes.map((s) => s.picture))) {
    const p = lib[id],
      f = p?.finish;
    if (!p) continue;
    if (!f) {
      out.push(`${id}: not retouched and checked yet, run engine/finish.mjs`);
      continue;
    }
    if (!SKIN.includes(f.skin)) out.push(`${id}: nobody said what was done to the skin`);
    if (f.body === 'FAIL' && !f.hidden) out.push(`${id}: a body part is missing`);
    if (!f.looked) out.push(`${id}: nobody has looked at the retouch sheet`);
    const now = hash(id);
    if (now && now !== f.file) out.push(`${id}: the picture changed after it was checked`);
  }
  return out;
}

// a picture's hold may name the facts it is about (holdWith): it then waits only for a post that says one
const about = (picture, post) =>
  !picture.holdWith || picture.holdWith.some((f) => (post.facts || []).includes(f));
// reasons a finished post must wait for a person
export const holds = (post, lib) => [
  ...new Set([
    ...(post.hold ? [post.hold] : []),
    ...post.scenes
      .map((s) => lib[s.picture])
      .filter((p) => p?.hold && about(p, post))
      .map((p) => p.hold),
  ]),
];

// what every brand.json has to say before anything can be drawn
export const checkBrand = (b) => [
  ...['name', 'shopLabel'].filter((k) => !b[k]).map((k) => `${k} is missing`),
  ...(b.end?.word && b.end.lines?.length ? [] : ['end needs a word and its lines']),
  ...(b.facts && typeof b.facts === 'object'
    ? b.facts.place
      ? []
      : ['facts.place is missing']
    : ['facts is missing']),
  ...(Array.isArray(b.forbidden) ? [] : ['forbidden is missing']),
];

// every word a scene of a house world sets on its page: its headline, accent and line, and any copy a world lays
// out besides (the cover's lines and flash, a spread's column, a grid page's cells, a chat's bubbles), in order;
// ids and layout values are no words: a type page's `ground: "ink"` or a grid cell's `kind: "number"` never stood
// on screen, and a film strip's frames are picture ids
const NOT_WORDS = new Set([
  'scene',
  'pic',
  'print',
  'view',
  'place',
  'at',
  'zoom',
  'k',
  'cut',
  'spot',
  'x',
  'flip',
  'ground',
  'kind',
  'cell',
  'beat',
  'strips',
  'mark',
  'focus',
]);
// a chat line `{ shop: "typing" }` is the three dots of a bubble being typed, no words
const placeholder = (k, v) => k === 'shop' && v === 'typing';
export const sceneWords = (c) => {
  const out = [];
  const walk = (v, k) => {
    if (NOT_WORDS.has(k) || placeholder(k, v)) return;
    if (typeof v === 'string') {
      const t = v.trim();
      if (t && !out.includes(t)) out.push(t);
    } else if (Array.isArray(v)) v.forEach((x) => walk(x));
    else if (v && typeof v === 'object') for (const [kk, x] of Object.entries(v)) walk(x, kk);
  };
  for (const k of ['head', 'accent', 'line']) walk(c[k], k);
  for (const [k, v] of Object.entries(c)) if (!['head', 'accent', 'line'].includes(k)) walk(v, k);
  return out;
};
/** The pictures a place of a cut stands on: its own `pic`, else the pictures of its grid cells, in order. */
export const picsOf = (c) =>
  c?.pic
    ? [c.pic]
    : [...new Set((Array.isArray(c?.cells) ? c.cells : []).map((x) => x?.pic).filter(Boolean))];
// each picture of a piece with the words that stand on it, as the old checks read a post's scenes: in a cut, each
// scene's headline, accent and line go to its own picture (a line on the shop's page is not said of a found picture
// before it: worker, 19 Dec 2026); a grid page has no picture of its own, so its words go to each picture in its
// cells, as a page's words go to its picture; words tied to no picture (the sign, a drawn world's) go to the first
export function wordsByPicture(post, pictures, said) {
  const on = new Map(pictures.map((p) => [p, []]));
  for (const c of post.cut || [])
    for (const p of picsOf(c))
      if (on.has(p)) for (const w of sceneWords(c)) if (!on.get(p).includes(w)) on.get(p).push(w);
  const placed = new Set([...on.values()].flat().map((w) => w.toLowerCase()));
  const loose = said.filter((w) => !placed.has(w.toLowerCase()));
  return pictures.map((p, i) => ({
    picture: p,
    label: [...on.get(p), ...(i ? [] : loose)].join(' '),
  }));
}

// the house world `doodle` stands a cut-out person on its drawn floor: the library says where the floor is under
// the feet (`floor`, [x, y] on the 1200-wide sheet) and how tall the body is (`heightM`, metres from the floor point
// up to the top of its `box`). Without them the world guesses, and a guessed sitter floats or stands a giant
export const SITTER = ['floor', 'heightM'];
const measured = {
  floor: (v) => Array.isArray(v) && v.length === 2 && v.every(Number.isFinite),
  heightM: (v) => Number.isFinite(v) && v > 0.2 && v < 2.5,
};
export function checkSitters(post, lib) {
  if (post.world !== 'doodle') return [];
  const out = [];
  for (const c of post.cut || []) {
    if (!c.pic || !['room', 'sign'].includes(c.scene)) continue;
    const p = lib[c.pic];
    if (!p) continue; // checkWords names a picture the library lacks
    if (!p.cut) out.push(`${c.pic}: a sitter in the room is a cut-out (pictures/${c.pic}-cut.png)`);
    if ((p.subject ?? (Array.isArray(p.face) ? 'person' : 'hands')) !== 'person')
      out.push(
        `${c.pic}: a sitter in the room is a person; hands and the shop's work go in a print`,
      );
    const miss = SITTER.filter((k) => !measured[k](p[k]));
    if (miss.length)
      out.push(
        `${c.pic}: a sitter needs ${miss.join(' and ')} in the library (floor: [x, y], the point on the floor under the feet on the 1200-wide sheet; heightM: metres from that point up to the top of its box), or the room guesses where it stands`,
      );
  }
  return [...new Set(out)];
}
