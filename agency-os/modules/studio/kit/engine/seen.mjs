// Rules for what a viewer sees and for films that have a world of their own. Pieces of a brand may
// share their look (founder, 18 Dec 2026): nothing here compares one piece with another. Pure: data in, problems out.
import { SAFE } from './check.mjs';
import { checkLength } from './pace.mjs';
import { HOUSE_WORLDS, isHouse } from './house.mjs';
// brand.hero: what every film must show, in words; its pictures are the brand's own work, or marked `hero` in the library
export function checkFilm(post, info, lib, songs, brand = {}) {
  const out = [],
    song = songs[post.music],
    shown = info.pictures.some(
      (p) => lib[p]?.kind === 'work' || lib[p]?.hero === true || lib[p]?.nails === true,
    );
  // a brand whose look is locked (brand.json look.scenes: its kit of colours, faces, caption box and tag, and its
  // approved scenes) is made in a house world, any of them, chosen by the order's style; never in a world drawn anew
  // (ADR 0065; the founder chose all eight new styles for a locked brand, 20 Dec 2026)
  if (brand.look?.scenes && !isHouse(post.world))
    out.push(
      `this brand's look is locked: make the piece in a house world (${Object.keys(HOUSE_WORLDS)
        .map((w) => `"world": "${w}"`)
        .join(', ')}), never draw a world of its own`,
    );
  // pictures only: no song, no scenes, no length
  if (post.stills)
    return shown ? out : [...out, `no picture shows ${brand.hero || "the brand's own work"}`];
  if (!song) return [...out, `no song "${post.music}" in music/songs.json`];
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
