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
// `from: { by, date, post }` says where the rule came from: by 'founder' (a verdict, in their words), 'reviewer' (an
// independent reviewer's finding) or 'research' (a cited study), the day (YYYY-MM-DD) and the piece it was said of.
// A maker never writes a rule from its own judgement: it proposes one in its report, and the rule enters only from one
// of these three, 19 Dec 2026.
// A new rule must fail the piece it was written for, and flag no piece marked `good` in posts/:
//   node engine/film.mjs all --rule rules/<name>.mjs
// Every rule on every post, with what each catches and which are wrong: node engine/film.mjs all --audit
import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
import { sanitizedPath } from './paths.mjs';

export const ruleFiles = (...dirs) =>
  dirs.flatMap((d) =>
    fs.existsSync(d)
      ? fs
          .readdirSync(d)
          .filter((f) => f.endsWith('.mjs'))
          .sort()
          .map((f) => sanitizedPath(d, f))
      : [],
  );

/** A rule file inside the workshop `root` (a relative `file` is read from `root`); one outside it is refused. */
export async function loadRule(file, root = process.cwd()) {
  const full = sanitizedPath(root, file),
    m = (await import(pathToFileURL(full).href)).default;
  const name = path.relative(root, full);
  if (!m || typeof m.check !== 'function' || !m.said || !m.rule)
    throw new Error(`${name}: a rule exports { said, rule, from, check(film) } by default`);
  // a rule from before sources were kept still runs, and the audit lists it as unsourced until the team adds one
  if (m.from === undefined) return { ...m, name, unsourced: true };
  const wrong = fromWrong(m.from);
  if (wrong) throw new Error(`${name}: ${wrong}`);
  return { ...m, name };
}

export const SOURCES = ['founder', 'reviewer', 'research'];

/** Why a rule's `from` is not enough, or '' when it is. */
export function fromWrong(from) {
  if (!from || !SOURCES.includes(from.by))
    return `a rule says who it came from: from: { by: ${SOURCES.map((x) => `'${x}'`).join(' | ')}, date: 'YYYY-MM-DD', post }; a maker proposes rules in its report and never writes one itself`;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from.date ?? ''))
    return `from.date is the day it was said, as YYYY-MM-DD`;
  return '';
}

/**
 * What every rule caught on the posts tried. `hits` maps a rule name to the posts it flagged; a rule that flags a post
 * marked good is wrong; one that flags nothing has not earned its place yet (it may still guard a fault no post has).
 */
export function audit(rules, hits, posts) {
  const good = new Set(posts.filter((p) => p.good).map((p) => p.id));
  return rules.map((r) => {
    const flagged = [...(hits.get(r.name) ?? [])];
    const onGood = flagged.filter((id) => good.has(id));
    return {
      name: r.name,
      from: r.from,
      flagged,
      verdict: onGood.length
        ? 'WRONG'
        : r.unsourced
          ? 'NOSOURCE'
          : flagged.length
            ? 'catches'
            : 'idle',
      onGood,
    };
  });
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
