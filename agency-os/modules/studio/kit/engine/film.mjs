// node engine/film.mjs <post id|all> [--clip] [--look 0,4,8.5]   Posts with their own world. Checks key frames, then writes out/<id>/.
// A post with "stills": true is pictures only: no song, no scenes, no reading time.
// --pace times every line against how long it takes to read.
// --look draws those beats into look/<id>/ and checks nothing: for working, never for showing.
import { createHash } from 'crypto';
import { spawn, execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';
import { checkWords, checkFinish, holds, checkBrand } from './check.mjs';
import { tool, chrome } from './setup.mjs';
import { checkPace, checkSlow, checkStill, play, songBeats, runs as runsOf } from './pace.mjs';
import { checkSeen, checkFilm } from './seen.mjs';
import { ruleFiles, loadRule, applyRules, audit } from './rules.mjs';
const HERE = path.dirname(fileURLToPath(import.meta.url)),
  ROOT = path.dirname(HERE),
  J = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));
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
  ? [await loadRule(trying, ROOT)]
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'film-'));
const c = spawn(
  chrome(),
  [
    '--headless=new',
    '--remote-debugging-pipe',
    '--hide-scrollbars',
    '--allow-file-access-from-files',
    '--user-data-dir=' + tmp,
    'about:blank',
  ],
  { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] },
);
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
const { targetId } = await send('Target.createTarget', { url: 'about:blank' }),
  { sessionId: S } = await send('Target.attachToTarget', { targetId, flatten: true });
const ev = async (e) => {
  const r = await send(
    'Runtime.evaluate',
    { expression: e, awaitPromise: true, returnByValue: true },
    S,
  );
  if (r.exceptionDetails)
    throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
};
const size = (h) =>
  send(
    'Emulation.setDeviceMetricsOverride',
    { width: 1080, height: h, deviceScaleFactor: 1, mobile: false },
    S,
  );
const shot = async (as = { format: 'png' }) => (await send('Page.captureScreenshot', as, S)).data;
const hash = (id) =>
  createHash('sha1')
    .update(fs.readFileSync(path.join(ROOT, 'pictures', id + (lib[id].cut ? '-cut.png' : '.jpg'))))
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
      dir = path.join(ROOT, look ? 'look' : 'out', id),
      made = [],
      said = new Set();
    // looks pile up, so a feed look and a story look of the same beats can be opened side by side
    // A run without --clip makes pictures only, so it keeps the clip that is already there:
    // a reviewer checking the pictures must never cost the maker its film.
    if (!look && !args.includes('--pace') && !trying && !auditing)
      for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : [])
        if (clip || !f.endsWith('.mp4'))
          fs.rmSync(path.join(dir, f), { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    await size(1920);
    await send('Page.navigate', { url: 'file://' + path.join(HERE, 'stage.html') + '?' + id }, S);
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 250));
      if (await ev("typeof setup === 'function' && document.readyState === 'complete'")) break;
    }
    const info = await ev(
      `setup(${JSON.stringify(brand)},${JSON.stringify(lib)},${JSON.stringify(post)})`,
    );
    info.missing.forEach((m) => bad.push('not loaded: ' + m));
    const save = async (b, f, name) => {
      await size(f === 'feed' ? 1350 : 1920);
      await ev(`only(null,'');draw(${b},'${f}');ready()`);
      const png = await shot();
      fs.writeFileSync(path.join(dir, name), Buffer.from(png, 'base64'));
      made.push(name);
      // what is handed in: Instagram takes JPEG only
      if (!look) {
        const jpg = name.replace('.png', '.jpg');
        fs.writeFileSync(
          path.join(dir, jpg),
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
    const asOld = {
      ...post,
      scenes: info.pictures.map((p, i) => ({ picture: p, label: i ? '' : [...said].join(' ') })),
    };
    bad.push(
      ...checkWords(asOld, brand, lib),
      ...checkFinish(asOld, lib, hash),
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
    // what the world could not place cleanly (scenes.js: a cut edge or a nail off the frame)
    bad.push(...(await ev('faults()')));
    if (clip && !bad.length) {
      await size(1920);
      const seq = path.join(tmp, id),
        N = Math.round(secs * FPS);
      fs.mkdirSync(seq);
      for (let i = 0; i < N; i++) {
        await ev(`${frame(((i / FPS) * song.bpm) / 60)};ready()`);
        fs.writeFileSync(
          path.join(seq, String(i).padStart(4, '0') + '.png'),
          Buffer.from(await shot(), 'base64'),
        );
      }
      const run = (b, ...a) => execFileSync(tool(b), a, { stdio: 'pipe' }),
        silent = path.join(tmp, id + '.mp4');
      run('enc', seq, '1', silent);
      run(
        'mux',
        silent,
        path.join(ROOT, 'music', song.file),
        String(song.start),
        path.join(dir, id + '.mp4'),
        String(song.volume || 0.85),
      );
      made.push(id + '.mp4');
      fs.rmSync(seq, { recursive: true });
    }
    const wait = holds(asOld, lib),
      status = bad.length ? 'FAILED' : wait.length ? 'HOLD' : 'CHECKED';
    fs.writeFileSync(path.join(dir, 'caption.txt'), post.caption + '\n');
    fs.writeFileSync(
      path.join(dir, 'report.json'),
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
