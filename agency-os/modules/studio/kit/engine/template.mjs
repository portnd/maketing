// node engine/template.mjs list               The brand's templates: pieces the founder approved, kept as cut sheets.
// node engine/template.mjs fill <fill.json>   Writes posts/<id>.json from a template and your words, then run film.mjs.
// node engine/template.mjs lock <name>        The house only: keeps in the template where each cut-out stands in the
//                                             approved piece, so new words never move a picture.
// A locked look is not drawn anew for every order. Pieces made from scratch failed review most of the day on
// 19 Dec 2026 (fix one fault, the next piece found another); the four the founder approved kept passing. So a
// piece starts from an approved one: its order of pages, beats, song and proven pictures stay, and only the
// words change, within the length that was proven, and a picture only for another one proven in that place.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const TEXT = ['head', 'accent', 'line'];
// how much longer than the approved words new words may be: the place was proven for that length
const ROOM = { head: 2, accent: 0, line: 2 };
const chars = (s) => [...String(s ?? '').normalize('NFC')].filter((c) => !/\p{M}/u.test(c)).length;

/** The length each word slot of a template allows: the approved words' own, plus a little room. */
export function limits(t) {
  return t.cut.map((c, i) =>
    Object.fromEntries(
      TEXT.filter((k) => c[k] != null).map((k) => [k, t.max?.[i]?.[k] ?? chars(c[k]) + ROOM[k]]),
    ),
  );
}

/** The pictures a place may take: the approved one first, then those proven there since. */
export const choicesAt = (t, i) => [
  { pic: t.cut[i].pic },
  ...(t.choices?.[i] ?? []).map((o) => (typeof o === 'string' ? { pic: o } : o)),
];

/** The fill that gives back the approved piece's own words. */
export const ownWords = (t) => ({
  id: `lock-${t.name}`,
  job: 'lock',
  facts: ['place'],
  caption: 'lock',
  cut: t.cut.map((c) => Object.fromEntries(TEXT.filter((k) => c[k] != null).map((k) => [k, c[k]]))),
});

/** A template with the places film.mjs --places found for its own words: { feed: [...], story: [...] }. */
export function lockPlaces(t, found) {
  return {
    ...t,
    cut: t.cut.map((c, i) => {
      const { place, ...rest } = c,
        p = { feed: found.feed?.[i], story: found.story?.[i] };
      return p.feed || p.story ? { ...rest, place: p } : rest;
    }),
  };
}

