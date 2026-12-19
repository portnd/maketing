// node engine/lineup.mjs <post id>   Puts a finished piece among the reference pieces, unnamed, for a reviewer who did not make it.
// Writes review/<n>/ with folders A to D, sheet.html, brand.json, REVIEW.md and key.json to open last. The key
// names the new piece's folder, out/<id>/, whose every file part two judges.
// The folder is numbered, never named after the piece: its name would tell the reviewer which one is new.
// Judged alone, the reference pieces are refused too; judged among them, a piece shows where it stands.
import { randomInt } from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { sanitizedPath } from './paths.mjs';

const KINDS = { feed: 3, story: 2 };
const LETTERS = ['A', 'B', 'C', 'D'];

const PICTURE = /^(.+)-(feed|story)-(\d+)\.(jpg|png)$/;
/** Reference pieces by name, each with its pictures in order; names look like 03-eight-am-feed-2.jpg
 * or look-A2-story-1.png. A JPG and a PNG of the same picture count once, as the JPG. */
export function pieces(files) {
  const out = {},
    all = new Set(files);
  const order = (f) => {
    const [, name, kind, n] = PICTURE.exec(f);
    return [name, kind, Number(n)];
  };
  const found = [...all]
    .filter((f) => PICTURE.test(f))
    .filter((f) => !(f.endsWith('.png') && all.has(f.replace(/\.png$/, '.jpg'))))
    .sort((a, b) => {
      const [x, y] = [order(a), order(b)];
      return x[0].localeCompare(y[0]) || x[1].localeCompare(y[1]) || x[2] - y[2];
    });
  for (const f of found) {
    const [name, kind] = order(f);
    (out[name] ??= { feed: [], story: [] })[kind].push(f);
  }
  return out;
}

/** Every file a client would get of a piece: its clip and each feed picture and story, the JPG of a picture
 * standing for its PNG. */
export const everyFile = (files) =>
  files
    .filter((f) => /\.mp4$/.test(f) || /^(feed|story)-\d+\.(jpg|png)$/.test(f))
    .filter((f) => !(f.endsWith('.png') && files.includes(f.replace(/\.png$/, '.jpg'))))
    .sort();

/** The picture's own number and kind, so the reviewer's page names match the maker's files. */
export const pageOf = (f) => {
  const [, , kind, n, ext] = PICTURE.exec(f);
  return `${kind}-${n}.${ext}`;
};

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
  const from = sanitizedPath(root, 'out', id),
    reference = sanitizedPath(root, 'reference'),
    approved = pieces(fs.existsSync(reference) ? fs.readdirSync(reference) : []),
    mine = pieces(fs.existsSync(from) ? fs.readdirSync(from).map((f) => `new-${f}`) : []).new;
  if (!mine) throw new Error(`out/${id} has no finished pictures: run node engine/film.mjs ${id}`);
  delete approved[id];
  let n = 1;
  while (fs.existsSync(sanitizedPath(root, 'review', String(n)))) n++;
  const dir = sanitizedPath(root, 'review', String(n)),
    who = lineup(
      Object.keys(approved).filter((p) => approved[p].feed.length + approved[p].story.length),
    );
  const rows = [];
  for (const [letter, name] of Object.entries(who)) {
    fs.mkdirSync(sanitizedPath(dir, letter), { recursive: true });
    const row = [];
    for (const [kind, most] of Object.entries(KINDS)) {
      const count = Math.min(most, mine[kind].length),
        files = spread((name ? approved[name] : mine)[kind], count);
      files.forEach((f) => {
        const to = `${letter}/${pageOf(f)}`;
        fs.copyFileSync(
          name ? sanitizedPath(reference, f) : sanitizedPath(from, f.slice('new-'.length)),
          sanitizedPath(dir, to),
        );
        row.push(to);
      });
    }
    // The clip goes with its pictures: pacing is judged on it.
    const clip = name
      ? [sanitizedPath(reference, `${name}.mp4`)].find((f) => fs.existsSync(f))
      : fs
          .readdirSync(from)
          .filter((f) => f.endsWith('.mp4'))
          .map((f) => sanitizedPath(from, f))[0];
    if (clip) fs.copyFileSync(clip, sanitizedPath(dir, letter, 'clip.mp4'));
    const video = clip ? `<video src="${letter}/clip.mp4" controls></video>` : '';
    rows.push(
      `<section><h1>${letter}</h1>${row.map((f) => `<img src="${f}">`).join('')}${video}</section>`,
    );
  }
  fs.writeFileSync(
    sanitizedPath(dir, 'sheet.html'),
    `<style>body{margin:24px;background:#777;font:40px sans-serif}section{display:flex;gap:16px;margin-bottom:32px}img,video{height:520px}</style>${rows.join('')}`,
  );
  fs.copyFileSync(sanitizedPath(root, 'brand.json'), sanitizedPath(dir, 'brand.json'));
  fs.copyFileSync(sanitizedPath(root, 'guide/REVIEW.md'), sanitizedPath(dir, 'REVIEW.md'));
  // a piece from a founder-approved template is judged on its words alone (REVIEW.md); the file names the
  // template, never the letter, so the lineup stays blind
  const post = sanitizedPath(root, 'posts', `${id}.json`),
    template = fs.existsSync(post) && JSON.parse(fs.readFileSync(post, 'utf8')).template;
  if (template) fs.writeFileSync(sanitizedPath(dir, 'template.txt'), `${template}\n`);
  // Every file of the new piece is named in the key, for part two once the key is open: the blind sheet shows
  // only as many pages as the reference pieces have, so a fault on another story would go unseen. A copy beside
  // the sheet would let a reviewer match the new piece before judging it blind (founder's reviewers, 19 Dec 2026)
  const key = Object.entries(who).map(([letter, name]) => [letter, name ?? `THE NEW PIECE: ${id}`]);
  fs.writeFileSync(
    sanitizedPath(dir, 'key.json'),
    JSON.stringify(
      {
        ...Object.fromEntries(key),
        files: everyFile(fs.readdirSync(from)).map((f) =>
          path.relative(dir, sanitizedPath(from, f)),
        ),
      },
      null,
      1,
    ),
  );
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
