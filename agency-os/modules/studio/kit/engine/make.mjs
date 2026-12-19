// node engine/make.mjs <fill.json> [--feed 3] [--stories 2]
// A piece from a template in one go: the fill, the engine's checks, the pictures and the clip, the pictures to hand
// in. Pieces made from a template spent half an hour each on 19 Dec 2026, most of it in steps a template had already settled; this leaves the maker the words and the hand-in.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { fill } from './template.mjs';

/** The stills to hand in, as their files' names without extension, each a whole page: the page that makes the
 * offer (the last whose words carry a number: a price, an hour), the page after it, which says what that buys,
 * the shop's own work, the first page, then the other pages; each kind in the order of the film. stills:
 * report.json's { 'feed-1': { place, scene, pic, pics? } }; lib: pictures/library.json; says: the words of each place. */
export function choose(stills, lib, counts = { feed: 3, story: 2 }, says = []) {
  const out = {},
    number = /[0-9๐-๙]/;
  for (const [kind, n] of Object.entries(counts)) {
    const all = Object.entries(stills)
      .filter(([name]) => name.startsWith(kind + '-'))
      .map(([name, s]) => ({ name, n: Number(name.split('-')[1]), ...s }))
      .sort((a, b) => a.n - b.n);
    const pages = all.filter((s) => s.scene === 'page');
    // of each place, its first still: the whole page, headline and accent on it; a cut closer may end on a
    // face instead of the nails (the hairbow page of 19 Dec 2026)
    const firstOf = (place) => place !== undefined && all.find((s) => s.place === place);
    const places = [...new Set(pages.map((s) => s.place))],
      priced = places.filter((p) => number.test(says[p] ?? '')),
      // "Send a pic." stood last before the sign; the offer was "How much?" (question-turn, 19 Dec 2026)
      offer = priced.length ? priced[priced.length - 1] : places[places.length - 1],
      after = places[places.indexOf(offer) + 1],
      // a grid page names the pictures of its cells (`pics`): its shop's work may stand in any of them
      work = pages.find((s) =>
        (s.pics ?? [s.pic]).some((p) => p && lib[p]?.kind === 'work'),
      )?.place,
      ranked = [offer, after, work, places[0], ...places]
        .map(firstOf)
        .concat(pages, all)
        .filter(Boolean),
      picked = [];
    for (const s of ranked)
      if (picked.length < n && !picked.some((p) => p.name === s.name)) picked.push(s);
    out[kind] = picked.sort((a, b) => a.n - b.n).map((s) => s.name);
  }
  return out;
}

/** The counts of the brief: "ฟีด 3 รูป สตอรี่ 2 รูป", or the flags. */
export function counts(args) {
  const at = (flag, d) => (args.includes(flag) ? Number(args[args.indexOf(flag) + 1]) : d);
  return { feed: at('--feed', 3), story: at('--stories', 2) };
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const HERE = path.dirname(fileURLToPath(import.meta.url)),
    root = path.dirname(HERE),
    args = process.argv.slice(2),
    file = args[0],
    started = Date.now(),
    took = () => `${Math.round((Date.now() - started) / 1000)} s`;
  if (!file || !fs.existsSync(file)) {
    console.error('node engine/make.mjs <fill.json> [--feed 3] [--stories 2]');
    process.exit(2);
  }
  const f = JSON.parse(fs.readFileSync(file, 'utf8')),
    dir = path.join(root, 'templates'),
    t = (fs.existsSync(dir) ? fs.readdirSync(dir) : [])
      .filter((x) => x.endsWith('.json'))
      .map((x) => JSON.parse(fs.readFileSync(path.join(dir, x), 'utf8')))
      .find((x) => x.name === f.template);
  if (!t) {
    console.error(`no template "${f.template}": node engine/template.mjs list`);
    process.exit(1);
  }
  const r = fill(t, f);
  if (r.faults) {
    console.error(`REFUSED\n${r.faults.map((x) => `   - ${x}`).join('\n')}`);
    process.exit(1);
  }
  const id = r.post.id;
  fs.writeFileSync(path.join(root, 'posts', `${id}.json`), JSON.stringify(r.post, null, 2) + '\n');
  // the checks, every picture and the clip: film.mjs draws the clip only when the checks pass
  try {
    execFileSync(process.execPath, [path.join(HERE, 'film.mjs'), id, '--clip'], {
      stdio: ['ignore', 'pipe', 'inherit'],
    });
  } catch {
    // its report says why
  }
  const out = path.join(root, 'out', id),
    report = JSON.parse(fs.readFileSync(path.join(out, 'report.json'), 'utf8'));
  if (report.status !== 'CHECKED' || !report.files.some((x) => x.endsWith('.mp4'))) {
    console.error(
      `${report.status} ${id} (${took()}): change the words, never the place\n${report.problems.map((x) => `   - ${x}`).join('\n')}${report.waitingFor?.length ? `\n   waiting for: ${report.waitingFor.join('; ')}` : ''}`,
    );
    process.exit(1);
  }
  // the pictures to hand in stay in out/<id>/; the rest go to out/<id>/extra/, so the team sees exactly
  // what is handed in (workers moved them by hand on 19 Dec 2026)
  const lib = JSON.parse(fs.readFileSync(path.join(root, 'pictures', 'library.json'), 'utf8')),
    // the words of each place of the film, in the order of its places (the cut, then the sign)
    says = (r.post.cut ?? []).map((c) =>
      ['head', 'accent', 'line'].map((k) => (typeof c[k] === 'string' ? c[k] : '')).join(' '),
    ),
    pick = choose(report.stills ?? {}, lib, counts(args), says),
    keep = new Set([...pick.feed, ...pick.story]),
    extra = path.join(out, 'extra');
  fs.mkdirSync(extra, { recursive: true });
  for (const x of fs.readdirSync(out))
    if (/^(feed|story)-\d+\.(jpg|png)$/.test(x) && !keep.has(x.replace(/\.(jpg|png)$/, '')))
      fs.renameSync(path.join(out, x), path.join(extra, x));
  const handin = {
    clip: `${id}.mp4`,
    feed: pick.feed.map((x) => `${x}.jpg`),
    story: pick.story.map((x) => `${x}.jpg`),
  };
  fs.writeFileSync(path.join(out, 'handin.json'), JSON.stringify(handin, null, 1) + '\n');
  console.log(
    `MADE ${id} from ${t.name} in ${took()}, ${report.seconds} s of film\n` +
      `  hand in, in this order: ${[handin.clip, ...handin.feed, ...handin.story].map((x) => `out/${id}/${x}`).join(', ')}\n` +
      `  look at each once at full size: nobody else reviews it before the team`,
  );
}
