// Rules that keep a set from looking like one template, and rules for films that have a world of their own. Pure: data in, problems out.
import { SAFE } from './check.mjs';
import { checkLength } from './pace.mjs';
export const LOOK = ['ground', 'face', 'motion', 'opening'];
const hue = (h) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255),
    M = Math.max(r, g, b),
    m = Math.min(r, g, b),
    d = M - m;
  return {
    grey: d < 0.12,
    l: (M + m) / 2,
    h: !d
      ? 0
      : 60 * (M === r ? ((g - b) / d + 6) % 6 : M === g ? (b - r) / d + 2 : (r - g) / d + 4),
  };
};
// two grounds look alike when both are near grey and equally light, or share a hue
export const alike = (a, b) => {
  const x = hue(a),
    y = hue(b);
  if (x.grey !== y.grey) return false;
  if (x.grey) return Math.abs(x.l - y.l) < 0.15;
  const d = Math.abs(x.h - y.h);
  return Math.min(d, 360 - d) < 18 && Math.abs(x.l - y.l) < 0.2;
};
// Vary the look, never the same template again (founder, 18 Dec 2026): a post may share a part or two
// with another (ground, headline face, way of moving, opening subject, song), not most of them.
export const MOST = 3;
// A brand with a locked look keeps some parts on every piece (brand.json look.kept, e.g.
// ["ground", "typeface"]); those are not compared, and the free parts must not all repeat.
export const keptOf = (brand = {}) =>
  (Array.isArray(brand.look?.kept) ? brand.look.kept : [])
    .map((k) => (k === 'typeface' ? 'face' : k))
    .filter((k) => LOOK.includes(k));
export function checkVariety(post, posts, brand = {}) {
  const out = [],
    L = post.look || {},
    kept = keptOf(brand),
    free = [...LOOK.filter((k) => !kept.includes(k)), 'song'],
    most = Math.min(MOST, free.length);
  for (const k of LOOK) if (!L[k]) out.push(`look.${k} is not named`);
  for (const o of posts) {
    if (o.id === post.id || !o.look) continue;
    const shared = [
      ...(L.ground && o.look.ground && alike(L.ground, o.look.ground) ? ['ground'] : []),
      ...LOOK.slice(1).filter((k) => L[k] && L[k] === o.look[k]),
      ...(post.music && post.music === o.music ? ['song'] : []),
    ].filter((k) => free.includes(k));
    if (shared.length >= most) out.push(`the same template as ${o.id}: ${shared.join(', ')}`);
  }
  return out;
}
// brand.hero: what every film must show, in words; its pictures are the brand's own work, or marked `hero` in the library
export function checkFilm(post, info, lib, songs, brand = {}) {
  const out = [],
    song = songs[post.music],
    shown = info.pictures.some(
      (p) => lib[p]?.kind === 'work' || lib[p]?.hero === true || lib[p]?.nails === true,
    );
  // pictures only: no song, no scenes, no length
  if (post.stills) return shown ? [] : [`no picture shows ${brand.hero || "the brand's own work"}`];
  if (!song) return [`no song "${post.music}" in music/songs.json`];
  if (!song.licence || !song.licenceChecked) out.push(`${song.title}: licence not checked`);
  const sec = (info.beats * 60) / song.bpm;
  if (checkLength(sec)) out.push(checkLength(sec));
  if (info.keys.length < 5) out.push('a story needs at least four scenes and its last frame');
  if (!shown) out.push(`the clip never shows ${brand.hero || "the brand's own work"}`);
  return out;
}
const cross = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const ink = (w) =>
  w.role === 'label' || w.role === 'shop' ? w : { ...w, y: w.y + w.h * 0.2, h: w.h * 0.6 };
export function checkSeen(m, fmt, brand = {}) {
  const out = [],
    [top, bottom] = [SAFE[fmt].t, SAFE[fmt].b];
  for (const w of m.words) {
    const s = `"${w.text}"`,
      q = ink(w);
    if (w.loose) continue;
    if (q.x < 40 || q.x + q.w > 1040 || q.y < top - 1 || q.y + q.h > bottom + 1)
      out.push(`${s} leaves the safe area (${[q.x, q.y, q.x + q.w, q.y + q.h].map(Math.round)})`);
    if (w.size < 28) out.push(`${s} is too small: ${Math.round(w.size)} px`);
    if (w.stands < 0.85)
      out.push(`${s}: only ${Math.round(w.stands * 100)}% of the ink stands out`);
  }
  const solid = m.words.filter((w) => !w.loose);
  solid.forEach((a, i) =>
    solid.slice(i + 1).forEach((b) => {
      if (cross(ink(a), ink(b))) out.push(`"${a.text}" runs into "${b.text}"`);
    }),
  );
  if (
    !m.words.some((w) => w.role === 'shop') &&
    !m.words.some((w) => w.text.includes(brand.contact || 'LINE'))
  )
    out.push('the brand is not named');
  for (const p of m.pics) if (p.k > 1.02) out.push(`${p.id} enlarged ${p.k.toFixed(2)} times`);
  return out;
}
