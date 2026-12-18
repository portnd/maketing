// node engine/lineup.mjs <post id>   Puts a finished piece among the reference pieces, unnamed, for a reviewer who did not make it.
// Writes review/<n>/ with folders A to D, sheet.html, brand.json, REVIEW.md, and key.json to open last.
// The folder is numbered, never named after the piece: its name would tell the reviewer which one is new.
// Judged alone, the reference pieces are refused too; judged among them, a piece shows where it stands.
import { randomInt } from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const KINDS = { feed: 3, story: 2 };
const LETTERS = ['A', 'B', 'C', 'D'];

/** Reference pieces by name, each with its pictures in order; names look like 03-eight-am-feed-2.jpg. */
export function pieces(files) {
  const out = {};
  for (const f of [...files].sort()) {
    const m = /^(.+)-(feed|story)-\d+\.jpg$/.exec(f);
    if (m) ((out[m[1]] ??= { feed: [], story: [] })[m[2]] ??= []).push(f);
  }
  return out;
}

/** As many of a kind as the new piece has, spread from its first to its last picture. */
export function spread(list, n) {
  if (n >= list.length) return list;
  if (n === 1) return [list[0]];
  return Array.from({ length: n }, (_, i) => list[Math.round((i * (list.length - 1)) / (n - 1))]);
}

/** The new piece and up to three reference pieces, in an order nobody can guess. */
export function lineup(approved, pick = randomInt) {
  const pool = [...approved],
    chosen = [];
  while (chosen.length < 3 && pool.length) chosen.push(pool.splice(pick(pool.length), 1)[0]);
  const all = [...chosen];
  all.splice(pick(all.length + 1), 0, null);
  return Object.fromEntries(all.map((name, i) => [LETTERS[i], name]));
}

function build(root, id) {
  const from = path.join(root, 'out', id),
    reference = path.join(root, 'reference'),
    approved = pieces(fs.existsSync(reference) ? fs.readdirSync(reference) : []),
    mine = pieces(fs.existsSync(from) ? fs.readdirSync(from).map((f) => `new-${f}`) : []).new;
  if (!mine) throw new Error(`out/${id} has no finished pictures: run node engine/film.mjs ${id}`);
  delete approved[id];
  let n = 1;
  while (fs.existsSync(path.join(root, 'review', String(n)))) n++;
  const dir = path.join(root, 'review', String(n)),
    who = lineup(Object.keys(approved).filter((p) => approved[p].feed.length));
  const rows = [];
  for (const [letter, name] of Object.entries(who)) {
    fs.mkdirSync(path.join(dir, letter), { recursive: true });
    const row = [];
    for (const [kind, most] of Object.entries(KINDS)) {
      const count = Math.min(most, mine[kind].length),
        files = spread((name ? approved[name] : mine)[kind], count);
      files.forEach((f, i) => {
        const to = `${letter}/${kind}-${i + 1}.jpg`;
        fs.copyFileSync(
          name ? path.join(reference, f) : path.join(from, f.slice('new-'.length)),
          path.join(dir, to),
        );
        row.push(to);
      });
    }
    rows.push(
      `<section><h1>${letter}</h1>${row.map((f) => `<img src="${f}">`).join('')}</section>`,
    );
  }
  fs.writeFileSync(
    path.join(dir, 'sheet.html'),
    `<style>body{margin:24px;background:#777;font:40px sans-serif}section{display:flex;gap:16px;margin-bottom:32px}img{height:520px}</style>${rows.join('')}`,
  );
  fs.copyFileSync(path.join(root, 'brand.json'), path.join(dir, 'brand.json'));
  fs.copyFileSync(path.join(root, 'guide/REVIEW.md'), path.join(dir, 'REVIEW.md'));
  const key = Object.entries(who).map(([letter, name]) => [letter, name ?? `THE NEW PIECE: ${id}`]);
  fs.writeFileSync(path.join(dir, 'key.json'), JSON.stringify(Object.fromEntries(key), null, 1));
  return path.relative(root, dir);
}

// the folder may be reached through a link, as temporary folders are on a Mac
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const id = process.argv[2] ?? '';
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(id)) {
    console.log('usage: node engine/lineup.mjs <post id>');
    process.exit(2);
  }
  console.log(build(path.dirname(path.dirname(fileURLToPath(import.meta.url))), id));
}
