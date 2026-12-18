// Rules: every fault a person found becomes a check, so no worker makes it again. A rule is a file
// in engine/rules/ (the house, for every brand) or rules/ (this brand), with a default export:
//   { said: 'what was said, word for word', rule: 'the rule it became', check(film) { return ['problem', ...] } }
// `exempt: { '<post id>': 'why' }` names reference pieces that fall short of the rule, so they do not stop a
// run. Never a new piece.
// film: { post, brand, lib, secs, runs, samples, frames }
//   runs: [{ text, from, to }]  each line of the clip and how long it stands (seconds)
//   samples: [{ t, words: [text], pics: [picture id], boxes: { words: [{ role, text, box }], pics: [{ id, box }] } }]
//            eight looks a beat; box = [x, y, w, h] in pixels of the 1080 x 1920 story, push-in included
//   frames: [{ fmt: 'feed'|'story', n, beat, t, words: [{ text, role, size, colour, x, y, w, h }], pics: [{ id, k, share, box }] }]
// A new rule must fail the piece it was written for, and flag no reference piece that lacks the fault:
//   node engine/film.mjs all --rule rules/<name>.mjs
import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';

export const ruleFiles = (...dirs) =>
  dirs.flatMap((d) =>
    fs.existsSync(d)
      ? fs
          .readdirSync(d)
          .filter((f) => f.endsWith('.mjs'))
          .sort()
          .map((f) => path.join(d, f))
      : [],
  );

export async function loadRule(file, root = process.cwd()) {
  const m = (await import(pathToFileURL(path.resolve(file)).href)).default;
  const name = path.relative(root, path.resolve(file));
  if (!m || typeof m.check !== 'function' || !m.said || !m.rule)
    throw new Error(`${name}: a rule exports { said, rule, check(film) } by default`);
  return { ...m, name };
}

export function applyRules(rules, film) {
  const out = [];
  for (const r of rules) {
    if (r.exempt && Object.hasOwn(r.exempt, film.post?.id)) continue;
    let found;
    try {
      found = r.check(film);
    } catch (e) {
      out.push(`${r.name} broke: ${e.message}`);
      continue;
    }
    if (!Array.isArray(found)) {
      out.push(`${r.name} broke: check() must return a list`);
      continue;
    }
    for (const x of found) out.push(`${x} (${r.name}: ${r.rule})`);
  }
  return out;
}
