// node engine/repeat.mjs <fact id>... --item <item id>   Before anything is drawn: is this offer new?
// (--item leaves out the order's own earlier try, which has the item's id as its post id)
// node engine/repeat.mjs --post <post id>  The same, for the facts a post states (a fix leaves itself out).
// An offer rests on its facts. When every fact but the place was already said by pieces made before
// (posts/*.json, all of them taken together), the piece says nothing new, whatever the occasion or the
// person it is told for: it is a repeat, and the order is reported blocked before anything is made.
// Three queue pieces in a row failed review on exactly this, 18 Dec 2026.
// A piece that rests on no fact but the place (a `work` piece showing a new set of nails) makes no offer, so it
// repeats none: NO OFFER, and its news is the picture, which the pieces-made-before rule in START.md guards.
// That gate used to block every such order, 19 Dec 2026. A post marked `refused` (never published, kept to test
// rules on) counts for nothing.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Which of these facts no earlier piece states, and which pieces state the others. */
export function repeatOf(facts, posts, self) {
  const mine = [...new Set(facts)].filter((f) => f !== 'place');
  if (!mine.length) return { offer: false, fresh: [], said: [] };
  const said = new Map();
  // a piece marked `refused` was never shown to anybody, so it said nothing: it stays as a test piece only
  for (const p of posts)
    if (p.id !== self && !p.refused)
      for (const f of p.facts ?? []) said.set(f, [...(said.get(f) ?? []), p.id]);
  return {
    fresh: mine.filter((f) => !said.has(f)),
    offer: true,
    said: mine.filter((f) => said.has(f)).map((f) => [f, said.get(f)]),
  };
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  const dir = path.join(root, 'posts');
  // A new workshop has no posts yet: nothing was said before.
  const posts = (fs.existsSync(dir) ? fs.readdirSync(dir) : [])
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')));
  const args = process.argv.slice(2);
  const flag = ['--post', '--item'].find((f) => args.includes(f));
  const self = flag ? args[args.indexOf(flag) + 1] : undefined;
  const rest = flag
    ? args.filter((_, i) => i !== args.indexOf(flag) && i !== args.indexOf(flag) + 1)
    : args;
  const facts = flag === '--post' ? (posts.find((p) => p.id === self)?.facts ?? []) : rest;
  if (!facts.length && !flag) {
    console.log('usage: node engine/repeat.mjs <fact id>... [--item <item id>] | --post <post id>');
    process.exit(2);
  }
  const { offer, fresh, said } = repeatOf(facts, posts, self);
  if (!offer) {
    console.log(
      'NO OFFER no fact but the place: nothing to repeat; make it with a picture no earlier piece used',
    );
    process.exit(0);
  }
  for (const [f, ids] of said) console.log(`  said before: ${f} (${ids.join(', ')})`);
  if (fresh.length) console.log(`NEW      ${fresh.join(', ')} is said for the first time`);
  else
    console.log(
      'REPEAT   every fact but the place was said before: report the order blocked, make nothing',
    );
  process.exit(fresh.length ? 0 : 1);
}
