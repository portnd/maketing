// node engine/film.mjs <post id|all> [--clip] [--look 0,4,8.5]   Posts with their own world. Checks key frames, then writes out/<id>/.
// A post with "stills": true is pictures only: no song, no scenes, no reading time.
// --pace times every line against how long it takes to read.
// --places prints where every cut-out stands in the feed and the story, and checks nothing (template.mjs lock).
// --jobs N draws a clip's frames in N tabs at once (default: half the cores, at most 4).
// --look draws those beats into look/<id>/ and checks nothing: for working, never for showing.
import { endWith, sweep } from './chromes.mjs';
import { createHash } from 'crypto';
import { spawn, execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';
import { sanitizedPath } from './paths.mjs';
import {
  checkWords,
  checkFinish,
  holds,
  checkBrand,
  wordsByPicture,
  checkSitters,
  picsOf,
} from './check.mjs';
import { tool, chrome } from './setup.mjs';
import { checkPace, checkSlow, checkStill, play, songBeats, runs as runsOf } from './pace.mjs';
import { checkSeen, checkFilm } from './seen.mjs';
import { ruleFiles, loadRule, applyRules, audit } from './rules.mjs';
const HERE = path.dirname(fileURLToPath(import.meta.url)),
  ROOT = path.dirname(HERE),
  J = (f) => JSON.parse(fs.readFileSync(sanitizedPath(ROOT, f), 'utf8'));
const args = process.argv.slice(2),
  clip = args.includes('--clip'),
  look = args.includes('--look') && args[args.indexOf('--look') + 1],
  trying = args.includes('--rule') && args[args.indexOf('--rule') + 1],
  auditing = args.includes('--audit'),
  FPS = 30;
const brand = J('brand.json'),
  lib = J('pictures/library.json'),
  songs = J('music/songs.json');
const posts = (
    fs.existsSync(path.join(ROOT, 'posts')) ? fs.readdirSync(path.join(ROOT, 'posts')) : []
  )
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => J('posts/' + f)),
  mine = posts.filter((p) => p.world && (args[0] === 'all' || p.id === args[0]));
// --rule tries one new rule on every post asked for, and nothing else
const rules = trying
  ? [await loadRule(path.resolve(trying), ROOT)]
  : await Promise.all(
      ruleFiles(path.join(HERE, 'rules'), path.join(ROOT, 'rules')).map((f) => loadRule(f, ROOT)),
    );
const wrong = checkBrand(brand);
if (wrong.length) {
  console.log('brand.json: ' + wrong.join('; '));
  process.exit(2);
}
if (!mine.length) {
  console.log('no such post with a world');
  process.exit(2);
}
sweep();
const kids = [];
endWith(kids);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'film-'));
// one Chrome; each draws on its own main thread, so a clip's frames are shared among several (--jobs)
const launch = (dir) => {
  const c = spawn(
    chrome(),
    [
      '--headless=new',
      '--remote-debugging-pipe',
      '--hide-scrollbars',
      '--allow-file-access-from-files',
      '--user-data-dir=' + dir,
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] },
  );
  kids.push(c);
  let n = 0,
    buf = '';
  const w = {};
  c.stdio[4].on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\0')) >= 0) {
      const m = JSON.parse(buf.slice(0, i));
      buf = buf.slice(i + 1);
      if (m.id && w[m.id]) {
        w[m.id](m);
        delete w[m.id];
      }
    }
  });
  const send = (method, params = {}, sessionId) =>
    new Promise((ok, no) => {
      w[++n] = (m) => (m.error ? no(new Error(method + ': ' + m.error.message)) : ok(m.result));
      c.stdio[3].write(JSON.stringify({ id: n, method, params, sessionId }) + '\0');
    });
  const close = () =>
    new Promise((r) => {
      if (c.exitCode !== null) return r();
      c.on('exit', r);
      c.kill();
    });
  return { c, send, close };
};
const { c, send } = launch(tmp);
// one tab of the browser: the stage of a post is drawn in it, and frames are taken from it
const openTab = async (send) => {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' }),
    { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true }),
    ev = async (e) => {
      const r = await send(
        'Runtime.evaluate',
        { expression: e, awaitPromise: true, returnByValue: true },
        sessionId,
      );
      if (r.exceptionDetails)
        throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    },
    size = (h) =>
      send(
        'Emulation.setDeviceMetricsOverride',
        { width: 1080, height: h, deviceScaleFactor: 1, mobile: false },
        sessionId,
      ),
    // the fast PNG coder: the same pixels, a smaller share of the browser's one thread
    shot = async (as = { format: 'png', optimizeForSpeed: true }) =>
      (await send('Page.captureScreenshot', as, sessionId)).data,
    // the stage of a post, set up as the checks saw it
    stage = async (id, post) => {
      await size(1920);
      await send(
        'Page.navigate',
        { url: 'file://' + path.join(HERE, 'stage.html') + '?' + id },
        sessionId,
      );
      for (let i = 0; i < 60; i++) {
        await new Promise((r) => setTimeout(r, 250));
        if (await ev("typeof setup === 'function' && document.readyState === 'complete'")) break;
      }
      return ev(`setup(${JSON.stringify(brand)},${JSON.stringify(lib)},${JSON.stringify(post)})`);
    };
  return { targetId, ev, size, shot, stage };
};
// the Chromes that draw a clip's frames beside the first, closed when it is drawn
const helpers = [];
const main = await openTab(send),
  { ev, size, shot } = main;