/** A post from a template and a fill: { post } or { faults }. Nothing but words and proven pictures may change. */
export function fill(t, f) {
  const faults = [],
    lim = limits(t),
    words = f.cut ?? [];
  if (words.length !== t.cut.length)
    faults.push(
      `the template "${t.name}" has ${t.cut.length} places (${t.cut.map((c) => c.scene).join(', ')}); the fill gives ${words.length}: keep every place, add none`,
    );
  for (const k of ['id', 'job', 'facts', 'caption'])
    if (f[k] == null || f[k] === '') faults.push(`the fill has no "${k}"`);
  const cut = t.cut.map((c, i) => {
    const w = words[i] ?? {},
      out = { ...c };
    for (const k of Object.keys(w))
      if (!TEXT.includes(k) && k !== 'pic')
        faults.push(
          `place ${i} (${c.scene}): "${k}" cannot change; only the words and a proven picture can`,
        );
    for (const k of TEXT) {
      if (c[k] == null) {
        if (w[k] != null)
          faults.push(`place ${i} (${c.scene}) has no ${k} in the approved piece: leave it out`);
        continue;
      }
      if (w[k] == null || !String(w[k]).trim()) {
        faults.push(`place ${i} (${c.scene}) needs its ${k}: the approved piece has one there`);
        continue;
      }
      if (chars(w[k]) > lim[i][k])
        faults.push(
          `place ${i} (${c.scene}): the ${k} "${w[k]}" has ${chars(w[k])} letters; this place was proven for ${lim[i][k]} at most: say it shorter`,
        );
      out[k] = w[k];
    }
    return out;
  });
  // a picture is chosen on a page; the closes after it show the same picture, as in the approved piece
  for (let i = 0; i < t.cut.length; i++) {
    const want = words[i]?.pic;
    if (!want || want === t.cut[i].pic) continue;
    const o = choicesAt(t, i).find((x) => x.pic === want);
    if (!o) {
      faults.push(
        `place ${i}: "${want}" was not proven there; choose one of ${choicesAt(t, i)
          .map((x) => x.pic)
          .join(', ')}`,
      );
      continue;
    }
    const was = t.cut[i].pic;
    for (let j = i; j < t.cut.length && (j === i || t.cut[j].scene === 'close'); j++)
      if (t.cut[j].pic === was) {
        for (const k of ['at', 'spot', 'k', 'flip', 'zoom', 'cut', 'place']) delete cut[j][k];
        Object.assign(cut[j], j === i ? o : { ...(o.close ?? {}) }, { pic: want });
        delete cut[j].close;
      }
  }
  if (faults.length) return { faults };
  const post = {
    id: f.id,
    job: f.job,
    group: f.group ?? t.group,
    facts: f.facts,
    caption: f.caption,
    music: t.music,
    format: t.format,
    // a template is a piece of one house world (`cut` unless it says)
    world: t.world ?? 'cut',
    allow: [],
    template: t.name,
    look: t.look,
    cut,
  };
  if (f.end) post.end = f.end;
  return { post };
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.dirname(path.dirname(fileURLToPath(import.meta.url))),
    dir = path.join(root, 'templates'),
    all = (fs.existsSync(dir) ? fs.readdirSync(dir) : [])
      .filter((f) => f.endsWith('.json'))
      .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))),
    [cmd, file] = process.argv.slice(2);
  if (cmd === 'list') {
    if (!all.length)
      console.log('no templates/ in this workshop: the look is cut from scratch (START step 4)');
    for (const t of all) {
      const lim = limits(t);
      console.log(`\n${t.name}  (${t.approved})\n  use: ${t.use}`);
      t.cut.forEach((c, i) =>
        console.log(
          `  ${i} ${c.scene.padEnd(5)} ${c.beats} beats` +
            (c.pic
              ? `  pic ${choicesAt(t, i)
                  .map((x) => x.pic)
                  .join(' | ')}`
              : '') +
            TEXT.filter((k) => c[k] != null)
              .map((k) => `  ${k} ≤${lim[i][k]} ("${c[k]}")`)
              .join(''),
        ),
      );
    }
  } else if (cmd === 'fill' && file) {
    const f = JSON.parse(fs.readFileSync(file, 'utf8')),
      t = all.find((x) => x.name === f.template);
    if (!t) {
      console.error(
        `no template "${f.template}": choose one of ${all.map((x) => x.name).join(', ')}`,
      );
      process.exit(1);
    }
    const r = fill(t, f);
    if (r.faults) {
      console.error(`REFUSED\n${r.faults.map((x) => `   - ${x}`).join('\n')}`);
      process.exit(1);
    }
    fs.writeFileSync(
      path.join(root, 'posts', `${f.id}.json`),
      JSON.stringify(r.post, null, 2) + '\n',
    );
    console.log(`WROTE posts/${f.id}.json from ${t.name}: now node engine/film.mjs ${f.id}`);
  } else if (cmd === 'lock' && file) {
    const t = all.find((x) => x.name === file);
    if (!t) {
      console.error(`no template "${file}"`);
      process.exit(1);
    }
    // the engine finds the places anew for the approved words, as it did for the approved piece
    const bare = { ...t, cut: t.cut.map(({ place, ...c }) => c) },
      { post } = fill(bare, ownWords(bare)),
      at = path.join(root, 'posts', `${post.id}.json`);
    fs.writeFileSync(at, JSON.stringify(post, null, 2) + '\n');
    try {
      const out = execFileSync(
          process.execPath,
          [path.join(root, 'engine', 'film.mjs'), post.id, '--places'],
          {
            encoding: 'utf8',
          },
        ),
        found = JSON.parse(out.trim().split('\n').pop());
      fs.writeFileSync(
        path.join(dir, `${t.name}.json`),
        JSON.stringify(lockPlaces(t, found), null, 2) + '\n',
      );
      console.log(`LOCKED ${t.name}: feed and story places kept in templates/${t.name}.json`);
    } finally {
      fs.rmSync(at, { force: true });
    }
  } else {
    console.error('node engine/template.mjs list | fill <fill.json> | lock <name>');
    process.exit(1);
  }
}
