// Writes CREDITS.md from the posts, worlds, library and songs, so it can never be out of date. Run: node engine/credits.mjs
import { existsSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isHouse } from './house.mjs';
// posts: [{ id, pictures, music }]
export function credits(posts, lib, songs) {
  const used = new Map();
  for (const p of posts)
    for (const id of new Set(p.pictures))
      used.set(id, [...(used.get(id) || []), /^\d\d-/.test(p.id) ? p.id.slice(0, 2) : p.id]);
  const source = (id, p) => {
    if (!p) throw new Error(`no picture "${id}" in the library`);
    if (!p.page && !p.source) throw new Error(`${id}: no source on file`);
    return p.page
      ? `${p.photographer} ${p.page} (${p.licence}, checked ${p.licenceChecked})`
      : p.source;
  };
  const song = (p) => {
    const s = songs[p.music];
    if (!s) throw new Error(`${p.id}: no song "${p.music}"`);
    return `| ${p.id} | ${s.title} | ${s.by} | ${s.bpm} | ${s.licence} |`;
  };
  return [
    '# Credits',
    '',
    'Written by `node engine/credits.mjs`. Do not edit by hand.',
    '',
    '## Pictures',
    '',
    "Stock people are models, not customers or staff, and stock pictures are not the brand's work.",
    '',
    '| Picture | Posts | Kind | Source |',
    '| --- | --- | --- | --- |',
    ...[...used].map(
      ([id, at]) => `| ${id} | ${at.join(', ')} | ${lib[id]?.kind} | ${source(id, lib[id])} |`,
    ),
    '',
    '## Songs',
    '',
    '| Clip | Song | Artist | Tempo | Licence |',
    '| --- | --- | --- | --- | --- |',
    ...posts.map(song),
    '',
  ].join('\n');
}
// a world file runs only in the browser, so its picture list is read from its text
export const listed = (text) => {
  const m = text.match(/\bpictures: \[([^\]]*)\]/);
  if (!m) throw new Error('the world lists no pictures');
  return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
};
// the pictures a post shows: a house world (`cut`, `doodle`) names them in the post's own cut, which has no world
// file (credits crashed on every house-look post, worker, 19 Dec 2026); another world lists them in its file. A
// doodle room names its wall print in `print`
export const picturesOf = (p, readWorld) =>
  isHouse(p.world)
    ? [...new Set((p.cut || []).flatMap((c) => [c.pic, c.print]).filter(Boolean))]
    : p.world
      ? listed(readWorld(p.world))
      : (p.scenes || []).flatMap((s) => [s.picture, s.close?.picture]).filter(Boolean);
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const R = new URL('../', import.meta.url),
    json = (f) => JSON.parse(readFileSync(new URL(f, R))),
    posts = [];
  for (const f of (existsSync(new URL('posts/', R)) ? readdirSync(new URL('posts/', R)) : [])
    .filter((f) => f.endsWith('.json'))
    .sort()) {
    const p = json('posts/' + f);
    const pictures = picturesOf(p, (w) => readFileSync(new URL(`worlds/${w}.js`, R), 'utf8'));
    posts.push({ id: p.id, pictures, music: p.music });
  }
  writeFileSync(
    new URL('CREDITS.md', R),
    credits(posts, json('pictures/library.json'), json('music/songs.json')),
  );
  console.log('CREDITS.md', posts.length, 'posts');
}