// how many tabs draw the frames of a clip at once: each frame is drawn and photographed whole in one tab, so the
// film is the same frame for frame however many there are (--jobs N; one tab took about 6 minutes a clip)
const JOBS = Math.max(
  1,
  Number(args.includes('--jobs') && args[args.indexOf('--jobs') + 1]) ||
    Math.min(4, Math.floor(os.cpus().length / 2)),
);
const hash = (id) =>
  // nosemgrep: ajinabraham.njsscan.crypto.crypto_node.node_sha1 -- a fingerprint that tells a picture changed after its check (check.mjs), not a defence against a forged picture; the libraries' finish records hold SHA-1
  createHash('sha1')
    .update(
      fs.readFileSync(sanitizedPath(ROOT, 'pictures', id + (lib[id].cut ? '-cut.png' : '.jpg'))),
    )
    .digest('hex');
let failed = 0;
const hits = new Map();
try {
  for (const post of mine) {
    if (post.stills && (clip || args.includes('--pace') || trying)) {
      console.log(post.id + ' is pictures only: it has no film');
      continue;
    }
    const id = post.id,
      song = songs[post.music],
      bad = [],
      dir = sanitizedPath(ROOT, look ? 'look' : 'out', id),
      made = [],
      said = new Set(),
      shows = {};
    // looks pile up, so a feed look and a story look of the same beats can be opened side by side
    // A run without --clip makes pictures only, so it keeps the clip that is already there:
    // a reviewer checking the pictures must never cost the maker its film.
    if (!look && !args.includes('--pace') && !args.includes('--places') && !trying && !auditing)
      for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : [])
        if (clip || !f.endsWith('.mp4'))
          fs.rmSync(sanitizedPath(dir, f), { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    await size(1920);
    const info = await main.stage(id, post);
    info.missing.forEach((m) => bad.push('not loaded: ' + m));
    // --places: where every cut-out stands in the feed and the story, for template.mjs lock to keep
    if (args.includes('--places')) {
      const out = {};
      for (const f of ['feed', 'story']) {
        await size(f === 'feed' ? 1350 : 1920);
        await ev(`only(null,'');draw(0,'${f}')`);
        out[f] = await ev('places()');
      }
      console.log(JSON.stringify(out));
      continue;
    }
    const save = async (b, f, name) => {
      await size(f === 'feed' ? 1350 : 1920);
      await ev(`only(null,'');draw(${b},'${f}');ready()`);
      const png = await shot();
      fs.writeFileSync(sanitizedPath(dir, name), Buffer.from(png, 'base64'));
      made.push(name);
      // what is handed in: Instagram takes JPEG only
      if (!look) {
        const jpg = name.replace('.png', '.jpg');
        fs.writeFileSync(
          sanitizedPath(dir, jpg),
          Buffer.from(await shot({ format: 'jpeg', quality: 93 }), 'base64'),
        );
        made.push(jpg);
      }
      return png;
    };
    // what a person would see, eight times a beat: how long does each line stand?
    const B = songBeats(info.scenes ?? []),
      secs = post.stills ? 0 : (B * 60) / song.bpm,
      known = brand.shopLabel.split(/[\s•]+/).filter(Boolean),
      frame = (s) => {
        const p = play(info.scenes, s);
        return `draw(${p.b},'story',${p.push})`;
      };
    let samples = [];
    const frames = [];
    const timeLines = async () => {
      const s = [];
      await size(1920);
      for (let b = 0; b < B; b += 0.125) {
        await ev(`only(null,'');${frame(b)}`);
        const m = await ev('seen()');
        s.push({
          t: (b * 60) / song.bpm,
          words: m.words.filter((x) => x.role !== 'shop').map((x) => x.text),
          pics: m.pics.filter((p) => p.share > 0.01).map((p) => p.id),
          shop: m.words.some((x) => x.role === 'shop'), // the brand's name in its corner
          // boxes of what is seen, so rules can measure clearance and movement between keys
          boxes: {
            words: m.words.map(({ role, text, x, y, w, h }) => ({ role, text, box: [x, y, w, h] })),
            pics: m.pics
              .filter((p) => p.share > 0.01)
              .map(({ id, box, nails }) => ({ id, box, nails })),
          },
        });
      }
      samples = s;
      return checkPace(s, secs, known);
    };
    const filmOf = (runs) => ({ post, brand, lib, secs, runs, samples, frames });
    if (trying || auditing) {
      const p = post.stills ? { runs: [] } : await timeLines();
      for (const [f, list] of [
        ['feed', info.feed],
        ['story', info.keys],
      ])
        for (const [i, b] of list.entries()) {
          await size(f === 'feed' ? 1350 : 1920);
          await ev(`only(null,'');draw(${b},'${f}');ready()`);
          const m = await ev('seen()');
          frames.push({
            fmt: f,
            n: i + 1,
            beat: b,
            t: post.stills ? 0 : (b * 60) / song.bpm,
            words: m.words,
            pics: m.pics,
          });
        }
      if (auditing) {
        for (const r of rules)
          if (applyRules([r], filmOf(p.runs)).length)
            hits.set(r.name, [...(hits.get(r.name) ?? []), id]);
        console.log(`tried   ${id}${post.good ? ' (good)' : ''}`);
        continue;
      }
      const found = [...applyRules(rules, filmOf(p.runs)), ...(await ev('faults()'))];
      console.log(found.length ? `FAILS   ${id}\n   - ${found.join('\n   - ')}` : `passes  ${id}`);
      if (found.length) failed++;
      continue;
    }
    if (args.includes('--pace')) {
      const p = await timeLines();
      console.log(`\n${id}  ${secs.toFixed(1)} s, ${song.bpm} bpm`);
      checkSlow(p.runs, secs).forEach((x) => console.log('  SLOW ', x));
      checkStill(samples, secs).forEach((x) => console.log('  STILL', x));
      p.runs.forEach((q) => {
        const x = p.bad.find((z) => z.text === q.text);
        console.log(
          x ? '  SHORT' : '  ok   ',
          q.from.toFixed(1).padStart(5),
          (q.to - q.from).toFixed(1).padStart(5) + ' s',
          x ? `shared stretch ${x.has.toFixed(1)} s, needs ${x.need.toFixed(1)} s` : '',
          q.text,
        );
      });
      continue;
    }
    if (look) {
      for (const b of look.split(','))
        for (const f of args.includes('--feed') ? ['feed'] : ['story'])
          await save(+b, f, `${f}-${b}.png`);
      console.log('look', id, bad.join('; ') || 'ok', made.length);
      continue;
    }
    for (const [f, list] of [
      ['feed', info.feed],
      ['story', info.keys],
    ])
      for (const [i, b] of list.entries()) {
        // which place of the cut sheet the picture shows, for make.mjs to choose what is handed in
        const at = (info.scenes ?? []).findIndex(([, from, to]) => b >= from && b < to),
          place = at < 0 ? (info.scenes ?? []).length - 1 : at;
        // a grid page has no picture of its own: its cells' pictures, the first as its picture
        const c = post.cut?.[place],
          ps = picsOf(c);
        if (place >= 0)
          shows[`${f}-${i + 1}`] = {
            place,
            scene: c?.scene,
            pic: ps[0] ?? null,
            ...(!c?.pic && ps.length ? { pics: ps } : {}),
          };
        const full = await save(b, f, `${f}-${i + 1}.png`),
          m = await ev('seen()');
        for (const x of m.words) {
          said.add(x.text);
          x.near = m.words
            .filter((o) => o !== x && o.colour === x.colour)
            .map(({ x, y, w, h }) => ({ x, y, w, h }));
          await ev(`only(${x.n},'bare');ready()`);
          x.stands = await ev(`stands('${full}','${await shot()}',${JSON.stringify(x)})`);
          await ev(`only(null,'')`);
        }
        checkSeen(m, f, brand).forEach((x) => bad.push(`${f} ${i + 1} (beat ${b}): ${x}`));
        frames.push({
          fmt: f,
          n: i + 1,
          beat: b,
          t: post.stills ? 0 : (b * 60) / song.bpm,
          words: m.words,
          pics: m.pics,
        });
      }
    const asOld = { ...post, scenes: wordsByPicture(post, info.pictures, [...said]) };
    bad.push(
      ...checkWords(asOld, brand, lib),
      ...checkFinish(asOld, lib, hash),
      // a doodle sitter the library has not measured (floor, heightM) is placed by a guess
      ...checkSitters(post, lib),
      ...checkFilm(post, { ...info, beats: B }, lib, songs, brand),
      ...(await (async () => {
        if (post.stills) return [];
        const p = await timeLines();
        return [
          ...p.bad.map(
            (x) =>
              `"${x.text}" at ${x.at.toFixed(1)} s stands ${x.has.toFixed(1)} s, needs ${x.need.toFixed(1)} s to be read`,
          ),
          ...checkSlow(p.runs, secs),
          ...checkStill(samples, secs),
        ];
      })()),
    );
    bad.push(...applyRules(rules, filmOf(post.stills ? [] : runsOf(samples, secs))));
    // what the world could not place cleanly (scenes.js: a cut edge or a nail off the frame; doodle.js: a sitter
    // or a print the words cannot clear)
    bad.push(...(await ev('faults()')));
    if (clip && !bad.length) {
      await size(1920);
      const seq = sanitizedPath(tmp, id),
        N = Math.round(secs * FPS),
        more = await Promise.all(
          Array.from({ length: Math.min(JOBS, N) - 1 }, async () => {
            const b = launch(fs.mkdtempSync(path.join(tmp, 'job-'))),
              t = await openTab(b.send);
            helpers.push(b);
            await t.stage(id, post);
            await t.size(1920);
            return t;
          }),
        ),
        tabs = [main, ...more];
      fs.mkdirSync(seq);
      // each tab takes every k-th frame
      await Promise.all(
        tabs.map(async (t, j) => {
          for (let i = j; i < N; i += tabs.length) {
            await t.ev(`${frame(((i / FPS) * song.bpm) / 60)};ready()`);
            fs.writeFileSync(
              sanitizedPath(seq, String(i).padStart(4, '0') + '.png'),
              Buffer.from(await t.shot(), 'base64'),
            );
          }
        }),
      );
      await Promise.all(helpers.splice(0).map((b) => b.close()));
      const run = (b, ...a) => execFileSync(tool(b), a, { stdio: 'pipe' }),
        silent = sanitizedPath(tmp, id + '.mp4');
      run('enc', seq, '1', silent);
      run(
        'mux',
        silent,
        sanitizedPath(ROOT, 'music', song.file),
        String(song.start),
        sanitizedPath(dir, id + '.mp4'),
        String(song.volume || 0.85),
      );
      made.push(id + '.mp4');
      fs.rmSync(seq, { recursive: true });
    }
    const wait = holds(asOld, lib),
      status = bad.length ? 'FAILED' : wait.length ? 'HOLD' : 'CHECKED';
    fs.writeFileSync(sanitizedPath(dir, 'caption.txt'), post.caption + '\n');
    fs.writeFileSync(
      sanitizedPath(dir, 'report.json'),
      JSON.stringify(
        {
          id,
          status,
          problems: bad,
          waitingFor: wait,
          look: post.look,
          files: made,
          ...(!post.stills && {
            seconds: +secs.toFixed(2),
            song: `${song.title}, ${song.by}`,
          }),
          words: [...said],
          stills: shows,
          credits: info.pictures
            .map((p) => lib[p])
            .filter((p) => p?.kind === 'stock')
            .map((p) => ({ by: p.photographer, page: p.page })),
        },
        null,
        1,
      ),
    );
    console.log(
      status.padEnd(8),
      id,
      bad.length
        ? '\n   - ' + [...new Set(bad)].join('\n   - ')
        : wait.length
          ? '\n   waits: ' + wait.join('; ')
          : '',
    );
    if (bad.length) failed++;
  }
} finally {
  await Promise.all(helpers.map((b) => b.close()));
  await new Promise((r) => {
    c.on('exit', r);
    c.kill();
  });
  try {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
  } catch {}
}
if (auditing) {
  const rows = audit(rules, hits, mine);
  console.log('\nrule audit: what each rule catches on the posts tried');
  for (const r of rows)
    console.log(
      r.verdict.padEnd(8),
      r.name,
      r.from ? `(${r.from.by}, ${r.from.date})` : '(no source: add from, or take it out)',
      r.flagged.length ? '\n   flags: ' + r.flagged.join(', ') : '',
      r.onGood.length ? '\n   flags a good piece: fix the rule or take it out' : '',
    );
  failed = rows.filter((r) => r.verdict === 'WRONG' || r.verdict === 'NOSOURCE').length;
}
process.exit(failed ? 1 : 0);
